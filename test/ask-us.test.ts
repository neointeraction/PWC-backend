import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

// Mock only the send, keep the rest of the email service — student creation also emails.
vi.mock("../src/modules/email/email.service.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/modules/email/email.service.js")>();
  return { ...actual, sendTemplateEmail: vi.fn().mockResolvedValue({ providerMessageId: "m", subject: "s", provider: "console" }) };
});

import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { env } from "../src/config/env.js";
import { sendTemplateEmail } from "../src/modules/email/email.service.js";
import { authRequest, bearer } from "./helpers/http.js";

const app = createApp();
const DOMAIN = "@test-ask-us.example";
const sendMock = vi.mocked(sendTemplateEmail);

let studentUserId: string;
let studentEmail: string;
let counsellorUserId: string;

async function cleanup() {
  await prisma.user.deleteMany({ where: { email: { contains: DOMAIN } } });
  await prisma.project.deleteMany({ where: { name: "Test Project Ask Us" } });
}

describe("Ask Us", () => {
  beforeAll(async () => {
    await cleanup();
    const project = await prisma.project.create({
      data: {
        code: "P-ASKUS",
        name: "Test Project Ask Us",
        address: "1 Ask St",
        contactNumber: "+919876591001",
        primaryEmail: `project${DOMAIN}`,
        fromDate: new Date("2026-01-01"),
        toDate: new Date("2027-12-31"),
      },
    });
    studentEmail = `student${DOMAIN}`;
    const created = await authRequest(app).post("/api/v1/students").send({
      firstName: "Asha",
      lastName: "Asker",
      email: studentEmail,
      mobile: "+919876591002",
      studentCode: "ASKUS1",
      projectId: project.id,
      className: "Grade 9",
      divisionName: "A",
      parentMobile: "+919876591003",
      parentEmail: `parent${DOMAIN}`,
      fatherName: "F",
    });
    expect(created.status).toBe(201);
    studentUserId = (await prisma.student.findUnique({ where: { id: created.body.student.id }, select: { userId: true } }))!.userId;

    const cUser = await prisma.user.create({
      data: { email: `counsellor${DOMAIN}`, passwordHash: "x", role: "COUNSELLOR", firstName: "Cara", lastName: "Counsel" },
    });
    counsellorUserId = cUser.id;
  });

  beforeEach(async () => {
    sendMock.mockClear();
    sendMock.mockResolvedValue({ providerMessageId: "m", subject: "s", provider: "console" });
    await prisma.askUsQuestion.deleteMany({ where: { user: { email: { contains: DOMAIN } } } });
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  const asStudent = () => bearer("STUDENT", { userId: studentUserId });

  it("emails the inbox with the asker's login email as reply-to, and records it", async () => {
    const res = await request(app)
      .post("/api/v1/ask-us")
      .set("Authorization", asStudent())
      .send({ question: "  What does a data scientist do?  " });
    expect(res.status).toBe(201);
    expect(res.body.replyTo).toBe(studentEmail);

    expect(sendMock).toHaveBeenCalledTimes(1);
    const [to, template, data, attachments, options] = sendMock.mock.calls[0]!;
    expect(to).toBe(env.ASK_US_INBOX_EMAIL);
    expect(template).toBe("ASK_US_QUESTION");
    expect(data).toMatchObject({ senderName: "Asha Asker", senderEmail: studentEmail, senderRole: "Student", question: "What does a data scientist do?" });
    expect(attachments).toBeUndefined();
    expect(options).toEqual({ replyTo: studentEmail });

    const rows = await prisma.askUsQuestion.findMany({ where: { userId: studentUserId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.emailSentAt).not.toBeNull();
  });

  it("is open to counsellors, but not admins or anonymous callers", async () => {
    const asCounsellor = await request(app)
      .post("/api/v1/ask-us")
      .set("Authorization", bearer("COUNSELLOR", { userId: counsellorUserId }))
      .send({ question: "Which colleges for aviation?" });
    expect(asCounsellor.status).toBe(201);
    expect(sendMock.mock.calls[0]![2]).toMatchObject({ senderRole: "Counsellor" });

    expect((await authRequest(app, "ADMIN").post("/api/v1/ask-us").send({ question: "hi" })).status).toBe(403);
    expect((await request(app).post("/api/v1/ask-us").send({ question: "hi" })).status).toBe(401);
  });

  it("validates the question (required, max 500)", async () => {
    const post = (body: object) => request(app).post("/api/v1/ask-us").set("Authorization", asStudent()).send(body);
    expect((await post({})).status).toBe(400);
    expect((await post({ question: "   " })).status).toBe(400);
    expect((await post({ question: "x".repeat(501) })).status).toBe(400);
    expect((await post({ question: "x".repeat(500) })).status).toBe(201);
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it("returns 502 and keeps the row (emailSentAt null) when the email fails", async () => {
    sendMock.mockRejectedValueOnce(new Error("provider down"));
    const res = await request(app).post("/api/v1/ask-us").set("Authorization", asStudent()).send({ question: "Anyone there?" });
    expect(res.status).toBe(502);
    const rows = await prisma.askUsQuestion.findMany({ where: { userId: studentUserId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.emailSentAt).toBeNull();
  });

  it("rate-limits to 5 questions an hour per user", async () => {
    for (let i = 0; i < 5; i++) {
      const ok = await request(app).post("/api/v1/ask-us").set("Authorization", asStudent()).send({ question: `Q${i}` });
      expect(ok.status).toBe(201);
    }
    const blocked = await request(app).post("/api/v1/ask-us").set("Authorization", asStudent()).send({ question: "one more" });
    expect(blocked.status).toBe(429);
    expect(sendMock).toHaveBeenCalledTimes(5);
  });
});
