import type { PortfolioCategory, PortfolioItemSource, PortfolioStatus } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { BadRequestError, NotFoundError } from "../../common/errors/AppError.js";
import type {
  CreatePortfolioItemInput,
  PortfolioCategoryId,
  PortfolioStatusId,
  UpdatePortfolioItemInput,
  WishListBody,
} from "./portfolio.schema.js";

// Per-student cap so a client bug (or abuse) can't grow one portfolio without bound.
const MAX_ITEMS_PER_STUDENT = 200;

const itemSelect = {
  id: true,
  category: true,
  title: true,
  description: true,
  tags: true,
  date: true,
  source: true,
  status: true,
} as const;

type ItemRow = {
  id: string;
  category: PortfolioCategory;
  title: string;
  description: string;
  tags: string[];
  date: string;
  source: PortfolioItemSource;
  status: PortfolioStatus | null;
};

// API ids are lowercase (match the UI); the DB enum is uppercase.
function toApiItem(row: ItemRow) {
  return {
    ...row,
    category: row.category.toLowerCase() as PortfolioCategoryId,
    source: row.source.toLowerCase() as "student" | "counsellor",
    status: (row.status ? row.status.toLowerCase() : null) as PortfolioStatusId | null,
  };
}

function toDbCategory(category: PortfolioCategoryId): PortfolioCategory {
  return category.toUpperCase() as PortfolioCategory;
}

// The logged-in student's own Student row (token `sub` = User.id). Every portfolio
// endpoint is "me"-scoped, so there's no id to tamper with.
async function resolveStudentId(userId: string): Promise<string> {
  const student = await prisma.student.findUnique({ where: { userId }, select: { id: true } });
  if (!student) {
    throw new NotFoundError("No student profile is linked to this account");
  }
  return student.id;
}

const EMPTY_WISH_LIST: [string, string] = ["", ""];

function normalizeWishList(cardKeys: string[] | undefined): [string, string] {
  return [cardKeys?.[0] ?? "", cardKeys?.[1] ?? ""];
}

// Newest entries first, like the UI's "add to the top".
export async function getPortfolio(userId: string) {
  const studentId = await resolveStudentId(userId);
  const [items, wishList] = await Promise.all([
    prisma.portfolioItem.findMany({
      where: { studentId },
      select: itemSelect,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }),
    prisma.studentWishList.findUnique({ where: { studentId }, select: { cardKeys: true } }),
  ]);
  return { items: items.map(toApiItem), wishList: wishList ? normalizeWishList(wishList.cardKeys) : EMPTY_WISH_LIST };
}

export async function createItem(userId: string, input: CreatePortfolioItemInput) {
  const studentId = await resolveStudentId(userId);
  const count = await prisma.portfolioItem.count({ where: { studentId } });
  if (count >= MAX_ITEMS_PER_STUDENT) {
    throw new BadRequestError(`A portfolio can hold at most ${MAX_ITEMS_PER_STUDENT} entries`);
  }
  const row = await prisma.portfolioItem.create({
    data: { ...input, category: toDbCategory(input.category), studentId },
    select: itemSelect,
  });
  return toApiItem(row);
}

// 404 (not 403) for someone else's item, so ids can't be probed.
async function getOwnItem(studentId: string, itemId: string) {
  const item = await prisma.portfolioItem.findFirst({
    where: { id: itemId, studentId },
    select: { id: true, source: true },
  });
  if (!item) {
    throw new NotFoundError("Portfolio entry not found");
  }
  return item;
}

export async function updateItem(userId: string, itemId: string, input: UpdatePortfolioItemInput) {
  const studentId = await resolveStudentId(userId);
  const item = await getOwnItem(studentId, itemId);
  const { status, ...rest } = input;
  if (item.source === "COUNSELLOR") {
    // Counsellor-assigned: the student may edit title/description, status and completion month
    // (tags stay with the counsellor). A later chart save re-syncs title/description.
    if (rest.tags !== undefined) {
      throw new BadRequestError("Tags of a counsellor-assigned entry can't be changed");
    }
  } else if (status !== undefined) {
    throw new BadRequestError("Status applies only to counsellor-assigned entries");
  } else if (rest.date === "") {
    throw new BadRequestError("Must be YYYY-MM");
  }
  const row = await prisma.portfolioItem.update({
    where: { id: itemId },
    data: { ...rest, ...(status !== undefined && { status: status.toUpperCase() as PortfolioStatus }) },
    select: itemSelect,
  });
  return toApiItem(row);
}

export async function deleteItem(userId: string, itemId: string): Promise<void> {
  const studentId = await resolveStudentId(userId);
  const item = await getOwnItem(studentId, itemId);
  if (item.source === "COUNSELLOR") {
    throw new BadRequestError("Entries assigned by your counsellor can't be deleted");
  }
  await prisma.portfolioItem.delete({ where: { id: itemId } });
}

export async function setWishList(userId: string, input: WishListBody) {
  const studentId = await resolveStudentId(userId);
  const row = await prisma.studentWishList.upsert({
    where: { studentId },
    create: { studentId, cardKeys: input.wishList },
    update: { cardKeys: input.wishList },
    select: { cardKeys: true },
  });
  return { wishList: normalizeWishList(row.cardKeys) };
}

// --- Counsellor chart -> portfolio sync -------------------------------------------------

interface ChartTask {
  id: string;
  title: string;
  actionPlan: string;
  tags: string;
  category?: PortfolioCategoryId;
  cell?: string;
}
export interface ChartTasks {
  skillsActivitiesHabits: ChartTask[];
  certificationsProjectsCompetitions: ChartTask[];
}

const GROUP_CATEGORIES: Record<keyof ChartTasks, PortfolioCategoryId[]> = {
  skillsActivitiesHabits: ["skills", "activities", "achievements"],
  certificationsProjectsCompetitions: ["certifications", "projects", "competitions"],
};

function stripTitleLine(title: string, actionPlan: string): string {
  const [first = "", ...rest] = actionPlan.split("\n");
  return (first.trim() === title.trim() ? rest.join("\n") : actionPlan).trim();
}

function parseTags(raw: string): string[] {
  const out: string[] = [];
  for (const t of raw.split(",")) {
    const tag = t.trim().slice(0, 40);
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out.slice(0, 6);
}

// Mirrors the chart's task lists onto the student's portfolio (called on every chart save
// that carries `roadmapGrid`). Upserts by task id — leaving the student's status/date
// alone — and removes counsellor rows whose task was deleted from the chart.
export async function syncChartTasksToPortfolio(studentId: string, tasks: ChartTasks | undefined) {
  if (!tasks) return;
  const wanted = (Object.keys(GROUP_CATEGORIES) as (keyof ChartTasks)[]).flatMap((group) =>
    tasks[group]
      // Class 11/12 roadmap entries only reach the portfolio from the Certifications section.
      .filter((t) => t.title.trim() && (!t.cell || t.cell === "afterCertifications"))
      .map((t) => ({
        chartTaskId: t.id,
        category: toDbCategory(
          t.category && GROUP_CATEGORIES[group].includes(t.category) ? t.category : GROUP_CATEGORIES[group][0]!
        ),
        title: t.title.trim().slice(0, 80),
        // The chart's task box is one free-text field (first line = title), so drop the
        // title line from the stored details.
        description: stripTitleLine(t.title, t.actionPlan).slice(0, 240),
        tags: parseTags(t.tags),
      }))
  );

  await prisma.$transaction([
    prisma.portfolioItem.deleteMany({
      where: { studentId, source: "COUNSELLOR", chartTaskId: { notIn: wanted.map((w) => w.chartTaskId) } },
    }),
    ...wanted.map((w) =>
      prisma.portfolioItem.upsert({
        where: { studentId_chartTaskId: { studentId, chartTaskId: w.chartTaskId } },
        create: { ...w, studentId, source: "COUNSELLOR", status: "NOT_STARTED", date: "" },
        update: { category: w.category, title: w.title, description: w.description, tags: w.tags },
      })
    ),
  ]);
}
