import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { authRequest, bearer } from "./helpers/http.js";

const app = createApp();
const TAG = "[test-career-news]";

const valid = {
  heading: `${TAG} Semiconductor careers`,
  description: "New fabs are creating roles for students.",
  link: "https://example.com/news",
  imageUrl: "https://example.com/img.jpg",
};

const SUPER_EMAIL = "superadmin@test-career-news.example";
let superUserId: string;

async function cleanup() {
  await prisma.careerNews.deleteMany({ where: { heading: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: SUPER_EMAIL } });
}

// `createdById` is a real FK, so posting needs a token for a real user (like production).
const superAdmin = () => authRequest(app, "SUPER_ADMIN", { userId: superUserId });

describe("Career news", () => {
  beforeAll(async () => {
    await cleanup();
    const u = await prisma.user.create({
      data: { email: SUPER_EMAIL, passwordHash: "x", role: "SUPER_ADMIN", firstName: "Super", lastName: "Admin" },
    });
    superUserId = u.id;
  });
  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it("requires login to read", async () => {
    expect((await request(app).get("/api/v1/career-news")).status).toBe(401);
  });

  it("only a super admin can post (admin, counsellor, student are 403)", async () => {
    for (const role of ["ADMIN", "COUNSELLOR", "STUDENT"] as const) {
      const res = await authRequest(app, role).post("/api/v1/career-news").send(valid);
      expect(res.status).toBe(403);
    }
  });

  it("posts, then lists newest first for any logged-in role", async () => {
    const first = await superAdmin().post("/api/v1/career-news").send(valid);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ heading: valid.heading, link: valid.link, imageUrl: valid.imageUrl });
    expect(first.body.id).toBeTruthy();
    expect(first.body.postedAt).toBeTruthy();

    const second = await superAdmin()
      .post("/api/v1/career-news")
      .send({ ...valid, heading: `${TAG} Second` });
    expect(second.status).toBe(201);

    for (const role of ["STUDENT", "COUNSELLOR", "ADMIN"] as const) {
      const list = await authRequest(app, role).get("/api/v1/career-news");
      expect(list.status).toBe(200);
      const mine = (list.body as { id: string; heading: string }[]).filter((n) => n.heading.startsWith(TAG));
      expect(mine.map((n) => n.id)).toEqual([second.body.id, first.body.id]);
    }
  });

  it("accepts a small base64 image data URL", async () => {
    const res = await superAdmin()
      .post("/api/v1/career-news")
      .send({ ...valid, heading: `${TAG} Data URL`, imageUrl: "data:image/png;base64,iVBORw0KGgo=" });
    expect(res.status).toBe(201);
  });

  it("rejects non-http links/images, missing fields and oversized headings", async () => {
    const post = (body: object) => superAdmin().post("/api/v1/career-news").send(body);
    expect((await post({ ...valid, link: "javascript:alert(1)" })).status).toBe(400);
    expect((await post({ ...valid, imageUrl: "data:image/svg+xml;base64,PHN2Zz4=" })).status).toBe(400);
    expect((await post({ ...valid, imageUrl: "ftp://example.com/a.png" })).status).toBe(400);
    expect((await post({ ...valid, heading: "" })).status).toBe(400);
    expect((await post({ ...valid, description: "  " })).status).toBe(400);
    expect((await post({ ...valid, heading: "x".repeat(141) })).status).toBe(400);
  });

  it("only a super admin can delete; 404 for an unknown id", async () => {
    const created = await superAdmin()
      .post("/api/v1/career-news")
      .send({ ...valid, heading: `${TAG} To delete` });
    const id = created.body.id as string;

    expect((await request(app).delete(`/api/v1/career-news/${id}`).set("Authorization", bearer("ADMIN"))).status).toBe(403);
    expect((await superAdmin().delete(`/api/v1/career-news/${id}`)).status).toBe(204);
    expect((await superAdmin().delete(`/api/v1/career-news/${id}`)).status).toBe(404);
  });
});
