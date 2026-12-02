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
export async function listCareerNews() {
  return prisma.careerNews.findMany({
    select: newsSelect,
    orderBy: [{ postedAt: "desc" }, { createdAt: "desc" }],
  });
}

export async function createCareerNews(input: CreateCareerNewsInput, user: AccessTokenPayload) {
  return prisma.careerNews.create({
    data: { ...input, createdById: user.sub },
    select: newsSelect,
  });
}

export async function deleteCareerNews(id: string): Promise<void> {
  const existing = await prisma.careerNews.findUnique({ where: { id }, select: { id: true } });
  if (!existing) {
    throw new NotFoundError("News item not found");
  }
  await prisma.careerNews.delete({ where: { id } });
}
