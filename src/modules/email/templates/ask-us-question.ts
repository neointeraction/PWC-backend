import { z } from "zod";
import { heading, paragraph, renderLayout } from "./layout.js";

// Sent to the Ask Us inbox (ASK_US_INBOX_EMAIL), not to the asker — the asker's own
// address goes in as reply-to (see ask-us.service.ts), so hitting Reply reaches them.
export const askUsQuestionDataSchema = z.object({
  senderName: z.string().trim().min(1),
  senderEmail: z.string().email(),
  senderRole: z.string().trim().min(1), // e.g. "Student", "Counsellor"
  question: z.string().trim().min(1),
});
export type AskUsQuestionData = z.infer<typeof askUsQuestionDataSchema>;

// The question is free text typed by a user — escape it before it goes into HTML.
function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderAskUsQuestionEmail(data: AskUsQuestionData) {
  const { senderName, senderEmail, senderRole, question } = data;

  const body = [
    heading("New Ask Us question"),
    paragraph(`<strong>From:</strong> ${esc(senderName)} (${esc(senderRole)}) &lt;${esc(senderEmail)}&gt;`),
    paragraph(`<strong>Question:</strong>`),
    `<p style="margin:0 0 16px;white-space:pre-wrap;">${esc(question)}</p>`,
    paragraph("Reply to this email to answer them directly."),
  ].join("");

  const text = `New Ask Us question\n\nFrom: ${senderName} (${senderRole}) <${senderEmail}>\n\nQuestion:\n${question}\n\nReply to this email to answer them directly.`;

  return {
    subject: `Ask Us: question from ${senderName}`,
    html: renderLayout(body),
    text,
  };
}
