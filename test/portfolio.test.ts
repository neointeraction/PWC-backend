import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { authRequest, bearer } from "./helpers/http.js";

const app = createApp();
const DOMAIN = "@test-portfolio.example";
const PROJECT_NAME = "Test Project Portfolio";
const BASE = "/api/v1/students/me/portfolio";

let aStudentId: string;
let aToken: string;
let bToken: string;
let phoneSeq = 0;
const phone = () => `+9198765920${String(++phoneSeq).padStart(2, "0")}`;

async function cleanup() {
  await prisma.project.deleteMany({ where: { name: PROJECT_NAME } });
  await prisma.user.deleteMany({ where: { email: { contains: DOMAIN } } });
}

async function makeStudent(tag: string, projectId: string) {
  const res = await authRequest(app).post("/api/v1/students").send({
    firstName: "Port",
    lastName: tag,
    email: `student-${tag.toLowerCase()}${DOMAIN}`,
    mobile: phone(),
    studentCode: `PORT${tag}`,
    projectId,
    className: "Grade 9",
    divisionName: "A",
    parentMobile: phone(),
    parentEmail: `parent-${tag.toLowerCase()}${DOMAIN}`,
    fatherName: "F",
  });
  expect(res.status).toBe(201);
  const row = await prisma.student.findUnique({ where: { id: res.body.student.id }, select: { id: true, userId: true } });
  return { id: row!.id, token: bearer("STUDENT", { userId: row!.userId }) };
}

const project = { category: "projects", title: "School Website", description: "HTML + CSS", tags: ["Web", "HTML"], date: "2026-08" };

describe("Career portfolio", () => {
  beforeAll(async () => {
    await cleanup();
    const p = await prisma.project.create({
      data: {
        code: "P-PORT",
        name: PROJECT_NAME,
        address: "1 Port St",
        contactNumber: phone(),
        primaryEmail: `project${DOMAIN}`,
        fromDate: new Date("2026-01-01"),
        toDate: new Date("2027-12-31"),
      },
    });
    const a = await makeStudent("A", p.id);
    aStudentId = a.id;
    aToken = a.token;
    bToken = (await makeStudent("B", p.id)).token;
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  const as = (token: string) => ({
    get: (u: string) => request(app).get(u).set("Authorization", token),
    post: (u: string) => request(app).post(u).set("Authorization", token),
    patch: (u: string) => request(app).patch(u).set("Authorization", token),
    put: (u: string) => request(app).put(u).set("Authorization", token),
    delete: (u: string) => request(app).delete(u).set("Authorization", token),
  });

  it("is student-only", async () => {
    expect((await request(app).get(BASE)).status).toBe(401);
    for (const role of ["ADMIN", "COUNSELLOR"] as const) {
      expect((await authRequest(app, role).get(BASE)).status).toBe(403);
    }
  });

  it("starts empty with two empty wish list slots", async () => {
    const res = await as(aToken).get(BASE);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [], wishList: ["", ""] });
  });

  it("creates entries (lowercase category), newest first", async () => {
    const first = await as(aToken).post(`${BASE}/items`).send(project);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ category: "projects", title: "School Website", tags: ["Web", "HTML"], date: "2026-08" });

    const skill = await as(aToken).post(`${BASE}/items`).send({ category: "skills", title: "Public Speaking", date: "2026-07" });
    expect(skill.status).toBe(201);
    expect(skill.body).toMatchObject({ category: "skills", description: "", tags: [] });

    const list = await as(aToken).get(BASE);
    expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([skill.body.id, first.body.id]);
  });

  it("validates limits: title 80, description 240, 6 unique tags, YYYY-MM, category", async () => {
    const post = (b: object) => as(aToken).post(`${BASE}/items`).send(b);
    expect((await post({ ...project, title: "" })).status).toBe(400);
    expect((await post({ ...project, title: "x".repeat(81) })).status).toBe(400);
    expect((await post({ ...project, description: "x".repeat(241) })).status).toBe(400);
    expect((await post({ ...project, tags: ["a", "b", "c", "d", "e", "f", "g"] })).status).toBe(400);
    expect((await post({ ...project, tags: ["a", "a"] })).status).toBe(400);
    expect((await post({ ...project, date: "2026-13" })).status).toBe(400);
    expect((await post({ ...project, date: "2026-8" })).status).toBe(400);
    expect((await post({ ...project, category: "hobbies" })).status).toBe(400);
    expect((await post({ ...project, title: "x".repeat(80), description: "y".repeat(240), tags: ["a", "b", "c", "d", "e", "f"] })).status).toBe(201);
  });

  it("updates and deletes own entries; category can't change", async () => {
    const created = await as(aToken).post(`${BASE}/items`).send({ ...project, title: "Editable" });
    const id = created.body.id as string;

    const upd = await as(aToken).patch(`${BASE}/items/${id}`).send({ title: "Edited", category: "skills", tags: [] });
    expect(upd.status).toBe(200);
    expect(upd.body).toMatchObject({ title: "Edited", category: "projects", tags: [] });
    expect((await as(aToken).patch(`${BASE}/items/${id}`).send({})).status).toBe(400);

    expect((await as(aToken).delete(`${BASE}/items/${id}`)).status).toBe(204);
    expect((await as(aToken).delete(`${BASE}/items/${id}`)).status).toBe(404);
  });

  it("another student can't see, edit or delete my entries (404)", async () => {
    const mine = await as(aToken).post(`${BASE}/items`).send({ ...project, title: "Private" });
    const id = mine.body.id as string;

    const theirs = await as(bToken).get(BASE);
    expect(theirs.body.items.some((i: { id: string }) => i.id === id)).toBe(false);
    expect((await as(bToken).patch(`${BASE}/items/${id}`).send({ title: "Hacked" })).status).toBe(404);
    expect((await as(bToken).delete(`${BASE}/items/${id}`)).status).toBe(404);
    expect((await prisma.portfolioItem.findUnique({ where: { id } }))?.title).toBe("Private");
  });

  it("saves and returns the two-slot wish list; the same career can't fill both", async () => {
    const set = await as(aToken).put(`${BASE}/wish-list`).send({ wishList: ["aviation|pilot|commercial pilot", ""] });
    expect(set.status).toBe(200);
    expect(set.body.wishList).toEqual(["aviation|pilot|commercial pilot", ""]);
    expect((await as(aToken).get(BASE)).body.wishList).toEqual(["aviation|pilot|commercial pilot", ""]);

    const both = await as(aToken).put(`${BASE}/wish-list`).send({ wishList: ["x|y|z", "x|y|z"] });
    expect(both.status).toBe(400);
    expect((await as(aToken).put(`${BASE}/wish-list`).send({ wishList: ["", ""] })).status).toBe(200);
    expect((await as(aToken).put(`${BASE}/wish-list`).send({ wishList: ["only-one"] })).status).toBe(400);
    // Student B is unaffected.
    expect((await as(bToken).get(BASE)).body.wishList).toEqual(["", ""]);
  });

  it("caps a portfolio at 200 entries", async () => {
    const existing = await prisma.portfolioItem.count({ where: { studentId: aStudentId } });
    await prisma.portfolioItem.createMany({
      data: Array.from({ length: 200 - existing }, (_, i) => ({
        studentId: aStudentId,
        category: "SKILLS" as const,
        title: `bulk ${i}`,
        tags: [],
        date: "2026-01",
      })),
    });
    expect((await as(aToken).post(`${BASE}/items`).send(project)).status).toBe(400);
  });
});
