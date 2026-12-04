import { z } from "zod";

// Lowercase ids match the UI's PortfolioCategory exactly (stored as the Prisma enum).
export const PORTFOLIO_CATEGORIES = [
  "certifications",
  "projects",
  "competitions",
  "skills",
  "activities",
  "achievements",
] as const;
export type PortfolioCategoryId = (typeof PORTFOLIO_CATEGORIES)[number];

// Limits mirror the UI's inputs: title 80, description 240, up to 6 tags, month picker.
const title = z.string().trim().min(1, "Name is required").max(80);
const description = z.string().trim().max(240);
const tags = z
  .array(z.string().trim().min(1).max(40))
  .max(6)
  .refine((t) => new Set(t).size === t.length, "Tags must be unique");
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Must be YYYY-MM");

export const PORTFOLIO_STATUSES = ["not_started", "in_progress", "completed", "discontinued"] as const;
export type PortfolioStatusId = (typeof PORTFOLIO_STATUSES)[number];

export const createPortfolioItemSchema = z.object({
  category: z.enum(PORTFOLIO_CATEGORIES),
  title,
  description: description.default(""),
  tags: tags.default([]),
  date: month,
});
export type CreatePortfolioItemInput = z.infer<typeof createPortfolioItemSchema>;

// Category is fixed once created (the edit modal doesn't change it).
export const updatePortfolioItemSchema = z
  // `date` may be "" to clear a counsellor task's completion month. `status` is only
  // meaningful on counsellor-assigned entries (rejected on the student's own).
  .object({ title, description, tags, date: month.or(z.literal("")), status: z.enum(PORTFOLIO_STATUSES) })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Provide at least one field to update");
export type UpdatePortfolioItemInput = z.infer<typeof updatePortfolioItemSchema>;

export const portfolioItemParamsSchema = z.object({
  itemId: z.string().cuid(),
});

// Two slots; "" = empty. The same career can't fill both.
export const wishListBodySchema = z.object({
  wishList: z
    .tuple([z.string().trim().max(300), z.string().trim().max(300)])
    .refine(([a, b]) => !a || a !== b, "The same career can't be in both wish list slots"),
});
export type WishListBody = z.infer<typeof wishListBodySchema>;
