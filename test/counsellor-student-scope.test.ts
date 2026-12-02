import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { authRequest } from "./helpers/http.js";

const app = createApp();
const DOMAIN = "@test-cn-scope.example";
const PROJECT_NAME = "Test Project Counsellor Student Scope";

// Report + counsellor-chart routes are scoped to a counsellor's own students (a session
// with them), same set GET /students returns. Anything else is a 404 "Student not found",
// distinguishable from "student exists but no assessment result yet".
let studentId: string;
let ownerUserId: string; // counsellor with a session with the student
let otherUserId: string; // counsellor without one

let phoneSeq = 0;
function phone() {
  phoneSeq += 1;
  return `+9198765890${String(phoneSeq).padStart(2, "0")}`;
}

async function cleanup() {
  await prisma.project.deleteMany({ where: { name: PROJECT_NAME } });
  await prisma.user.deleteMany({ where: { email: { contains: DOMAIN } } });
}

async function makeCounsellor(tag: string) {
  const user = await prisma.user.create({
    data: { email: `cn-${tag}${DOMAIN}`, passwordHash: "x", role: "COUNSELLOR", firstName: "Scope", lastName: tag },
  });
  const counsellor = await prisma.counsellor.create({
    data: { userId: user.id, counsellorCode: `CNSC${tag}`, mobile: phone() },
  });
  return { userId: user.id, counsellorId: counsellor.id };
}

describe("Report + counsellor chart — counsellor scoping", () => {
  beforeAll(async () => {
    await cleanup();
    const project = await prisma.project.create({
      data: {
        code: "P-CNSC",
        name: PROJECT_NAME,
        address: "1 Scope St",
        contactNumber: phone(),
        primaryEmail: `project${DOMAIN}`,
        fromDate: new Date("2026-01-01"),
        toDate: new Date("2027-12-31"),
      },
    });
    const created = await authRequest(app).post("/api/v1/students").send({
      firstName: "Scoped",
      lastName: "Student",
      email: `student${DOMAIN}`,
      mobile: phone(),
      studentCode: "CNSCS1",
      projectId: project.id,
      className: "Grade 9",
      divisionName: "A",
      parentMobile: phone(),
      parentEmail: `parent${DOMAIN}`,
      fatherName: "F",
    });
    expect(created.status).toBe(201);
    studentId = created.body.student.id;

    const owner = await makeCounsellor("OWNER");
    const other = await makeCounsellor("OTHER");
    ownerUserId = owner.userId;
    otherUserId = other.userId;
    await prisma.session.create({
      data: {
        studentId,
        counsellorId: owner.counsellorId,
        sessionNumber: "SESSION_1",
        scheduledDate: new Date("2027-03-01"),
        startTime: "10:00",
        endTime: "10:45",
        status: "SCHEDULED",
      },
    });
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  const owner = () => authRequest(app, "COUNSELLOR", { userId: ownerUserId });
  const other = () => authRequest(app, "COUNSELLOR", { userId: otherUserId });

  it("lets the student's counsellor through, and 404s another counsellor (summary)", async () => {
    const ok = await owner().get(`/api/v1/reports/students/${studentId}/summary`);
    expect(ok.status).toBe(200);
    expect(ok.body.available).toBe(false); // exists, just not scored yet

    const denied = await other().get(`/api/v1/reports/students/${studentId}/summary`);
    expect(denied.status).toBe(404);
    expect(denied.body.error?.message ?? denied.body.message).toMatch(/student not found/i);
  });

  it("scopes the full report: owner reaches the report logic, other gets 'Student not found'", async () => {
    const ownerRes = await owner().get(`/api/v1/reports/students/${studentId}/assessment`);
    expect(ownerRes.status).toBe(404); // no assessment result yet — but past the guard
    expect(JSON.stringify(ownerRes.body)).toMatch(/No assessment result/);

    const otherRes = await other().get(`/api/v1/reports/students/${studentId}/assessment`);
    expect(otherRes.status).toBe(404);
    expect(JSON.stringify(otherRes.body)).toMatch(/Student not found/);
  });

  it("scopes the report PDF download before any render", async () => {
    const res = await other().get(`/api/v1/reports/students/${studentId}/pdf`);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).toMatch(/Student not found/);
  });

  it("scopes chart reads and the chart PDF", async () => {
    expect((await other().get(`/api/v1/counsellor-chart/students/${studentId}`)).status).toBe(404);
    expect((await other().get(`/api/v1/counsellor-chart/students/${studentId}/pdf`)).status).toBe(404);
    const ok = await owner().get(`/api/v1/counsellor-chart/students/${studentId}`);
    expect(JSON.stringify(ok.body)).not.toMatch(/Student not found/);
  });

  it("scopes chart writes: save, finalize, mirror-pair amend/revert", async () => {
    const base = `/api/v1/counsellor-chart/students/${studentId}`;
    expect((await other().put(base).send({ strengths: ["x"] })).status).toBe(404);
    expect((await other().post(`${base}/finalize`).send({})).status).toBe(404);
    expect((await other().post(`${base}/mirror-pair-amendments`).send({ questionCode: "Q1", amendedOption: 3 })).status).toBe(404);
    expect((await other().delete(`${base}/mirror-pair-amendments/Q1`)).status).toBe(404);
    // Nothing was written for the other counsellor's attempts.
    const chart = await prisma.counsellorChart.findUnique({ where: { studentId } });
    expect(chart?.strengths ?? []).toEqual([]);
  });

  it("does not affect admins", async () => {
    expect((await authRequest(app).get(`/api/v1/reports/students/${studentId}/summary`)).status).toBe(200);
    expect((await authRequest(app).get(`/api/v1/counsellor-chart/students/${studentId}`)).status).toBe(200);
  });

  it("a COUNSELLOR login with no Counsellor row is scoped to nothing", async () => {
    const ghost = authRequest(app, "COUNSELLOR", { userId: "no-such-user" });
    expect((await ghost.get(`/api/v1/reports/students/${studentId}/summary`)).status).toBe(404);
  });
});
