import argon2 from "argon2";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authRequest } from "./helpers/http.js";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";

// Counsellor self-service on the Manage Sessions page: "Update My Availability" (POST
// /sessions/slots) and assigning a student into one of their own open slots (POST
// /sessions). Admins can do both for anyone; a counsellor only for themself.

vi.mock("../src/modules/email/email.service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/modules/email/email.service.js")>()),
  sendTemplateEmail: vi.fn().mockResolvedValue({}),
}));

const app = createApp();

const PROJECT_NAME_PREFIX = "Test Project Counsellor Self Service";
const EMAIL_MARKER = "cself-";

let projectId: string;
let otherProjectId: string;
let counsellorA: { id: string; userId: string };
let counsellorB: { id: string; userId: string };
let studentId: string;
let otherProjectStudentId: string;

async function cleanup(): Promise<void> {
  const projects = await prisma.project.findMany({ where: { name: { startsWith: PROJECT_NAME_PREFIX } } });
  const projectIds = projects.map((p) => p.id);
  const students = await prisma.student.findMany({ where: { projectId: { in: projectIds } } });
  const counsellors = await prisma.counsellor.findMany({ where: { user: { email: { contains: EMAIL_MARKER } } } });

  await prisma.session.deleteMany({ where: { studentId: { in: students.map((s) => s.id) } } });
  await prisma.counsellorSlot.deleteMany({ where: { counsellorId: { in: counsellors.map((c) => c.id) } } });
  await prisma.projectCounsellor.deleteMany({ where: { projectId: { in: projectIds } } });
  await prisma.student.deleteMany({ where: { id: { in: students.map((s) => s.id) } } });
  await prisma.counsellor.deleteMany({ where: { id: { in: counsellors.map((c) => c.id) } } });
  await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
  await prisma.user.deleteMany({
    where: { id: { in: [...students.map((s) => s.userId), ...counsellors.map((c) => c.userId)] } },
  });
}

describe("Counsellor self-service slots and booking", () => {
  beforeAll(async () => {
    await cleanup();
    const passwordHash = await argon2.hash("temp-password");

    const makeProject = (code: string, suffix: string, phone: string) =>
      prisma.project.create({
        data: {
          code,
          name: `${PROJECT_NAME_PREFIX} ${suffix}`,
          address: "1 Self Rd",
          contactNumber: phone,
          primaryEmail: `${code.toLowerCase()}@test-project.example`,
          fromDate: new Date("2026-01-01"),
          toDate: new Date("2027-12-31"),
        },
      });
    projectId = (await makeProject("P-CSELF", "Main", "+919876581001")).id;
    otherProjectId = (await makeProject("P-CSELF2", "Other", "+919876581002")).id;

    const makeCounsellor = async (code: string, mobile: string) => {
      const user = await prisma.user.create({
        data: { email: `${EMAIL_MARKER}${code.toLowerCase()}@test.example`, passwordHash, role: "COUNSELLOR", firstName: "Self", lastName: code },
      });
      const counsellor = await prisma.counsellor.create({ data: { userId: user.id, counsellorCode: code, mobile } });
      return { id: counsellor.id, userId: user.id };
    };
    counsellorA = await makeCounsellor("CN-CSELF-A", "+919876581003");
    counsellorB = await makeCounsellor("CN-CSELF-B", "+919876581004");
    await prisma.projectCounsellor.create({ data: { projectId, counsellorId: counsellorA.id } });
    await prisma.projectCounsellor.create({ data: { projectId, counsellorId: counsellorB.id } });

    const makeStudent = async (code: string, inProject: string, mobile: string, parentMobile: string) => {
      const user = await prisma.user.create({
        data: { email: `${EMAIL_MARKER}${code.toLowerCase()}@test.example`, passwordHash, role: "STUDENT", firstName: "Stu", lastName: code },
      });
      const student = await prisma.student.create({
        data: {
          userId: user.id,
          studentCode: code,
          projectId: inProject,
          className: "Grade 9",
          divisionName: "A",
          mobile,
          parentMobile,
          parentEmail: `${EMAIL_MARKER}parent-${code.toLowerCase()}@test.example`,
          fatherName: "Father",
          fatherOccupation: "Engineer",
          motherName: "Mother",
          motherOccupation: "Doctor",
          workflowStatus: "ASSESSMENT_COMPLETED",
        },
      });
      return student.id;
    };
    studentId = await makeStudent("CSELF-1", projectId, "+919876581005", "+919876581006");
    otherProjectStudentId = await makeStudent("CSELF-2", otherProjectId, "+919876581007", "+919876581008");
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  const asCounsellorA = () => authRequest(app, "COUNSELLOR", { userId: counsellorA.userId });

  it("lets a counsellor add their own availability on an assigned project", async () => {
    const res = await asCounsellorA()
      .post("/api/v1/sessions/slots")
      .send({
        projectId,
        counsellorId: counsellorA.id,
        slots: [
          { date: "2027-03-02", startTime: "10:00", endTime: "10:45" },
          { date: "2027-03-02", startTime: "11:00", endTime: "11:45" },
        ],
      })
      .expect(201);
    expect(res.body.added).toBe(2);
  });

  it("rejects a counsellor adding slots for another counsellor", async () => {
    await asCounsellorA()
      .post("/api/v1/sessions/slots")
      .send({ projectId, counsellorId: counsellorB.id, slots: [{ date: "2027-03-03", startTime: "10:00", endTime: "10:45" }] })
      .expect(403);
  });

  it("rejects a counsellor adding slots on a project they aren't assigned to", async () => {
    await asCounsellorA()
      .post("/api/v1/sessions/slots")
      .send({ projectId: otherProjectId, counsellorId: counsellorA.id, slots: [{ date: "2027-03-03", startTime: "10:00", endTime: "10:45" }] })
      .expect(400);
  });

  it("rejects a counsellor booking for another counsellor", async () => {
    await asCounsellorA()
      .post("/api/v1/sessions")
      .send({ studentId, counsellorId: counsellorB.id, sessionNumber: "SESSION_1", date: "2027-03-02", startTime: "10:00", endTime: "10:45" })
      .expect(403);
  });

  it("rejects a counsellor booking a student from a project they aren't on", async () => {
    await asCounsellorA()
      .post("/api/v1/sessions")
      .send({ studentId: otherProjectStudentId, counsellorId: counsellorA.id, sessionNumber: "SESSION_1", date: "2027-03-02", startTime: "10:00", endTime: "10:45" })
      .expect(403);
  });

  it("rejects a counsellor booking a time with no slot of theirs", async () => {
    await asCounsellorA()
      .post("/api/v1/sessions")
      .send({ studentId, counsellorId: counsellorA.id, sessionNumber: "SESSION_1", date: "2027-03-05", startTime: "10:00", endTime: "10:45" })
      .expect(400);
  });

  it("lets a counsellor assign a student into their own open slot, claiming it", async () => {
    const res = await asCounsellorA()
      .post("/api/v1/sessions")
      .send({ studentId, counsellorId: counsellorA.id, sessionNumber: "SESSION_1", date: "2027-03-02", startTime: "10:00", endTime: "10:45" })
      .expect(201);
    expect(res.body.status).toBe("SCHEDULED");

    const slot = await prisma.counsellorSlot.findUnique({
      where: { counsellorId_slotDate_startTime: { counsellorId: counsellorA.id, slotDate: new Date("2027-03-02"), startTime: "10:00" } },
    });
    expect(slot?.status).toBe("BOOKED");
    expect(slot?.sessionId).toBe(res.body.id);
  });

  it("rejects a counsellor booking into an already-booked slot", async () => {
    await asCounsellorA()
      .post("/api/v1/sessions")
      .send({ studentId, counsellorId: counsellorA.id, sessionNumber: "SESSION_2", date: "2027-03-02", startTime: "10:00", endTime: "10:45" })
      .expect(409);
  });

  it("still lets an admin book any time without a slot", async () => {
    await authRequest(app)
      .post("/api/v1/sessions")
      .send({ studentId, counsellorId: counsellorB.id, sessionNumber: "SESSION_2", date: "2027-03-09", startTime: "15:00", endTime: "15:45" })
      .expect(201);
  });
});
