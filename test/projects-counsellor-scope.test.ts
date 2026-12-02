import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { authRequest } from "./helpers/http.js";

const app = createApp();
const DOMAIN = "@test-proj-scope.example";
const NAME_PREFIX = "Test Project Scope";

// Counsellor project scoping on GET /projects and GET /projects/:id:
//   P1 — counsellor assigned (ProjectCounsellor); holds one of their students (fresh, not
//        flagged) and someone else's student (idle 5 days → flagged)
//   P2 — not assigned, but the counsellor has a session with a student there
//   P3 — neither
let p1: string;
let p2: string;
let p3: string;
let counsellorUserId: string;

let phoneSeq = 0;
function phone() {
  phoneSeq += 1;
  return `+9198765880${String(phoneSeq).padStart(2, "0")}`;
}

async function makeProject(suffix: string) {
  const project = await prisma.project.create({
    data: {
      code: `P-SCOPE-${suffix}`,
      name: `${NAME_PREFIX} ${suffix}`,
      address: `${suffix} Scope St`,
      contactNumber: phone(),
      primaryEmail: `project-${suffix.toLowerCase()}${DOMAIN}`,
      fromDate: new Date("2026-01-01"),
      toDate: new Date("2027-12-31"),
    },
  });
  return project.id;
}

async function makeStudent(tag: string, projectId: string) {
  const res = await authRequest(app).post("/api/v1/students").send({
    firstName: "Scope",
    lastName: tag,
    email: `student-${tag.toLowerCase()}${DOMAIN}`,
    mobile: phone(),
    studentCode: `SCOPE${tag}`,
    projectId,
    className: "Grade 9",
    divisionName: "A",
    parentMobile: phone(),
    parentEmail: `parent-${tag.toLowerCase()}${DOMAIN}`,
    fatherName: "F",
  });
  expect(res.status).toBe(201);
  return res.body.student.id as string;
}

// Distinct start times: (counsellorId, scheduledDate, startTime) is unique.
async function bookSession(studentId: string, counsellorId: string, startTime: string, endTime: string) {
  await prisma.session.create({
    data: {
      studentId,
      counsellorId,
      sessionNumber: "SESSION_1",
      scheduledDate: new Date("2027-03-01"),
      startTime,
      endTime,
      status: "SCHEDULED",
    },
  });
}

// Projects first: that cascades their students and so the sessions pointing at the
// counsellor, which would otherwise block deleting the counsellor's User.
async function cleanup() {
  await prisma.project.deleteMany({ where: { name: { startsWith: NAME_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { contains: DOMAIN } } });
}

describe("Projects — counsellor scoping", () => {
  beforeAll(async () => {
    await cleanup(); // leftovers from an interrupted run
    p1 = await makeProject("A");
    p2 = await makeProject("B");
    p3 = await makeProject("C");

    const cUser = await prisma.user.create({
      data: { email: `counsellor${DOMAIN}`, passwordHash: "x", role: "COUNSELLOR", firstName: "Scope", lastName: "Counsellor" },
    });
    counsellorUserId = cUser.id;
    const counsellor = await prisma.counsellor.create({
      data: { userId: cUser.id, counsellorCode: "SCOPECN1", mobile: phone() },
    });
    await prisma.projectCounsellor.create({ data: { projectId: p1, counsellorId: counsellor.id } });

    const mine = await makeStudent("MINE", p1);
    await bookSession(mine, counsellor.id, "10:00", "10:45");

    // Someone else's student in P1, idle on "Invited" for 5 days → 🚩 flagged.
    const other = await makeStudent("OTHER", p1);
    await prisma.student.update({
      where: { id: other },
      data: { createdAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000) },
    });

    const viaSession = await makeStudent("SESSION", p2);
    await bookSession(viaSession, counsellor.id, "11:00", "11:45");

    await makeStudent("NONE", p3);
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  function scopeProjects(body: { id: string; hasFlaggedStudent: boolean }[]) {
    return body.filter((p) => [p1, p2, p3].includes(p.id));
  }

  it("admin still sees every project, with the project-wide 🚩 aggregate", async () => {
    const res = await authRequest(app).get("/api/v1/projects");
    expect(res.status).toBe(200);
    const mine = scopeProjects(res.body);
    expect(mine.map((p) => p.id).sort()).toEqual([p1, p2, p3].sort());
    expect(mine.find((p) => p.id === p1)!.hasFlaggedStudent).toBe(true);
  });

  it("counsellor sees only assigned projects and projects where they have a session", async () => {
    const res = await authRequest(app, "COUNSELLOR", { userId: counsellorUserId }).get("/api/v1/projects");
    expect(res.status).toBe(200);
    const ids = scopeProjects(res.body).map((p) => p.id);
    expect(ids.sort()).toEqual([p1, p2].sort());
  });

  it("counsellor's 🚩 aggregate only counts their own students", async () => {
    const res = await authRequest(app, "COUNSELLOR", { userId: counsellorUserId }).get("/api/v1/projects");
    const p1Row = scopeProjects(res.body).find((p) => p.id === p1)!;
    // The flagged student in P1 isn't theirs, so P1 isn't flagged for them.
    expect(p1Row.hasFlaggedStudent).toBe(false);
  });

  it("counsellor can open their projects but gets 404 for others", async () => {
    const counsellor = authRequest(app, "COUNSELLOR", { userId: counsellorUserId });
    expect((await counsellor.get(`/api/v1/projects/${p1}`)).status).toBe(200);
    expect((await counsellor.get(`/api/v1/projects/${p2}`)).status).toBe(200);
    expect((await counsellor.get(`/api/v1/projects/${p3}`)).status).toBe(404);
    expect((await authRequest(app).get(`/api/v1/projects/${p3}`)).status).toBe(200);
  });

  it("a COUNSELLOR login with no Counsellor row sees no projects", async () => {
    const res = await authRequest(app, "COUNSELLOR", { userId: "no-such-counsellor-user" }).get("/api/v1/projects");
    expect(res.status).toBe(200);
    expect(scopeProjects(res.body)).toEqual([]);
  });
});
