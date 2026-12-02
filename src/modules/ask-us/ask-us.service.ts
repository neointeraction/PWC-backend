import { prisma } from "../../config/prisma.js";
import { env } from "../../config/env.js";
import { AppError, NotFoundError } from "../../common/errors/AppError.js";
import { fullName } from "../../common/utils/fullName.js";
import type { AccessTokenPayload } from "../../common/middlewares/auth.js";
import { sendTemplateEmail } from "../email/email.service.js";
import type { AskUsBody } from "./ask-us.schema.js";

// A real person's question lands in a human inbox, so cap how fast one login can send them.
const MAX_QUESTIONS_PER_HOUR = 5;

const ROLE_LABEL: Record<string, string> = { STUDENT: "Student", COUNSELLOR: "Counsellor" };

// "Ask Us": record the question, then email it to the Ask Us inbox with the asker's login
// email as reply-to (so the inbox's Reply reaches them). The row is kept even if the send
// fails (emailSentAt stays null) and the caller gets a 502 — the UI must not tell the user
// "we'll reply" for a question nobody received.
export async function submitQuestion(input: AskUsBody, requestingUser: AccessTokenPayload) {
  const user = await prisma.user.findUnique({
    where: { id: requestingUser.sub },
    select: { id: true, email: true, firstName: true, lastName: true, role: true },
  });
  if (!user) {
    throw new NotFoundError("User not found");
  }

  const recent = await prisma.askUsQuestion.count({
    where: { userId: user.id, createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) } },
  });
  if (recent >= MAX_QUESTIONS_PER_HOUR) {
    throw new AppError("You've sent several questions recently. Please try again in a while.", 429);
  }

  const record = await prisma.askUsQuestion.create({
    data: { userId: user.id, question: input.question },
    select: { id: true, createdAt: true },
  });

  try {
    await sendTemplateEmail(
      env.ASK_US_INBOX_EMAIL,
      "ASK_US_QUESTION",
      {
        senderName: fullName(user) || user.email,
        senderEmail: user.email,
        senderRole: ROLE_LABEL[user.role] ?? user.role,
        question: input.question,
      },
      undefined,
      { replyTo: user.email }
    );
  } catch (err) {
    console.error(`[ask-us] failed to email question ${record.id}:`, err);
    throw new AppError("We couldn't send your question right now. Please try again.", 502);
  }

  const sent = await prisma.askUsQuestion.update({
    where: { id: record.id },
    data: { emailSentAt: new Date() },
    select: { id: true, createdAt: true },
  });
  return { id: sent.id, submittedAt: sent.createdAt, replyTo: user.email };
}
