import { z } from "zod";

// Only http(s) links/images: these end up in <a href> / <img src> on the frontend, so a
// `javascript:` or similar scheme must never get through.
const httpUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }, "Must be a valid http(s):// URL");

// Until the backend has file storage the UI sends an uploaded image as a data URL, so a
// small raster data URL is accepted too (no SVG — it can carry script). ~2MB of image.
const MAX_DATA_URL_CHARS = 2_800_000;
const dataImageUrl = z
  .string()
  .max(MAX_DATA_URL_CHARS, "Image is too large (max ~2MB)")
  .regex(/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+=*$/, "Must be a PNG, JPEG, WebP or GIF image");

export const createCareerNewsSchema = z.object({
  heading: z.string().trim().min(1, "Heading is required").max(140),
  description: z.string().trim().min(1, "Description is required").max(5000),
  // Optional: omitted, null or "" all mean "no link" (stored as null).
  link: z
    .union([httpUrl, z.literal(""), z.null()])
    .optional()
    .transform((v) => (v ? v : null)),
  imageUrl: z.union([httpUrl, dataImageUrl]),
});
export type CreateCareerNewsInput = z.infer<typeof createCareerNewsSchema>;

export const careerNewsIdParamsSchema = z.object({
  id: z.string().cuid(),
});
