import type { PortfolioCategory } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { BadRequestError, NotFoundError } from "../../common/errors/AppError.js";
import type {
  CreatePortfolioItemInput,
  PortfolioCategoryId,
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
} as const;

type ItemRow = {
  id: string;
  category: PortfolioCategory;
  title: string;
  description: string;
  tags: string[];
  date: string;
};

// API ids are lowercase (match the UI); the DB enum is uppercase.
function toApiItem(row: ItemRow) {
  return { ...row, category: row.category.toLowerCase() as PortfolioCategoryId };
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
async function getOwnItemId(studentId: string, itemId: string): Promise<string> {
  const item = await prisma.portfolioItem.findFirst({ where: { id: itemId, studentId }, select: { id: true } });
  if (!item) {
    throw new NotFoundError("Portfolio entry not found");
  }
  return item.id;
}

export async function updateItem(userId: string, itemId: string, input: UpdatePortfolioItemInput) {
  const studentId = await resolveStudentId(userId);
  await getOwnItemId(studentId, itemId);
  const row = await prisma.portfolioItem.update({ where: { id: itemId }, data: input, select: itemSelect });
  return toApiItem(row);
}

export async function deleteItem(userId: string, itemId: string): Promise<void> {
  const studentId = await resolveStudentId(userId);
  await getOwnItemId(studentId, itemId);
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
