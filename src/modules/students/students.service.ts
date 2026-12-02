import crypto from "node:crypto";
import argon2 from "argon2";
import type { WorkflowStatus } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { env } from "../../config/env.js";
import { BadRequestError, ConflictError, NotFoundError } from "../../common/errors/AppError.js";
import { handlePrismaError } from "../../common/utils/prismaErrors.js";
import type { AccessTokenPayload } from "../../common/middlewares/auth.js";
import { advanceWorkflowStatus } from "../../common/workflow/workflowStatus.js";
import { sendTemplateEmail } from "../email/email.service.js";
import { buildFormLink } from "../../common/utils/links.js";
import { resolveCounsellorScope } from "../../common/utils/counsellorScope.js";
import {
  computeStageInfo,
  reportStageLabel,
  stageRelationsInclude,
  type StudentForStage,
} from "./studentStage.js";
import type {
  CheckDuplicateStudentsBody,
  CreateStudentInput,
  ListStudentsQuery,
  UpdateMyStudentInput,
  UpdateStudentInput,
} from "./students.schema.js";
import { fullName } from "../../common/utils/fullName.js";
import { resolveStreamWrite } from "../../common/utils/studentStream.js";
import { cohortForClassName } from "../../common/utils/studentCohort.js";
import { isSeniorClass, streamLabel, subStreamLabel } from "../../common/constants/streams.js";

const studentInclude = {
  user: {
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      isActive: true,
      passwordChangedAt: true,
    },
  },
  project: { select: { id: true, name: true } },
} as const;

function generateTempPassword(): string {
  return crypto.randomBytes(12).toString("base64url");
}

// A counsellor only ever sees students they've had a session booked with — not every
// student in a project they're assigned to. See resolveCounsellorScope (common/utils).

// Fire-and-forget: email failures never fail student creation (same pattern as
// sessions.service.ts's sendEmailBestEffort — no persisted notification log).
function sendEmailBestEffort(to: string, templateKey: Parameters<typeof sendTemplateEmail>[1], data: unknown): void {
  sendTemplateEmail(to, templateKey, data).catch((err) => {
    console.error(`[students] failed to send ${templateKey} to ${to}:`, err);
  });
}

// Attaches the derived stage + ageing/flag (computeStageInfo) to a student loaded with
// `stageRelationsInclude`, and strips the raw child rows the resolver read — the response
// carries the display relations (user/project/division) plus `stageInfo`, nothing heavier.
// `stageInfo.stage` stays the full, precise derived-stage key (used for `?stage=`
// filtering); `stageInfo.stageLabel` is overridden to the folded display label
// (`reportStageLabel`) so it matches the frontend's 12-row stage report exactly — see
// `REPORT_LABEL_FOLD` in studentStage.ts for which 5 stages fold onto a neighbor's label.
function attachStageInfo<T extends StudentForStage>(student: T, now: Date) {
  const { formSubmissions, assessmentAttempts, sessions, ...rest } = student;
  void formSubmissions;
  void assessmentAttempts;
  void sessions;
  const stageInfo = computeStageInfo(student, now);
  return { ...rest, stageInfo: { ...stageInfo, stageLabel: reportStageLabel(stageInfo.stage) } };
}

async function assertProjectExists(projectId: string) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    throw new BadRequestError("projectId does not exist");
  }
}

export async function createStudent(input: CreateStudentInput) {
  await assertProjectExists(input.projectId);
  const streamData = resolveStreamWrite(input.className, input);

  // Bulk imports may carry the temp password in the sheet; otherwise generate one.
  // Either way mustChangePassword defaults to true, so it's changed at first login.
  const tempPassword = input.password ?? generateTempPassword();
  const passwordHash = await argon2.hash(tempPassword);

  try {
    const student = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: input.email,
          passwordHash,
          role: "STUDENT",
          firstName: input.firstName,
          lastName: input.lastName,
        },
      });

      return tx.student.create({
        data: {
          userId: user.id,
          studentCode: input.studentCode,
          projectId: input.projectId,
          className: input.className,
          divisionName: input.divisionName,
          ...streamData,
          firstLanguage: isSeniorClass(input.className) ? input.firstLanguage : undefined,
          mobile: input.mobile,
          whatsappNumber: input.whatsappNumber,
          alternateMobile: input.alternateMobile,
          alternateEmail: input.alternateEmail,
          parentMobile: input.parentMobile,
          parentEmail: input.parentEmail,
          fatherWhatsapp: input.fatherWhatsapp,
          // fatherName column is NOT NULL so default to ""; the others are nullable.
          fatherName: input.fatherName ?? "",
          fatherOccupation: input.fatherOccupation,
          fatherEmployer: input.fatherEmployer,
          motherName: input.motherName,
          motherOccupation: input.motherOccupation,
          motherEmployer: input.motherEmployer,
        },
        include: studentInclude,
      });
    });

    // Chained (not both fired independently) so the welcome mail is actually dispatched
    // before the credentials mail — WELCOME_STUDENT's copy promises "details in the next
    // mail", so send order matters here, unlike other best-effort sends in this file.
    sendTemplateEmail(student.user.email, "WELCOME_STUDENT", {
      studentName: fullName(student.user),
      className: student.className,
    })
      .catch((err) => console.error(`[students] failed to send WELCOME_STUDENT to ${student.user.email}:`, err))
      .finally(() => {
        sendEmailBestEffort(student.user.email, "LOGIN_CREDENTIALS_STUDENT", {
          studentName: fullName(student.user),
          loginId: student.user.email,
          defaultPassword: tempPassword,
          loginLink: env.APP_WEB_URL,
        });
      });

    if (student.parentEmail) {
      sendEmailBestEffort(student.parentEmail, "WELCOME_PARENT", {
        parentName: student.fatherName || student.motherName || "Parent",
        studentName: fullName(student.user),
        className: student.className,
      });
    }

    return { student, tempPassword };
  } catch (err) {
    handlePrismaError(err);
  }
}

export async function listStudents(query: ListStudentsQuery, requestingUser?: AccessTokenPayload) {
  const counsellorScope = await resolveCounsellorScope(requestingUser);

  const students = await prisma.student.findMany({
    where: {
      projectId: query.projectId,
      className: query.className,
      divisionName: query.divisionName,
      workflowStatus: query.workflowStatus,
      isDiscontinued: query.discontinued,
      sessions: counsellorScope !== undefined ? { some: { counsellorId: counsellorScope ?? "" } } : undefined,
    },
    include: { ...studentInclude, ...stageRelationsInclude },
    orderBy: { createdAt: "desc" },
  });

  const now = new Date();
  const enriched = students.map((s) => attachStageInfo(s, now));

  // The derived-stage dropdown (`stage`) and the 🚩 toggle (`flagged`) filter on computed
  // values, so they run here rather than in the SQL WHERE. `workflowStatus` (raw enum)
  // stays in the query above for callers that still filter by it.
  return enriched.filter((s) => {
    if (query.stage && s.stageInfo.stage !== query.stage) return false;
    if (query.flagged !== undefined && s.stageInfo.flagged !== query.flagged) return false;
    return true;
  });
}

// Bulk-upload pre-check: email/studentCode/mobile are each globally unique (see
// prisma/schema.prisma), so a match anywhere in the system — not just the project being
// created — means the row can't be inserted as-is. Runs three `IN (...)` queries (not one
// per row) so a large uploaded sheet stays cheap, then maps matches back onto each input
// row by index since a row's email/studentCode/mobile can belong to different existing
// students.
export async function checkDuplicateStudents(input: CheckDuplicateStudentsBody) {
  const { students: rows } = input;

  const emails = [...new Set(rows.map((r) => r.email).filter((v): v is string => !!v))];
  const studentCodes = [...new Set(rows.map((r) => r.studentCode).filter((v): v is string => !!v))];
  const mobiles = [...new Set(rows.map((r) => r.mobile).filter((v): v is string => !!v))];

  const existing = await prisma.student.findMany({
    where: {
      OR: [
        emails.length ? { user: { email: { in: emails } } } : undefined,
        studentCodes.length ? { studentCode: { in: studentCodes } } : undefined,
        mobiles.length ? { mobile: { in: mobiles } } : undefined,
      ].filter((clause): clause is NonNullable<typeof clause> => !!clause),
    },
    select: {
      id: true,
      studentCode: true,
      mobile: true,
      user: { select: { email: true } },
      project: { select: { id: true, name: true } },
    },
  });

  const byEmail = new Map(existing.map((s) => [s.user.email, s]));
  const byStudentCode = new Map(existing.map((s) => [s.studentCode, s]));
  const byMobile = new Map(existing.map((s) => [s.mobile, s]));

  return rows.map((row, index) => {
    const matches: {
      field: "email" | "studentCode" | "mobile";
      value: string;
      studentId: string;
      projectId: string;
      projectName: string;
    }[] = [];

    const push = (field: "email" | "studentCode" | "mobile", value: string | undefined, match: (typeof existing)[number] | undefined) => {
      if (value && match) {
        matches.push({
          field,
          value,
          studentId: match.id,
          projectId: match.project.id,
          projectName: match.project.name,
        });
      }
    };

    push("email", row.email, row.email ? byEmail.get(row.email) : undefined);
    push("studentCode", row.studentCode, row.studentCode ? byStudentCode.get(row.studentCode) : undefined);
    push("mobile", row.mobile, row.mobile ? byMobile.get(row.mobile) : undefined);

    return { index, isDuplicate: matches.length > 0, matches };
  });
}

export async function getStudentById(id: string, requestingUser?: AccessTokenPayload) {
  const student = await prisma.student.findUnique({
    where: { id },
    include: { ...studentInclude, ...stageRelationsInclude },
  });
  if (!student) {
    throw new NotFoundError("Student not found");
  }

  const counsellorScope = await resolveCounsellorScope(requestingUser);
  if (counsellorScope !== undefined) {
    const hasSession = await prisma.session.findFirst({
      where: { studentId: id, counsellorId: counsellorScope ?? "" },
      select: { id: true },
    });
    // 404 rather than 403 — a counsellor shouldn't learn a student exists in a project
    // they're not booked with.
    if (!hasSession) {
      throw new NotFoundError("Student not found");
    }
  }

  return attachStageInfo(student, new Date());
}

// Student self-service: resolve the logged-in user's own Student record from their
// User.id (the access token's `sub`). This is the entry point every student-facing page
// needs — it hands the frontend the Student.id, project, division, cohort and workflow
// stage that all the downstream `:studentId`-keyed routes (forms, assessment, sessions)
// require. 404s for a non-student user (staff have no Student row).
export async function getStudentByUserId(userId: string) {
  const student = await prisma.student.findUnique({
    where: { userId },
    include: { ...studentInclude, ...stageRelationsInclude },
  });
  if (!student) {
    throw new NotFoundError("No student profile is linked to this account");
  }
  const withStage = attachStageInfo(student, new Date());
  // Cohort follows the student's class (11/12 → CLASS_11_12, else CLASS_9_10); surface it
  // so the frontend can request the right pre-counselling form. The assessment bank is
  // resolved server-side (see resolveStudentAssessmentCohort), so the frontend may omit `cohort`.
  const cohort = await prisma.cohort.findUnique({
    where: { code: cohortForClassName(student.className) },
    select: { code: true, name: true },
  });
  return {
    ...withStage,
    streamLabel: streamLabel(student.stream),
    subStreamLabel: subStreamLabel(student.subStream),
    cohort,
  };
}

export async function updateStudent(id: string, input: UpdateStudentInput) {
  const existing = await getStudentById(id); // 404 if missing

  const { firstName, lastName, stream, subStream, ...otherFields } = input;
  // A class change out of 11/12 clears the pair; a stream write is checked against the
  // class the student will have after this update.
  const studentFields = {
    ...otherFields,
    ...resolveStreamWrite(input.className ?? existing.className, { stream, subStream }, existing),
  };

  try {
    return await prisma.$transaction(async (tx) => {
      if (firstName !== undefined || lastName !== undefined) {
        await tx.user.update({
          where: { id: existing.user.id },
          data: { firstName, lastName },
        });
      }
      return tx.student.update({
        where: { id },
        data: studentFields,
        include: studentInclude,
      });
    });
  } catch (err) {
    handlePrismaError(err);
  }
}

// Student self-service edit: the logged-in student updates their own parent/guardian
// details and WhatsApp number. Resolves the Student row from the token's User.id and only
// touches the whitelisted fields in `updateMyStudentSchema` — identity/enrolment fields
// stay admin-only. Contact details are allowed at any workflow stage (they can change
// over time).
// The name (`User.firstName`/`lastName`) is applied only while the student is still DRAFT,
// i.e. before `confirmProfile`; from PROFILE_COMPLETED on it is ignored (not a 409), so a
// PATCH that re-sends the name after confirmation still saves the other fields. A name
// field equal to the current value is also skipped, so a no-op writes nothing. The stage
// is read inside the transaction so the check and the User write see the same row.
export async function updateMyStudent(userId: string, input: UpdateMyStudentInput) {
  const { firstName, lastName, stream, subStream, ...studentFields } = input;
  try {
    await prisma.$transaction(async (tx) => {
      const student = await tx.student.findUnique({
        where: { userId },
        select: { id: true, workflowStatus: true, className: true, stream: true, subStream: true, user: { select: { firstName: true, lastName: true } } },
      });
      if (!student) {
        throw new NotFoundError("No student profile is linked to this account");
      }

      if (student.workflowStatus === "DRAFT") {
        const nameChanges: { firstName?: string; lastName?: string } = {};
        if (firstName !== undefined && firstName !== student.user.firstName) nameChanges.firstName = firstName;
        if (lastName !== undefined && lastName !== student.user.lastName) nameChanges.lastName = lastName;
        if (Object.keys(nameChanges).length > 0) {
          await tx.user.update({ where: { id: userId }, data: nameChanges });
        }
      }

      // Stream/sub-stream: same DRAFT-only rule as the name — ignored (not rejected) after.
      const streamData =
        student.workflowStatus === "DRAFT"
          ? resolveStreamWrite(student.className, { stream, subStream }, student)
          : {};

      const data = { ...studentFields, ...streamData };
      if (Object.keys(data).length > 0) {
        await tx.student.update({ where: { id: student.id }, data });
      }
    });
  } catch (err) {
    handlePrismaError(err);
  }
  // Return the same enriched shape (stage + cohort) the student page already consumes.
  return getStudentByUserId(userId);
}

export async function deleteStudent(id: string) {
  const existing = await getStudentById(id);

  await prisma.$transaction(async (tx) => {
    // Release any CounsellorSlot this student's sessions currently hold before the
    // cascade delete (User -> Student -> Session) removes those Session rows.
    // CounsellorSlot.sessionId is ON DELETE SET NULL at the DB level, not a release —
    // without this, the slot is left stranded at status "BOOKED" with a null
    // sessionId, permanently unbookable by anyone else.
    await tx.counsellorSlot.updateMany({
      where: { session: { studentId: id } },
      data: { status: "OPEN", sessionId: null },
    });
    // Cascades to the Student row via the userId FK's onDelete: Cascade.
    await tx.user.delete({ where: { id: existing.user.id } });
  });
}

// Student-facing action: confirms the profile data (father/mother details, parent
// contact) captured on the Student record is correct. Only legal from DRAFT — the
// underlying advanceWorkflowStatus() is idempotent/silent, but this action should
// tell a caller clearly when there's nothing to confirm.
export async function confirmProfile(id: string) {
  const existing = await getStudentById(id);
  if (existing.workflowStatus !== "DRAFT") {
    throw new ConflictError("Profile has already been confirmed");
  }
  if (isSeniorClass(existing.className) && (!existing.stream || !existing.subStream)) {
    throw new BadRequestError("Select your stream and sub-stream before confirming your profile");
  }
  await advanceWorkflowStatus(prisma, id, "PROFILE_COMPLETED");
  const student = await getStudentById(id);

  // The parent's pre-counselling form only becomes relevant once the student has
  // confirmed their own profile is correct — sending it any earlier (e.g. at student
  // creation) would hand the parent a link before there's a real profile behind it.
  if (student.parentEmail) {
    sendEmailBestEffort(student.parentEmail, "PRE_COUNSELLING_PARENT", {
      parentName: student.fatherName || student.motherName || "Parent",
      formLink: buildFormLink("PRE_COUNSELLING_PARENT", student.id),
    });
  }

  return student;
}

// Admin/ops override for the workflow stages that aren't wired to an automatic
// trigger yet (Sessions, Counsellor Chart/Feedback, Reports don't exist as modules).
// Unlike advanceWorkflowStatus, this is not forward-only — it's a trusted correction
// path.
export async function setWorkflowStatus(id: string, workflowStatus: WorkflowStatus) {
  await getStudentById(id);
  return prisma.student.update({
    where: { id },
    data: { workflowStatus },
    include: studentInclude,
  });
}

// Marks a student as having dropped out of the project mid-way (transferred schools,
// opted out, ...). Deliberately independent of `workflowStatus` — see the schema comment
// on `isDiscontinued`. Data/history is preserved; this only flips the flag, so it's
// idempotent-unfriendly by design (409 on a repeat call, like confirmProfile) rather than
// silently overwriting an existing reason/timestamp.
export async function discontinueStudent(id: string, reason: string | undefined) {
  const existing = await getStudentById(id);
  if (existing.isDiscontinued) {
    throw new ConflictError("Student is already discontinued");
  }
  await prisma.student.update({
    where: { id },
    data: { isDiscontinued: true, discontinuedAt: new Date(), discontinuedReason: reason ?? null },
  });
  return getStudentById(id);
}

// Admin marked a 🚩 follow-up as done — records when, which suppresses the flag for the
// ageing window (see computeStageInfo). Repeatable: each follow-up restarts the window.
export async function markFollowUpCompleted(id: string) {
  await getStudentById(id);
  await prisma.student.update({ where: { id }, data: { lastFollowUpAt: new Date() } });
  return getStudentById(id);
}

// Reverses discontinueStudent — clears the flag/timestamp/reason so the student's
// existing `workflowStatus` (untouched throughout) resumes driving their stage.
export async function reinstateStudent(id: string) {
  const existing = await getStudentById(id);
  if (!existing.isDiscontinued) {
    throw new ConflictError("Student is not discontinued");
  }
  await prisma.student.update({
    where: { id },
    data: { isDiscontinued: false, discontinuedAt: null, discontinuedReason: null },
  });
  return getStudentById(id);
}
