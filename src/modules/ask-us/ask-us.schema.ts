import { z } from "zod";

// Matches the UI's textarea (maxLength 500).
export const ASK_US_MAX_LENGTH = 500;

export const askUsBodySchema = z.object({
  question: z.string().trim().min(1, "Question is required").max(ASK_US_MAX_LENGTH),
});
export type AskUsBody = z.infer<typeof askUsBodySchema>;
