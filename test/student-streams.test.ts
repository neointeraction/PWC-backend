import { authRequest } from "./helpers/http.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { setStage } from "./helpers/stage.js";
import { classLevel, isSeniorClass } from "../src/common/constants/streams.js";
import { assessmentBankCode } from "../src/common/utils/studentCohort.js";
import { questionScopeWhere } from "../src/modules/assessment/assessment.service.js";

const app = createApp();
const COHORT = "TEST_STREAM_COHORT";
let projectId: string;
let seq = 0;

async function makeStudent(className: string, extra: Record<string, unknown> = {}) {
  seq += 1;
  const res = await authRequest(app)
    .post("/api/v1/students")
    .send({
      firstName: "Str",
      email: `str${seq}@test-streams.example`,
      mobile: `+91987655${String(seq).padStart(4, "0")}`,
      studentCode: `STRM${seq}`,
      projectId,
      className,
      divisionName: "A",
      ...extra,
    });
  return res;
}

describe("Class 11/12 stream & sub-stream", () => {
  beforeAll(async () => {
    const project = await prisma.project.create({
      data: {
        code: "P-STREAM",
        name: "Test Project Streams",
        address: "1 Stream St",
        contactNumber: "+919876540099",
        primaryEmail: "streams@test-project.example",
        fromDate: new Date("2026-01-01"),
        toDate: new Date("2027-12-31"),
      },
    });
    projectId = project.id;
    const base = { cohort: COHORT, section: "RIASEC" as const, format: "LIKERT_5" as const, trait: "REALISTIC" };
    await prisma.assessmentQuestion.createMany({
      data: [
        { ...base, order: 1, displayOrder: 1, questionCode: "T1", fieldKey: "t1", questionText: "all" },
        { ...base, order: 2, displayOrder: 2, questionCode: "T2", fieldKey: "t2", questionText: "science", streams: ["SCIENCE"] },
        { ...base, order: 3, displayOrder: 3, questionCode: "T3", fieldKey: "t3", questionText: "pcm", subStreams: ["PCM"] },
        { ...base, order: 4, displayOrder: 4, questionCode: "T4", fieldKey: "t4", questionText: "commerce", streams: ["COMMERCE"] },
      ],
    });
  });

  afterAll(async () => {
    await prisma.assessmentQuestion.deleteMany({ where: { cohort: COHORT } });
    await prisma.user.deleteMany({ where: { email: { contains: "@test-streams.example" } } });
    await prisma.project.deleteMany({ where: { name: { startsWith: "Test Project Streams" } } });
    await prisma.$disconnect();
  });

  it("parses the class level from free text", () => {
    expect(classLevel("Class 11")).toBe(11);
    expect(classLevel("Grade 12 B")).toBe(12);
    expect(classLevel("XI")).toBe(11);
    expect(classLevel("10th")).toBe(10);
    expect(classLevel("Nursery")).toBeNull();
    expect(isSeniorClass("Class 9")).toBe(false);
  });

  describe("create / admin PATCH validation", () => {
    it("stores codes for a Class 11 student, accepting a code or a label", async () => {
      const a = await makeStudent("Class 11", { stream: "SCIENCE", subStream: "PCM" });
      expect(a.status).toBe(201);
      expect(a.body.student).toMatchObject({ stream: "SCIENCE", subStream: "PCM" });

      const b = await makeStudent("Class 12", { stream: "Commerce", subStream: "Commerce with Maths" });
      expect(b.status).toBe(201);
      expect(b.body.student).toMatchObject({ stream: "COMMERCE", subStream: "COMMERCE_WITH_MATHS" });
    });

    it("rejects a subStream that does not belong to the stream (400)", async () => {
      const res = await makeStudent("Class 11", { stream: "COMMERCE", subStream: "PCM" });
      expect(res.status).toBe(400);
    });

    it("rejects an unknown value and a lone stream/subStream (400)", async () => {
      expect((await makeStudent("Class 11", { stream: "ARTS2", subStream: "PCM" })).status).toBe(400);
      expect((await makeStudent("Class 11", { stream: "SCIENCE" })).status).toBe(400);
    });

    it("rejects stream fields for Class 9/10 (400) and allows them to be omitted", async () => {
      expect((await makeStudent("Class 10", { stream: "SCIENCE", subStream: "PCM" })).status).toBe(400);
      const ok = await makeStudent("Class 10");
      expect(ok.status).toBe(201);
      expect(ok.body.student.stream).toBeNull();
    });

    it("allows a Class 11 student with no stream yet (legacy) and reads don't break", async () => {
      const created = await makeStudent("Class 11");
      expect(created.status).toBe(201);
      const get = await authRequest(app).get(`/api/v1/students/${created.body.student.id}`);
      expect(get.status).toBe(200);
      expect(get.body).toMatchObject({ stream: null, subStream: null });
    });

    it("admin PATCH sets the pair, validates it, and clears it when the class drops to 9/10", async () => {
      const created = await makeStudent("Class 11");
      const id = created.body.student.id;
      const bad = await authRequest(app).patch(`/api/v1/students/${id}`).send({ stream: "COMMERCE", subStream: "PCB" });
      expect(bad.status).toBe(400);
      const ok = await authRequest(app).patch(`/api/v1/students/${id}`).send({ stream: "SCIENCE", subStream: "PCB" });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ stream: "SCIENCE", subStream: "PCB" });
      const down = await authRequest(app).patch(`/api/v1/students/${id}`).send({ className: "Class 10" });
      expect(down.body).toMatchObject({ stream: null, subStream: null });
    });
  });

  describe("custom sub-stream (\"Others\")", () => {
    it("stores a custom subStream as typed (trimmed) and reads it back unchanged", async () => {
      const created = await makeStudent("Class 11", { stream: "SCIENCE", subStream: "  PCM + Biotechnology  " });
      expect(created.status).toBe(201);
      expect(created.body.student).toMatchObject({ stream: "SCIENCE", subStream: "PCM + Biotechnology" });

      const id = created.body.student.id;
      const patched = await authRequest(app)
        .patch(`/api/v1/students/${id}`)
        .send({ stream: "Commerce", subStream: "Commerce with Entrepreneurship" });
      expect(patched.status).toBe(200);
      expect(patched.body).toMatchObject({ stream: "COMMERCE", subStream: "Commerce with Entrepreneurship" });

      const get = await authRequest(app).get(`/api/v1/students/${id}`);
      expect(get.body).toMatchObject({ stream: "COMMERCE", subStream: "Commerce with Entrepreneurship" });
    });

    it("PATCH /students/me saves a custom subStream and GET /students/me returns it as-is", async () => {
      const created = await makeStudent("Class 12");
      const userId = created.body.student.userId;
      const patch = await authRequest(app, "STUDENT", { userId })
        .patch("/api/v1/students/me")
        .send({ stream: "HUMANITIES", subStream: "Humanities with Sociology" });
      expect(patch.status).toBe(200);
      const get = await authRequest(app, "STUDENT", { userId }).get("/api/v1/students/me");
      expect(get.status).toBe(200);
      expect(get.body).toMatchObject({
        stream: "HUMANITIES",
        subStream: "Humanities with Sociology",
        subStreamLabel: "Humanities with Sociology",
      });
    });

    it("still normalises a listed label to its code", async () => {
      const res = await makeStudent("Class 11", { stream: "SCIENCE", subStream: "pcm + computer science" });
      expect(res.body.student.subStream).toBe("PCM_COMPUTER_SCIENCE");
    });

    it("rejects an empty / whitespace-only or over-long subStream, and still validates stream (400)", async () => {
      expect((await makeStudent("Class 11", { stream: "SCIENCE", subStream: "" })).status).toBe(400);
      expect((await makeStudent("Class 11", { stream: "SCIENCE", subStream: "   " })).status).toBe(400);
      expect((await makeStudent("Class 11", { stream: "SCIENCE", subStream: "x".repeat(101) })).status).toBe(400);
      expect((await makeStudent("Class 11", { stream: "Engineering", subStream: "Robotics" })).status).toBe(400);
    });

    it("picks the stream-level bank and falls back to general + stream-level questions", async () => {
      expect(assessmentBankCode("CLASS_11_12", "SCIENCE")).toBe("CLASS_11_12_SCIENCE");
      expect(assessmentBankCode("CLASS_11_12", "COMMERCE")).toBe("CLASS_11_12_COMMERCE");
      expect(assessmentBankCode("CLASS_11_12", "HUMANITIES")).toBe("CLASS_11_12_HUMANITIES");

      const s = await makeStudent("Class 11", { stream: "SCIENCE", subStream: "PCM + Biotechnology" });
      const list = await authRequest(app)
        .get("/api/v1/assessment/questions")
        .query({ cohort: COHORT, studentId: s.body.student.id });
      expect(list.status).toBe(200);
      expect(list.body.map((q: { questionCode: string }) => q.questionCode)).toEqual(["T1", "T2"]);

      await setStage(s.body.student.id, "PRE_COUNSELLING_FORMS_SUBMITTED");
      const start = await authRequest(app)
        .post("/api/v1/assessment/attempts")
        .send({ studentId: s.body.student.id, cohort: COHORT });
      expect(start.status).toBe(200);
    });
  });

  describe("question selection", () => {
    it("builds the scope filter: all/untagged + matching stream/subStream", async () => {
      const q = (stream: string | null, subStream: string | null, className = "Class 11") =>
        prisma.assessmentQuestion
          .findMany({ where: questionScopeWhere(COHORT, { className, stream, subStream }), orderBy: { order: "asc" } })
          .then((r) => r.map((x) => x.questionCode));
      expect(await q("SCIENCE", "PCM")).toEqual(["T1", "T2", "T3"]);
      expect(await q("SCIENCE", "PCB")).toEqual(["T1", "T2"]);
      expect(await q("COMMERCE", "COMMERCE_WITH_MATHS")).toEqual(["T1", "T4"]);
      expect(await q("HUMANITIES", "HUMANITIES_MATHS")).toEqual(["T1"]);
      // Class 9/10 are not filtered
      expect(await q(null, null, "Class 9")).toEqual(["T1", "T2", "T3", "T4"]);
    });

    it("serves a Class 11 student only their sub-stream's questions via GET /assessment/questions", async () => {
      const s = await makeStudent("Class 12", { stream: "SCIENCE", subStream: "PCM" });
      const res = await authRequest(app)
        .get("/api/v1/assessment/questions")
        .query({ cohort: COHORT, studentId: s.body.student.id });
      expect(res.status).toBe(200);
      expect(res.body.map((q: { questionCode: string }) => q.questionCode)).toEqual(["T1", "T2", "T3"]);
    });

    it("409 'Profile stream not set' for a Class 11/12 student with no sub-stream", async () => {
      const s = await makeStudent("Class 11");
      const list = await authRequest(app)
        .get("/api/v1/assessment/questions")
        .query({ cohort: COHORT, studentId: s.body.student.id });
      expect(list.status).toBe(409);
      expect(list.body.error?.message ?? list.body.message).toMatch(/stream not set/i);

      await setStage(s.body.student.id, "PRE_COUNSELLING_FORMS_SUBMITTED");
      const start = await authRequest(app)
        .post("/api/v1/assessment/attempts")
        .send({ studentId: s.body.student.id, cohort: COHORT });
      expect(start.status).toBe(409);
    });

    it("confirm-profile requires a stream for Class 11/12 but not for Class 9/10", async () => {
      const senior = await makeStudent("Class 11");
      expect((await authRequest(app).post(`/api/v1/students/${senior.body.student.id}/confirm-profile`)).status).toBe(400);
      const junior = await makeStudent("Class 9");
      expect((await authRequest(app).post(`/api/v1/students/${junior.body.student.id}/confirm-profile`)).status).toBe(200);
    });
  });
});
