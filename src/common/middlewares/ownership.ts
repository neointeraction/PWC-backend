import type { Request } from "express";
import { prisma } from "../../config/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ForbiddenError, NotFoundError, UnauthorizedError } from "../errors/AppError.js";
import { PUBLIC_PARENT_FORM_TYPES } from "./auth.js";
import { resolveCounsellorScope } from "../utils/counsellorScope.js";

// Per-record ownership: a STUDENT may only act on their own records; staff (counsellor /
// admin / super admin) bypass the check. These run AFTER `requireStudentOrStaff` (or, for
// forms, `authenticateStudentForm`), so `req.user` is present and is a student or staff.
//
// The access token's `sub` is the User.id; a Student row links to it via `Student.userId`.
// Each guard resolves the *owning* student's userId from the request and compares.

// VIEW_ONLY_ADMIN included so it can READ any student's records (its writes are blocked
// globally by blockViewOnlyWrites regardless).
const STAFF_ROLES = new Set(["COUNSELLOR", "ADMIN", "SUPER_ADMIN", "VIEW_ONLY_ADMIN"]);

// A resolver returns the userId of the student who owns the targeted record, or null if
// no such record exists (→ 404, which also avoids leaking existence to other students).
type OwnerResolver = (req: Request) => Promise<string | null>;

function selfOrStaff(resolve: OwnerResolver) {
  return asyncHandler(async (req, _res, next) => {
    const user = req.user;
    if (!user) throw new UnauthorizedError();
    if (STAFF_ROLES.has(user.role)) {
      next();
      return;
    }
    // Role is STUDENT (the preceding role guard guarantees student-or-staff).
    const ownerUserId = await resolve(req);
    if (ownerUserId == null) {
      throw new NotFoundError("Resource not found");
    }
    if (ownerUserId !== user.sub) {
      throw new ForbiddenError("You can only access your own records");
    }
    next();
  });
}

async function studentUserId(studentId: string): Promise<string | null> {
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    select: { userId: true },
  });
  return student?.userId ?? null;
}

// `:studentId` route param (forms status, session booking).
export const ownStudentParam = selfOrStaff((req) => studentUserId(String(req.params.studentId)));

// `:id` route param that IS a Student.id (students module self-service, e.g. confirm-profile).
export const ownStudentIdParam = selfOrStaff((req) => studentUserId(String(req.params.id)));

// `studentId` in the request body (assessment attempt creation).
export const ownStudentBody = selfOrStaff((req) => studentUserId(String((req.body as { studentId?: string }).studentId ?? "")));

// `:attemptId` route param → the attempt's student (assessment answer/submit/result).
export const ownAttemptParam = selfOrStaff(async (req) => {
  const attempt = await prisma.assessmentAttempt.findUnique({
    where: { id: String(req.params.attemptId) },
    select: { student: { select: { userId: true } } },
  });
  return attempt?.student.userId ?? null;
});

// `:id` route param → the session's student (session join / reschedule / cancel).
export const ownSessionParam = selfOrStaff(async (req) => {
  const session = await prisma.session.findUnique({
    where: { id: String(req.params.id) },
    select: { student: { select: { userId: true } } },
  });
  return session?.student.userId ?? null;
});

// Forms routes are generic over `:formType`. Parent forms are public (no owner to check);
// student forms carry a `:studentId` and must be owned by the caller (or staff).
export const ownStudentForm = asyncHandler(async (req, _res, next) => {
  if (PUBLIC_PARENT_FORM_TYPES.has(String(req.params.formType))) {
    next();
    return;
  }
  const user = req.user;
  if (!user) throw new UnauthorizedError();
  if (STAFF_ROLES.has(user.role)) {
    next();
    return;
  }
  const ownerUserId = await studentUserId(String(req.params.studentId));
  if (ownerUserId == null) {
    throw new NotFoundError("Resource not found");
  }
  if (ownerUserId !== user.sub) {
    throw new ForbiddenError("You can only access your own records");
  }
  next();
});

// `counsellorId` in the request body (slot add, manual session booking). A COUNSELLOR may
// only act for their own Counsellor record (linked via Counsellor.userId); admins pass.
// Must run after a role guard that admits counsellors + admins only (e.g. requireStaff —
// VIEW_ONLY_ADMIN writes are already rejected globally by blockViewOnlyWrites).
export const ownCounsellorBody = asyncHandler(async (req, _res, next) => {
  const user = req.user;
  if (!user) throw new UnauthorizedError();
  if (user.role !== "COUNSELLOR") {
    next();
    return;
  }
  const counsellor = await prisma.counsellor.findUnique({ where: { userId: user.sub }, select: { id: true } });
  const bodyCounsellorId = String((req.body as { counsellorId?: string }).counsellorId ?? "");
  if (!counsellor || counsellor.id !== bodyCounsellorId) {
    throw new ForbiddenError("Counsellors can only manage their own sessions and availability");
  }
  next();
});

// `:studentId` route param, COUNSELLOR scoping: a counsellor may only read/act on a
// student they have a session with — the same set GET /students returns to them (see
// resolveCounsellorScope). 404 rather than 403, matching GET /students/:id, so a counsellor
// can't probe which students exist. Every other caller passes through untouched: admins,
// students (their own ownership is checked separately), and the headless report-PDF render,
// which reaches these routes with a report-pdf token and no `req.user` (that token is
// already bound to one student — see reportPdfAuth.ts). Runs after authentication.
export const counsellorOwnsStudentParam = asyncHandler(async (req, _res, next) => {
  if (req.user?.role !== "COUNSELLOR") {
    next();
    return;
  }
  const counsellorId = await resolveCounsellorScope(req.user);
  const session = counsellorId
    ? await prisma.session.findFirst({
        where: { studentId: String(req.params.studentId), counsellorId },
        select: { id: true },
      })
    : null;
  if (!session) {
    throw new NotFoundError("Student not found");
  }
  next();
});
