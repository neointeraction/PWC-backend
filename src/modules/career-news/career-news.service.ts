import { prisma } from "../../config/prisma.js";
import { NotFoundError } from "../../common/errors/AppError.js";
import type { AccessTokenPayload } from "../../common/middlewares/auth.js";
import type { CreateCareerNewsInput } from "./career-news.schema.js";

const newsSelect = {
  id: true,
  heading: true,
  description: true,
  link: true,
  imageUrl: true,
  postedAt: true,
} as const;

// Newest first — the dashboard features the first item and lists the rest.
// `link` is optional in the DB (NULL) but always serialised as a string ("" = no link): the
// frontend calls string methods on it (search), so a null would crash the page.
function toDto<T extends { link: string | null }>(row: T): Omit<T, "link"> & { link: string } {
  return { ...row, link: row.link ?? "" };
}

export async function listCareerNews() {
  const rows = await prisma.careerNews.findMany({
    select: newsSelect,
    orderBy: [{ postedAt: "desc" }, { createdAt: "desc" }],
  });
  return rows.map(toDto);
}

export async function createCareerNews(input: CreateCareerNewsInput, user: AccessTokenPayload) {
  const row = await prisma.careerNews.create({
    data: { ...input, createdById: user.sub },
    select: newsSelect,
  });
  return toDto(row);
}

export async function deleteCareerNews(id: string): Promise<void> {
  const existing = await prisma.careerNews.findUnique({ where: { id }, select: { id: true } });
  if (!existing) {
    throw new NotFoundError("News item not found");
  }
  await prisma.careerNews.delete({ where: { id } });
}
