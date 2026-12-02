import type { CancellationReason, Prisma, SessionNumber, SessionStatus, WorkflowStatus } from "@prisma/client";
import { env } from "../../config/env.js";
import { prisma } from "../../config/prisma.js";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../common/errors/AppError.js";
import { handlePrismaError } from "../../common/utils/prismaErrors.js";
import { advanceWorkflowStatus, assertWorkflowStageAtLeast, WORKFLOW_STATUS_ORDER } from "../../common/workflow/workflowStatus.js";
import { formatDisplayDate } from "../../common/utils/dateFormat.js";
import { sendTemplateEmail } from "../email/email.service.js";
import { buildFormLink } from "../../common/utils/links.js";
import type {
  AddSlotsBody,
  BookSessionsBody,
  CancelSessionBody,
  CounsellorMyStudentsQuery,
  CreateSessionBody,
  ImportSlotsBody,
  ListSessionsQuery,
  ListSlotsQuery,
  RescheduleSessionBody,
  SendDayReminderBody,
} from "./sessions.schema.js";
import { fullName } from "../../common/utils/fullName.js";

const MIN_SESSION_GAP_DAYS = 2;
const JOIN_WINDOW_MINUTES_BEFORE = 10;
const RESCHEDULE_CUTOFF_HOURS = 24;
// Strict gap between the student's assessment submission and a fresh Session 1 booking —
// not a calendar-day rule like MIN_SESSION_GAP_DAYS, but a real 48-hour instant-to-instant
// gap, since a slot "tomorrow morning" could still be under 48 hours from a late-night submit.
const MIN_SESSION1_GAP_HOURS = 48;

const sessionInclude = {
  student: {
    select: {
      id: true,
      studentCode: true,
      mobile: true,
      whatsappNumber: true,
      parentEmail: true,
      parentMobile: true,
      user: { select: { id: true, email: true, firstName: true, lastName: true } },
    },
  },
  counsellor: {
    select: {
      id: true,
      counsellorCode: true,
      meetingLink: true,
      // Included directly so callers (e.g. the sessions-page student-view modal) don't
      // need to cross-reference GET /counsellors?projectId, which only lists counsellors
      // formally assigned to a project — a counsellor with a manually-booked session but
      // no formal assignment would otherwise be missing from that directory.
      mobile: true,
      user: { select: { id: true, email: true, firstName: true, lastName: true } },
    },
  },
} as const;

// The frontend shows a single "WhatsApp" contact — fall back to the student's primary
// mobile when no separate WhatsApp number was captured, rather than surfacing null.
function withWhatsappFallback<T extends { student: { whatsappNumber: string | null; mobile: string } }>(session: T): T {
  return { ...session, student: { ...session.student, whatsappNumber: session.student.whatsappNumber ?? session.student.mobile } };
}

function withWhatsappFallbackMany<T extends { student: { whatsappNumber: string | null; mobile: string } }>(sessions: T[]): T[] {
  return sessions.map(withWhatsappFallback);
}

function toDate(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

function diffCalendarDays(dateA: string, dateB: string): number {
  return Math.round((toDate(dateB).getTime() - toDate(dateA).getTime()) / 86_400_000);
}

// `time` ("HH:mm") is IST wall-clock, matching how slots are created/displayed (see
// dateFormat.ts) — IST is UTC+5:30, so the offset (not "Z") gives the correct instant.
// Exported for the scheduler's auto-complete job (runAutoCompleteSessions), which needs
// the same "has this session's end time actually passed" instant this module uses.
export function combineDateTime(date: Date, time: string): Date {
  const iso = date.toISOString().slice(0, 10);
  return new Date(`${iso}T${time}:00.000+05:30`);
}

// "07 Sep 2026 18:00" — matches the DD MMM YYYY convention used everywhere else in
// user-facing output (see src/common/utils/dateFormat.ts). `date` is a plain
// "YYYY-MM-DD" string (see toDate) so it's treated as UTC midnight before formatting.
function formatDateTime(date: string, time: string): string {
  return `${formatDisplayDate(new Date(`${date}T00:00:00.000Z`))} ${time}`;
}

// Fire-and-forget: email failures never fail the scheduling action that triggered them
// (matches the rest of the app — no persisted notification log, see
// docs/session-scheduling-use-cases.md resolved decision G).
function sendEmailBestEffort(to: string, templateKey: Parameters<typeof sendTemplateEmail>[1], data: unknown): void {
  sendTemplateEmail(to, templateKey, data).catch((err) => {
    console.error(`[sessions] failed to send ${templateKey} to ${to}:`, err);
  });
}

// The three SESSION_SCHEDULED_CONFIRMATION_* emails, sent once a session is booked —
// shared by the self-service `bookSessions` and admin `createSessionManually` so the two
// booking paths can't drift apart. Takes the row a `sessionInclude` query returned, so
// no extra lookups. The parent email is skipped when no parentEmail is on file.
function sendSessionScheduledEmails(session: {
  sessionNumber: SessionNumber;
  scheduledDate: Date;
  startTime: string;
  student: { parentEmail: string | null; user: { email: string; firstName: string; lastName: string } };
  counsellor: { user: { email: string; firstName: string; lastName: string } };
}): void {
  const { student, counsellor } = session;
  const studentName = fullName(student.user);
  const counsellorName = fullName(counsellor.user);
  const sessionNumber = session.sessionNumber === "SESSION_1" ? "1" : "2";
  const sessionDateTime = formatDateTime(session.scheduledDate.toISOString().slice(0, 10), session.startTime);

  sendEmailBestEffort(student.user.email, "SESSION_SCHEDULED_CONFIRMATION_STUDENT", {
    studentName,
    sessionNumber,
    sessionDateTime,
  });
  if (student.parentEmail) {
    sendEmailBestEffort(student.parentEmail, "SESSION_SCHEDULED_CONFIRMATION_PARENT", {
      parentName: "Parent",
      studentName,
      sessionNumber,
      sessionDateTime,
    });
  }
  sendEmailBestEffort(counsellor.user.email, "SESSION_SCHEDULED_CONFIRMATION_COUNSELLOR", {
    counsellorName,
    studentName,
    sessionNumber,
    sessionDateTime,
  });
}

// The instant the 48-hour Session 1 gap counts from, or null if there's nothing to count
// from. A student who reached ASSESSMENT_COMPLETED without a submitted attempt row
// (legacy data predating this gap, or set manually) has no real completion instant —
// `Student.updatedAt` is NOT a safe stand-in here (unlike studentStage.ts's stage-clock
// resolver, which only uses it for display): Prisma's @updatedAt bumps it on every write
// to the row, so any unrelated later edit would silently push a real, long-past
// completion forward and re-lock an already-eligible existing student for another 48h.
// Callers treat null as "gap already satisfied" instead.
async function getAssessmentCompletedAt(studentId: string): Promise<Date | null> {
  const latestAttempt = await prisma.assessmentAttempt.findFirst({
    where: { studentId, status: "SUBMITTED" },
    orderBy: { submittedAt: "desc" },
    select: { submittedAt: true },
  });
  return latestAttempt?.submittedAt ?? null;
}

async function getStudentOrThrow(studentId: string) {
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    include: { user: { select: { firstName: true, lastName: true, email: true } } },
  });
  if (!student) throw new NotFoundError("Student not found");
  return student;
}

async function assertProjectHasNoSlotsYet(projectId: string): Promise<void> {
  const existing = await prisma.counsellorSlot.findFirst({ where: { projectId } });
  if (existing) {
    throw new ConflictError(
      "This project's counsellor slot sheet has already been imported — it's a one-time, single upload per project"
    );
  }
}

// --- Slot import & listing ---

export async function importSlots(input: ImportSlotsBody) {
  const project = await prisma.project.findUnique({ where: { id: input.projectId } });
  if (!project) throw new BadRequestError("projectId does not exist");

  await assertProjectHasNoSlotsYet(input.projectId);

  const counsellorIds = [...new Set(input.slots.map((s) => s.counsellorId))];
  const assigned = await prisma.projectCounsellor.findMany({
    where: { projectId: input.projectId, counsellorId: { in: counsellorIds } },
    select: { counsellorId: true },
  });
  const assignedIds = new Set(assigned.map((a) => a.counsellorId));
  const unassigned = counsellorIds.filter((id) => !assignedIds.has(id));
  if (unassigned.length > 0) {
    throw new BadRequestError("Some counsellors are not assigned to this project", { unassignedCounsellorIds: unassigned });
  }

  try {
    const result = await prisma.counsellorSlot.createMany({
      data: input.slots.map((slot) => ({
        counsellorId: slot.counsellorId,
        projectId: input.projectId,
        slotDate: toDate(slot.date),
        startTime: slot.startTime,
        endTime: slot.endTime,
      })),
    });
    return { imported: result.count };
  } catch (err) {
    handlePrismaError(err);
  }
}

function formatSlotDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

// Adds availability for a single counsellor on a project *after* the one-time import.
// The import stays one-shot (it guards against re-uploading the same sheet); this is the
// deliberate escape hatch for a counsellor assigned to the project later.
export async function addSlots(input: AddSlotsBody) {
  const project = await prisma.project.findUnique({ where: { id: input.projectId } });
  if (!project) throw new BadRequestError("projectId does not exist");

  const assignment = await prisma.projectCounsellor.findFirst({
    where: { projectId: input.projectId, counsellorId: input.counsellorId },
    select: { id: true },
  });
  if (!assignment) {
    throw new BadRequestError("Counsellor is not assigned to this project — assign them first via POST /counsellors/:id/projects");
  }

  // Skip rows that collide with an existing slot instead of failing the whole batch. The
  // constraint is [counsellorId, slotDate, startTime] — global to the counsellor, not
  // per-project, so a clash on another project counts too. Also de-dupe collisions within
  // the payload itself (same date/time listed twice) so createMany doesn't 409 on that.
  const existing = await prisma.counsellorSlot.findMany({
    where: {
      counsellorId: input.counsellorId,
      OR: input.slots.map((slot) => ({ slotDate: toDate(slot.date), startTime: slot.startTime })),
    },
    select: { slotDate: true, startTime: true },
  });
  const existingKeys = new Set(existing.map((slot) => `${formatSlotDate(slot.slotDate)}|${slot.startTime}`));

  const skipped: { date: string; startTime: string }[] = [];
  const seenKeys = new Set<string>();
  const toInsert = input.slots.filter((slot) => {
    const key = `${slot.date}|${slot.startTime}`;
    if (existingKeys.has(key) || seenKeys.has(key)) {
      skipped.push({ date: slot.date, startTime: slot.startTime });
      return false;
    }
    seenKeys.add(key);
    return true;
  });

  if (toInsert.length === 0) {
    return { added: 0, skipped };
  }

  try {
    const result = await prisma.counsellorSlot.createMany({
      data: toInsert.map((slot) => ({
        counsellorId: input.counsellorId,
        projectId: input.projectId,
        slotDate: toDate(slot.date),
        startTime: slot.startTime,
        endTime: slot.endTime,
      })),
    });
    return { added: result.count, skipped };
  } catch (err) {
    handlePrismaError(err);
  }
}

// Removes an unbooked slot from the inventory (uploaded in error, or availability no
// longer offered). A BOOKED slot is protected — cancelling its session releases it back
// to OPEN first, which keeps the student's session record the single source of truth.
export async function deleteSlot(id: string) {
  const slot = await prisma.counsellorSlot.findUnique({ where: { id } });
  if (!slot) throw new NotFoundError("Slot not found");
  if (slot.status === "BOOKED" || slot.sessionId) {
    throw new ConflictError("This slot is booked — cancel its session first, which releases the slot back to OPEN");
  }
  await prisma.counsellorSlot.delete({ where: { id } });
}

export async function listSlots(query: ListSlotsQuery) {
  return prisma.counsellorSlot.findMany({
    where: { projectId: query.projectId, counsellorId: query.counsellorId, status: query.status },
    orderBy: [{ slotDate: "asc" }, { startTime: "asc" }],
    include: { counsellor: { select: { id: true, counsellorCode: true, mobile: true, user: { select: { firstName: true, lastName: true } } } } },
  });
}

// --- Booking-option preview (blind for Session 1, counsellor-locked for Session 2) ---

export async function getSession1BookingOptions(studentId: string, rescheduleSessionId?: string) {
  const student = await getStudentOrThrow(studentId);

  if (rescheduleSessionId) {
    const session = await prisma.session.findUnique({ where: { id: rescheduleSessionId } });
    if (!session || session.studentId !== studentId || session.sessionNumber !== "SESSION_1") {
      throw new NotFoundError("No Session 1 found for this student with that id");
    }

    const slots = await prisma.counsellorSlot.findMany({
      where: { projectId: student.projectId, counsellorId: session.counsellorId, status: "OPEN" },
      orderBy: [{ slotDate: "asc" }, { startTime: "asc" }],
      select: { slotDate: true, startTime: true, endTime: true },
    });

    // Keep the ≥2-day gap against the other (non-cancelled) session, same rule
    // rescheduleSession/assertSessionGap enforces on submit — otherwise the preview
    // could still offer a slot that gets rejected.
    const other = await prisma.session.findFirst({
      where: { studentId, sessionNumber: "SESSION_2", status: { not: "CANCELLED" } },
    });
    if (!other) return slots;
    const otherDateStr = other.scheduledDate.toISOString().slice(0, 10);
    return slots.filter(
      (s) => Math.abs(diffCalendarDays(otherDateStr, s.slotDate.toISOString().slice(0, 10))) >= MIN_SESSION_GAP_DAYS
    );
  }

  const slots = await prisma.counsellorSlot.findMany({
    where: { projectId: student.projectId, status: "OPEN" },
    distinct: ["slotDate", "startTime", "endTime"],
    orderBy: [{ slotDate: "asc" }, { startTime: "asc" }],
    select: { slotDate: true, startTime: true, endTime: true },
  });
  // A fresh Session 1 booking must sit at least MIN_SESSION1_GAP_HOURS after the
  // student's own assessment submission — a real instant-to-instant gap, not just
  // "tomorrow or later" (a slot the morning after a late-night submit is still <48h away).
  // No real submission instant on record (see getAssessmentCompletedAt) → don't gate at all.
  const assessmentCompletedAt = await getAssessmentCompletedAt(studentId);
  if (assessmentCompletedAt === null) return slots;
  const cutoff = assessmentCompletedAt.getTime() + MIN_SESSION1_GAP_HOURS * 3_600_000;
  return slots.filter((s) => combineDateTime(s.slotDate, s.startTime).getTime() >= cutoff);
}

async function resolveCounsellorForSlot(
  db: Prisma.TransactionClient | typeof prisma,
  projectId: string,
  date: string,
  startTime: string
) {
  const slot = await db.counsellorSlot.findFirst({
    where: { projectId, slotDate: toDate(date), startTime, status: "OPEN" },
    // Tie-break: first available, in upload/creation order (resolved decision A). Same-
    // millisecond createdAt ties (e.g. a single createMany import) fall back to id, which
    // is monotonic-ish for cuids generated in sequence within the same process.
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  if (!slot) {
    throw new ConflictError("That date/time is no longer available — please pick another slot");
  }
  return slot;
}

export async function getSession2BookingOptions(
  studentId: string,
  session1Date?: string,
  session1StartTime?: string,
  rescheduleSessionId?: string
) {
  const student = await getStudentOrThrow(studentId);

  let counsellorId: string;
  let excludeSlotId: string | undefined;
  let gapAnchorDate: string;

  if (rescheduleSessionId) {
    // Session 1 is already booked in this path, so its slot is BOOKED, not OPEN —
    // resolveCounsellorForSlot (which only looks at OPEN slots) can't find it. Look the
    // session up directly instead, same pattern as getSession1BookingOptions's
    // rescheduleSessionId branch.
    const session2 = await prisma.session.findUnique({ where: { id: rescheduleSessionId } });
    if (!session2 || session2.studentId !== studentId || session2.sessionNumber !== "SESSION_2") {
      throw new NotFoundError("No Session 2 found for this student with that id");
    }
    const session1 = await prisma.session.findFirst({
      where: { studentId, sessionNumber: "SESSION_1", status: { not: "CANCELLED" } },
    });
    if (!session1) {
      throw new BadRequestError("Session 1 must be booked before Session 2 can be rescheduled");
    }
    counsellorId = session2.counsellorId;
    gapAnchorDate = session1.scheduledDate.toISOString().slice(0, 10);
  } else {
    if (!session1Date || !session1StartTime) {
      throw new BadRequestError("session1Date and session1StartTime are required to preview Session 2 options");
    }
    const slot1 = await resolveCounsellorForSlot(prisma, student.projectId, session1Date, session1StartTime);
    counsellorId = slot1.counsellorId;
    excludeSlotId = slot1.id;
    gapAnchorDate = session1Date;
  }

  const slots = await prisma.counsellorSlot.findMany({
    where: {
      projectId: student.projectId,
      counsellorId,
      status: "OPEN",
      id: excludeSlotId ? { not: excludeSlotId } : undefined,
    },
    orderBy: [{ slotDate: "asc" }, { startTime: "asc" }],
    select: { slotDate: true, startTime: true, endTime: true },
  });

  return slots.filter((s) => diffCalendarDays(gapAnchorDate, s.slotDate.toISOString().slice(0, 10)) >= MIN_SESSION_GAP_DAYS);
}

// --- Booking (both sessions, one atomic flow) ---

export async function bookSessions(studentId: string, input: BookSessionsBody) {
  const student = await getStudentOrThrow(studentId);

  const studentStatusIdx = WORKFLOW_STATUS_ORDER.indexOf(student.workflowStatus);
  const assessmentCompletedIdx = WORKFLOW_STATUS_ORDER.indexOf("ASSESSMENT_COMPLETED");
  if (studentStatusIdx < assessmentCompletedIdx) {
    throw new BadRequestError(
      "Session booking unlocks after the student and parent pre-counselling forms and the assessment are all submitted"
    );
  }

  // A plain create() 409s forever once any row exists for a (studentId, sessionNumber)
  // pair (@@unique), even a cancelled one — so an *active* (non-cancelled) session
  // blocks booking, but two cancelled rows (the "restart" / Option B state, see
  // restartStudentSessions above) don't: reactivate them in place instead, same pattern
  // as createSessionManually.
  const existing = await prisma.session.findMany({ where: { studentId } });
  if (existing.some((s) => s.status !== "CANCELLED")) {
    throw new ConflictError("Sessions are already booked for this student");
  }
  const existingSession1 = existing.find((s) => s.sessionNumber === "SESSION_1");
  const existingSession2 = existing.find((s) => s.sessionNumber === "SESSION_2");

  // No real submission instant on record (see getAssessmentCompletedAt) → don't gate at all.
  const assessmentCompletedAt = await getAssessmentCompletedAt(studentId);
  if (assessmentCompletedAt !== null) {
    const session1CutoffMs = assessmentCompletedAt.getTime() + MIN_SESSION1_GAP_HOURS * 3_600_000;
    if (combineDateTime(toDate(input.session1.date), input.session1.startTime).getTime() < session1CutoffMs) {
      throw new BadRequestError(`Session 1 must be booked at least ${MIN_SESSION1_GAP_HOURS} hours after your assessment was submitted`);
    }
  }
  if (diffCalendarDays(input.session1.date, input.session2.date) < MIN_SESSION_GAP_DAYS) {
    throw new BadRequestError(`Session 2 must be at least ${MIN_SESSION_GAP_DAYS} calendar days after Session 1`);
  }

  const { session1, session2, counsellor } = await prisma.$transaction(async (tx) => {
    const slot1 = await resolveCounsellorForSlot(tx, student.projectId, input.session1.date, input.session1.startTime);
    const claim1 = await tx.counsellorSlot.updateMany({ where: { id: slot1.id, status: "OPEN" }, data: { status: "BOOKED" } });
    if (claim1.count !== 1) throw new ConflictError("That Session 1 slot was just booked by someone else — please pick another");

    const slot2 = await tx.counsellorSlot.findFirst({
      where: {
        projectId: student.projectId,
        counsellorId: slot1.counsellorId,
        slotDate: toDate(input.session2.date),
        startTime: input.session2.startTime,
        status: "OPEN",
      },
    });
    if (!slot2) {
      throw new ConflictError("That Session 2 date/time isn't available for the counsellor assigned via your Session 1 pick");
    }
    const claim2 = await tx.counsellorSlot.updateMany({ where: { id: slot2.id, status: "OPEN" }, data: { status: "BOOKED" } });
    if (claim2.count !== 1) throw new ConflictError("That Session 2 slot was just booked by someone else — please pick another");

    // Fresh start (Option B): a reactivated row also clears the reschedule allowance,
    // same as a single-session reschedule reactivation.
    const freshFields = {
      status: "SCHEDULED" as const,
      cancellationReason: null,
      cancellationNotes: null,
      studentJoinedAt: null,
      counsellorJoinedAt: null,
      studentNoShow: false,
      counsellorNoShow: false,
      studentRescheduleUsed: false,
      // A detached Session 1 may already have been completed: don't hand the old
      // counsellor's notes (or their sent day-reminder) to the next one.
      notes: null,
      dayReminderSentAt: null,
    };

    const createdSession1 = existingSession1
      ? await tx.session.update({
          where: { id: existingSession1.id },
          data: { counsellorId: slot1.counsellorId, scheduledDate: slot1.slotDate, startTime: slot1.startTime, endTime: slot1.endTime, ...freshFields },
          include: sessionInclude,
        })
      : await tx.session.create({
          data: {
            studentId,
            counsellorId: slot1.counsellorId,
            sessionNumber: "SESSION_1",
            scheduledDate: slot1.slotDate,
            startTime: slot1.startTime,
            endTime: slot1.endTime,
          },
          include: sessionInclude,
        });
    const createdSession2 = existingSession2
      ? await tx.session.update({
          where: { id: existingSession2.id },
          data: { counsellorId: slot1.counsellorId, scheduledDate: slot2.slotDate, startTime: slot2.startTime, endTime: slot2.endTime, ...freshFields },
          include: sessionInclude,
        })
      : await tx.session.create({
          data: {
            studentId,
            counsellorId: slot1.counsellorId,
            sessionNumber: "SESSION_2",
            scheduledDate: slot2.slotDate,
            startTime: slot2.startTime,
            endTime: slot2.endTime,
          },
          include: sessionInclude,
        });

    await tx.counsellorSlot.update({ where: { id: slot1.id }, data: { sessionId: createdSession1.id } });
    await tx.counsellorSlot.update({ where: { id: slot2.id }, data: { sessionId: createdSession2.id } });

    await advanceWorkflowStatus(tx, studentId, "SESSION_SCHEDULED");

    return {
      session1: withWhatsappFallback(createdSession1),
      session2: withWhatsappFallback(createdSession2),
      counsellor: createdSession1.counsellor,
    };
  });

  sendSessionScheduledEmails(session1);
  sendSessionScheduledEmails(session2);
  // SESSION_DETAILS_PARENT (with join links) is still a manual POST /email/send call,
  // not sent here — the counsellor's meetingLink (session.counsellor.meetingLink) is
  // already resolvable the moment the counsellor is assigned, so there's no "populated
  // later" gate to wait on anymore (resolved decision D, superseded).

  return { session1, session2, counsellor };
}

// --- Admin manual creation (edge cases outside self-service booking) ---

// When an admin books a student at a time the counsellor already has an availability
// slot for, that slot must be claimed (BOOKED + linked) — otherwise it stays OPEN beside
// the new session, showing up as a duplicate "not booked" row on the admin schedule and
// still being offered to students for self-service booking. A time with no slot at all
// stays allowed (an admin booking outside the uploaded inventory).
async function claimMatchingSlot(
  tx: Prisma.TransactionClient,
  sessionId: string,
  counsellorId: string,
  date: string,
  startTime: string
) {
  const slot = await tx.counsellorSlot.findUnique({
    where: { counsellorId_slotDate_startTime: { counsellorId, slotDate: toDate(date), startTime } },
  });

  // A reactivated CANCELLED row should already have released its slot, but never leave
  // this session linked to a slot at a different time.
  const previous = await tx.counsellorSlot.findUnique({ where: { sessionId } });
  if (previous && previous.id !== slot?.id) {
    await tx.counsellorSlot.update({ where: { id: previous.id }, data: { status: "OPEN", sessionId: null } });
  }

  if (!slot || slot.sessionId === sessionId) return;
  const claim = await tx.counsellorSlot.updateMany({
    where: { id: slot.id, status: "OPEN" },
    data: { status: "BOOKED", sessionId },
  });
  if (claim.count !== 1) {
    throw new ConflictError("That slot is already booked for this counsellor — please pick another time");
  }
}

// `@@unique([studentId, sessionNumber])` means a CANCELLED session's row is still
// occupying that slot — a plain create() 409s forever after a cancellation, with no
// way back in, contradicting the documented "Admin cancels, student re-books" flow
// (docs/session-scheduling-use-cases.md, resolved decision H). So this reactivates a
// CANCELLED row in place (fresh counsellor/date/time, cancellation + join/no-show
// fields cleared) instead of inserting a new one; a SCHEDULED/COMPLETED row still
// blocks with a clear 409.
// `asCounsellor`: the caller is the counsellor themself (ownCounsellorBody has already
// matched input.counsellorId to them). They may only book a student from a project they're
// assigned to, into one of their own OPEN slots — admins can book any time, slot or not.
export async function createSessionManually(input: CreateSessionBody, opts: { asCounsellor?: boolean } = {}) {
  const student = await getStudentOrThrow(input.studentId);
  if (opts.asCounsellor) {
    const assignment = await prisma.projectCounsellor.findUnique({
      where: { projectId_counsellorId: { projectId: student.projectId, counsellorId: input.counsellorId } },
      select: { id: true },
    });
    if (!assignment) {
      throw new ForbiddenError("You can only assign students from projects you're assigned to");
    }
    const slot = await prisma.counsellorSlot.findUnique({
      where: {
        counsellorId_slotDate_startTime: {
          counsellorId: input.counsellorId,
          slotDate: toDate(input.date),
          startTime: input.startTime,
        },
      },
      select: { status: true },
    });
    if (!slot) throw new BadRequestError("You don't have an availability slot at that time");
    if (slot.status !== "OPEN") throw new ConflictError("That slot is already booked — please pick another time");
  }
  // No workflow-stage gate: an admin may book a student in at any stage. The student's
  // workflowStatus is deliberately left where it is (advanceWorkflowStatus below no-ops
  // until ASSESSMENT_COMPLETED is reached); the assessment submit hook catches it up to
  // SESSION_SCHEDULED when active sessions already exist.
  const counsellor = await prisma.counsellor.findUnique({ where: { id: input.counsellorId } });
  if (!counsellor) throw new BadRequestError("counsellorId does not exist");

  const existing = await prisma.session.findUnique({
    where: { studentId_sessionNumber: { studentId: input.studentId, sessionNumber: input.sessionNumber } },
  });
  if (existing && existing.status !== "CANCELLED") {
    throw new ConflictError(`Student already has a ${existing.status.toLowerCase()} ${input.sessionNumber}`);
  }

  try {
    const session = await prisma.$transaction(async (tx) => {
      const data = {
        counsellorId: input.counsellorId,
        scheduledDate: toDate(input.date),
        startTime: input.startTime,
        endTime: input.endTime,
        status: "SCHEDULED" as const,
        cancellationReason: null,
        cancellationNotes: null,
        studentJoinedAt: null,
        counsellorJoinedAt: null,
        studentNoShow: false,
        counsellorNoShow: false,
        notes: null,
        dayReminderSentAt: null,
      };

      const created = existing
        ? await tx.session.update({ where: { id: existing.id }, data, include: sessionInclude })
        : await tx.session.create({
            data: { studentId: input.studentId, sessionNumber: input.sessionNumber, ...data },
            include: sessionInclude,
          });

      await claimMatchingSlot(tx, created.id, input.counsellorId, input.date, input.startTime);
      await advanceWorkflowStatus(tx, input.studentId, "SESSION_SCHEDULED");
      return created;
    });
    // Only reached once the transaction has committed — the 400/409 paths above and any
    // DB error throw before this, so a rejected request never emails anyone. Sent for
    // SESSION_2 and for a reactivated CANCELLED row alike: the student needs the new time.
    sendSessionScheduledEmails(session);
    return withWhatsappFallback(session);
  } catch (err) {
    handlePrismaError(err);
  }
}

// --- Reads ---

function reconcileNoShow<T extends {
  id: string;
  status: SessionStatus;
  scheduledDate: Date;
  endTime: string;
  studentJoinedAt: Date | null;
  counsellorJoinedAt: Date | null;
  studentNoShow: boolean;
  counsellorNoShow: boolean;
}>(session: T): T {
  if (session.status !== "SCHEDULED") return session;
  const endsAt = combineDateTime(session.scheduledDate, session.endTime);
  if (new Date() <= endsAt) return session;

  const studentNoShow = session.studentNoShow || session.studentJoinedAt === null;
  const counsellorNoShow = session.counsellorNoShow || session.counsellorJoinedAt === null;
  if (studentNoShow === session.studentNoShow && counsellorNoShow === session.counsellorNoShow) {
    return session;
  }

  // Best-effort, lazy reconciliation (see docs/session-scheduling-use-cases.md, open
  // question E) — don't block the read on it.
  prisma.session.update({ where: { id: session.id }, data: { studentNoShow, counsellorNoShow } }).catch((err) => {
    console.error(`[sessions] failed to reconcile no-show for session ${session.id}:`, err);
  });

  return { ...session, studentNoShow, counsellorNoShow };
}

// Raw fetch, no reconciliation — completeSession uses this (not getSessionById) so
// reconcileSessionOnRead below can call completeSession without recursing into itself.
async function getSessionRow(id: string) {
  const session = await prisma.session.findUnique({ where: { id }, include: sessionInclude });
  if (!session) throw new NotFoundError("Session not found");
  return session;
}

// The normal path completes a session inline as soon as the second party joins (see
// joinSession's use of finalizeCompletion) — this is a backstop, not the primary
// mechanism. It exists for the rare SCHEDULED-but-both-joined row that never got
// completed that way (a row from before this behaviour existed, or a completion attempt
// that raced/errored) — once the session's scheduled end time has also passed, complete
// it for real right here, inline, on read (see the getSessionById/getStudentSessions/
// getCounsellorSessions/listSessions call sites below). Falls back to the ordinary
// no-show reconciliation otherwise.
async function reconcileSessionOnRead(
  session: Awaited<ReturnType<typeof getSessionRow>>
): Promise<Awaited<ReturnType<typeof getSessionRow>>> {
  if (session.status !== "SCHEDULED") return session;
  const endsAt = combineDateTime(session.scheduledDate, session.endTime);
  if (new Date() <= endsAt) return reconcileNoShow(session);
  if (!session.studentJoinedAt || !session.counsellorJoinedAt) return reconcileNoShow(session);

  try {
    return await completeSession(session.id);
  } catch (err) {
    console.error(`[sessions] failed to auto-complete session ${session.id} on read:`, err);
    return reconcileNoShow(session);
  }
}

export async function getSessionById(id: string) {
  const session = await getSessionRow(id);
  return withWhatsappFallback(await reconcileSessionOnRead(session));
}

// Sequential, not Promise.all: when a student's Session 1 and Session 2 both qualify for
// on-read auto-completion at once (e.g. nobody loaded this list between the two sessions
// happening), running their completeSession calls concurrently races two separate
// transactions against the same student row — advanceWorkflowStatus's forward-only
// prerequisite check can read the pre-Session-1-completed workflowStatus inside Session
// 2's transaction and silently no-op the advance, leaving Session 2's `status` COMPLETED
// but workflowStatus stuck at SESSION_1_COMPLETED. Awaiting one at a time removes the
// race — by the time Session 2 reconciles, Session 1's completion (if any) has already
// committed.
async function reconcileSessionsOnRead(
  sessions: Awaited<ReturnType<typeof getSessionRow>>[]
): Promise<Awaited<ReturnType<typeof getSessionRow>>[]> {
  const results: Awaited<ReturnType<typeof getSessionRow>>[] = [];
  for (const session of sessions) {
    results.push(await reconcileSessionOnRead(session));
  }
  return results;
}

export async function getStudentSessions(studentId: string) {
  await getStudentOrThrow(studentId);
  const sessions = await prisma.session.findMany({
    where: { studentId },
    include: sessionInclude,
    orderBy: { sessionNumber: "asc" },
  });
  return withWhatsappFallbackMany(await reconcileSessionsOnRead(sessions));
}

export async function getCounsellorSessions(counsellorId: string, status?: SessionStatus) {
  const counsellor = await prisma.counsellor.findUnique({ where: { id: counsellorId } });
  if (!counsellor) throw new NotFoundError("Counsellor not found");
  const sessions = await prisma.session.findMany({
    where: { counsellorId, status },
    include: sessionInclude,
    orderBy: [{ scheduledDate: "asc" }, { startTime: "asc" }],
  });
  return withWhatsappFallbackMany(await reconcileSessionsOnRead(sessions));
}

// STUDENT_PROFILE isn't submitted through the generic form engine (it's Student
// columns, confirmed via POST /students/{id}/confirm-profile) — see
// docs/db-design.md. These 4 are what "form completion" actually tracks.
const TRACKED_FORM_TYPES = ["PRE_COUNSELLING_STUDENT", "PRE_COUNSELLING_PARENT", "FEEDBACK_STUDENT", "FEEDBACK_PARENT"] as const;

// "My Students" — a counsellor's roster across every project they're assigned to
// (via ProjectCounsellor), not just students they already have a booked Session
// with. Surfaces form/assessment/session status so a counsellor can see who's
// approaching booking-readiness, per docs/session-scheduling-use-cases.md
// Counsellor use case #7.
export async function getCounsellorMyStudents(counsellorId: string, query: CounsellorMyStudentsQuery) {
  const counsellor = await prisma.counsellor.findUnique({ where: { id: counsellorId } });
  if (!counsellor) throw new NotFoundError("Counsellor not found");

  let projectIds: string[];
  if (query.projectId) {
    const assignment = await prisma.projectCounsellor.findUnique({
      where: { projectId_counsellorId: { projectId: query.projectId, counsellorId } },
    });
    if (!assignment) throw new BadRequestError("This counsellor isn't assigned to that project");
    projectIds = [query.projectId];
  } else {
    const assignments = await prisma.projectCounsellor.findMany({ where: { counsellorId }, select: { projectId: true } });
    projectIds = assignments.map((a) => a.projectId);
  }

  const students = await prisma.student.findMany({
    where: { projectId: { in: projectIds }, workflowStatus: query.workflowStatus },
    include: {
      user: { select: { firstName: true, lastName: true, email: true } },
      formSubmissions: {
        where: { submittedAt: { not: null } },
        select: { formTemplate: { select: { formType: true } } },
      },
      assessmentAttempts: { where: { status: "SUBMITTED" }, select: { id: true }, take: 1 },
      sessions: {
        where: { counsellorId },
        select: { sessionNumber: true, status: true, scheduledDate: true, startTime: true },
        orderBy: { sessionNumber: "asc" },
      },
    },
    orderBy: { studentCode: "asc" },
  });

  return students.map((student) => {
    const submittedFormTypes = new Set(student.formSubmissions.map((s) => s.formTemplate.formType));
    const formsSubmitted = TRACKED_FORM_TYPES.filter((t) => submittedFormTypes.has(t)).length;

    return {
      id: student.id,
      studentCode: student.studentCode,
      firstName: student.user.firstName,
      lastName: student.user.lastName,
      email: student.user.email,
      mobile: student.mobile,
      class: student.className,
      stream: student.stream,
      subStream: student.subStream,
      division: student.divisionName,
      fatherName: student.fatherName,
      motherName: student.motherName,
      parentMobile: student.parentMobile,
      parentEmail: student.parentEmail,
      workflowStatus: student.workflowStatus,
      formsSubmitted,
      totalForms: TRACKED_FORM_TYPES.length,
      assessmentSubmitted: student.assessmentAttempts.length > 0,
      sessions: student.sessions,
    };
  });
}

export async function listSessions(query: ListSessionsQuery) {
  const where: Prisma.SessionWhereInput = {
    studentId: query.studentId,
    counsellorId: query.counsellorId,
    status: query.status,
    student: query.projectId ? { projectId: query.projectId } : undefined,
    studentNoShow: query.noShow === "STUDENT" ? true : undefined,
    counsellorNoShow: query.noShow === "COUNSELLOR" ? true : undefined,
  };
  if (query.from || query.to) {
    where.scheduledDate = {
      gte: query.from ? toDate(query.from) : undefined,
      lte: query.to ? toDate(query.to) : undefined,
    };
  }

  const sessions = await prisma.session.findMany({
    where,
    include: sessionInclude,
    orderBy: [{ scheduledDate: "asc" }, { startTime: "asc" }],
  });
  return withWhatsappFallbackMany(await reconcileSessionsOnRead(sessions));
}

// --- Join / complete / notes ---

// Session 2 builds on Session 1, so it can't be joined or completed until the student has
// actually attended Session 1 — otherwise a student could attend, and staff could close
// out, Session 2 and jump the workflow past Session 1 entirely.
//
// "Attended" here means `studentJoinedAt` is set, not `status === "COMPLETED"`, because a
// session can be genuinely underway (one side joined, the other not yet) while still
// `SCHEDULED` — the student portal's own "Completed" badge for Session 1 uses the same
// `studentJoinedAt` check (see StudentPortalPage's isSession1Completed) — this mirrors
// that, so the guard never contradicts what the student is shown.
async function assertSession1Completed(session: { studentId: string; sessionNumber: SessionNumber }) {
  if (session.sessionNumber !== "SESSION_2") return;
  const session1 = await prisma.session.findUnique({
    where: { studentId_sessionNumber: { studentId: session.studentId, sessionNumber: "SESSION_1" } },
    select: { studentJoinedAt: true },
  });
  if (!session1?.studentJoinedAt) {
    throw new ConflictError("Session 1 must be completed before Session 2");
  }
}

// Marks a SCHEDULED session COMPLETED and advances the student's workflowStatus, in one
// transaction — `tx.session.update` takes a row lock, so a concurrent call for the same
// session (e.g. the other party's /join landing at the same instant) blocks here until
// this transaction commits, then sees the already-COMPLETED row and does not double-fire.
async function finalizeCompletion(
  tx: Prisma.TransactionClient,
  session: { id: string; studentId: string; sessionNumber: SessionNumber },
  extraData: Prisma.SessionUpdateInput = {}
) {
  const target: WorkflowStatus = session.sessionNumber === "SESSION_1" ? "SESSION_1_COMPLETED" : "SESSION_2_COMPLETED";
  const updated = await tx.session.update({
    where: { id: session.id },
    data: { ...extraData, status: "COMPLETED" },
    include: sessionInclude,
  });
  await advanceWorkflowStatus(tx, session.studentId, target);
  return { updated, target };
}

// Sessions are now done — kick off the parent's feedback form. The student's own feedback
// prompt is a frontend-side nudge once logged in; the parent has no login, so this email is
// their only way to the form (mirrors buildFormLink's use elsewhere).
function sendFeedbackRequestIfSession2(target: WorkflowStatus, updated: { student: { id: string; parentEmail: string | null; user: { firstName: string; lastName: string } } }) {
  if (target === "SESSION_2_COMPLETED" && updated.student.parentEmail) {
    sendEmailBestEffort(updated.student.parentEmail, "FEEDBACK_REQUEST_PARENT", {
      parentName: "Parent",
      studentName: fullName(updated.student.user),
      feedbackFormLink: buildFormLink("FEEDBACK_PARENT", updated.student.id),
    });
  }
}

export async function joinSession(id: string, role: "STUDENT" | "COUNSELLOR") {
  const session = await getSessionById(id);

  // Rejoin: a session auto-completes the moment both parties have joined (see below), but
  // either of them can still drop off mid-call on a bad connection. Until the scheduled
  // end time, hand a party who already joined the meeting link again — no state changes,
  // and no repeat parent notification.
  if (session.status === "COMPLETED") {
    const alreadyJoined = role === "STUDENT" ? session.studentJoinedAt : session.counsellorJoinedAt;
    const endsAt = combineDateTime(session.scheduledDate, session.endTime);
    if (alreadyJoined && new Date() <= endsAt) {
      return { session, meetingLink: session.counsellor.meetingLink };
    }
  }

  if (session.status !== "SCHEDULED") {
    throw new ConflictError("This session isn't currently scheduled");
  }
  await assertSession1Completed(session);
  // Admins may book sessions before the student has finished the forms/assessment, but the
  // student can't join until the assessment is done.
  if (role === "STUDENT") {
    await assertWorkflowStageAtLeast(
      prisma,
      session.studentId,
      "ASSESSMENT_COMPLETED",
      "Complete the pre-counselling forms and the assessment before joining your session"
    );
  }

  const startsAt = combineDateTime(session.scheduledDate, session.startTime);
  const endsAt = combineDateTime(session.scheduledDate, session.endTime);
  const joinOpensAt = new Date(startsAt.getTime() - JOIN_WINDOW_MINUTES_BEFORE * 60_000);
  const now = new Date();

  if (now < joinOpensAt) {
    throw new BadRequestError(`Join opens ${JOIN_WINDOW_MINUTES_BEFORE} minutes before the session starts`);
  }
  if (now > endsAt) {
    throw new BadRequestError("This session has already ended");
  }

  const isFirstStudentJoin = role === "STUDENT" && session.studentJoinedAt === null;
  const studentJoinedAt = role === "STUDENT" ? (session.studentJoinedAt ?? now) : session.studentJoinedAt;
  const counsellorJoinedAt = role === "COUNSELLOR" ? (session.counsellorJoinedAt ?? now) : session.counsellorJoinedAt;
  const data = { studentJoinedAt, counsellorJoinedAt };

  // Once both sides have joined, this join is the one that completes the session — no
  // separate staff action needed. Done in the same transaction as the join write itself
  // (see finalizeCompletion) so the two parties' near-simultaneous /join calls can't both
  // observe "not yet both joined" and skip completion.
  const { updated, completionTarget } =
    studentJoinedAt && counsellorJoinedAt
      ? await prisma.$transaction(async (tx) => {
          const result = await finalizeCompletion(tx, session, data);
          return { updated: withWhatsappFallback(result.updated), completionTarget: result.target as WorkflowStatus | null };
        })
      : {
          updated: withWhatsappFallback(await prisma.session.update({ where: { id }, data, include: sessionInclude })),
          completionTarget: null as WorkflowStatus | null,
        };

  // Only notify the parent on the student's first join — the write above is already
  // idempotent on studentJoinedAt, but without this guard a repeat /join call (refresh,
  // retry, reopening the join screen) would re-send the notification every time.
  if (isFirstStudentJoin && updated.student.parentEmail) {
    sendEmailBestEffort(updated.student.parentEmail, "SESSION_JOINED_PARENT", {
      parentName: "Parent",
      studentName: fullName(updated.student.user),
      sessionNumber: updated.sessionNumber === "SESSION_1" ? "1" : "2",
    });
  }
  if (completionTarget) {
    sendFeedbackRequestIfSession2(completionTarget, updated);
  }

  return { session: updated, meetingLink: updated.counsellor.meetingLink };
}

// Kept for staff/admin tooling (and as a manual correction path) even though the ordinary
// flow now completes a session automatically once both parties join (see joinSession) —
// calling it on an already-COMPLETED session is a no-op rather than a 409, so it's safe to
// call defensively without first checking whether auto-completion already ran.
export async function completeSession(id: string) {
  // Raw fetch, not getSessionById — reconcileSessionOnRead calls this function, so going
  // through getSessionById here would recurse straight back into it.
  const session = await getSessionRow(id);
  if (session.status === "COMPLETED") {
    // Self-heal rather than a bare no-op: a session can end up COMPLETED without its
    // workflowStatus advance having landed — e.g. two sessions racing through this same
    // function concurrently (see reconcileSessionsOnRead) under the old Promise.all
    // reconciliation, where advanceWorkflowStatus's prerequisite check read a stale
    // pre-Session-1-completed status and silently skipped Session 2's advance.
    // advanceWorkflowStatus is itself idempotent, so this is still a true no-op for a
    // session whose workflowStatus already matches.
    const target: WorkflowStatus = session.sessionNumber === "SESSION_1" ? "SESSION_1_COMPLETED" : "SESSION_2_COMPLETED";
    await advanceWorkflowStatus(prisma, session.studentId, target);
    return withWhatsappFallback(session);
  }
  if (session.status !== "SCHEDULED") {
    throw new ConflictError("This session isn't currently scheduled");
  }
  await assertSession1Completed(session);

  const { updated, target } = await prisma.$transaction((tx) => finalizeCompletion(tx, session));
  sendFeedbackRequestIfSession2(target, updated);

  return withWhatsappFallback(updated);
}

export async function setNotes(id: string, notes: string) {
  try {
    const updated = await prisma.session.update({ where: { id }, data: { notes }, include: sessionInclude });
    return withWhatsappFallback(updated);
  } catch (err) {
    handlePrismaError(err);
  }
}

// --- Reschedule / cancel ---

// Claims the new slot, releases the old one (if any), and updates the session row.
// Doesn't touch studentRescheduleUsed — the caller decides whether this particular
// move consumes the student's one-time self-service allowance.
async function claimSlotAndUpdateSession(
  session: { id: string; counsellorId: string; scheduledDate: Date; startTime: string },
  targetDate: string,
  targetStartTime: string,
  extraData: Prisma.SessionUpdateInput
) {
  return prisma.$transaction(async (tx) => {
    const oldSlot = await tx.counsellorSlot.findUnique({ where: { sessionId: session.id } });

    const newSlot = await tx.counsellorSlot.findFirst({
      where: {
        counsellorId: session.counsellorId,
        slotDate: toDate(targetDate),
        startTime: targetStartTime,
        status: "OPEN",
      },
    });
    if (!newSlot) {
      throw new ConflictError("That date/time isn't available for this student's assigned counsellor");
    }
    const claim = await tx.counsellorSlot.updateMany({ where: { id: newSlot.id, status: "OPEN" }, data: { status: "BOOKED" } });
    if (claim.count !== 1) throw new ConflictError("That slot was just booked by someone else — please pick another");

    if (oldSlot) {
      await tx.counsellorSlot.update({ where: { id: oldSlot.id }, data: { status: "OPEN", sessionId: null } });
    }

    const result = await tx.session.update({
      where: { id: session.id },
      data: {
        scheduledDate: newSlot.slotDate,
        startTime: newSlot.startTime,
        endTime: newSlot.endTime,
        rescheduledFromDate: session.scheduledDate,
        rescheduledFromStart: session.startTime,
        status: "SCHEDULED",
        cancellationReason: null,
        cancellationNotes: null,
        studentJoinedAt: null,
        counsellorJoinedAt: null,
        studentNoShow: false,
        counsellorNoShow: false,
        ...extraData,
      },
      include: sessionInclude,
    });
    await tx.counsellorSlot.update({ where: { id: newSlot.id }, data: { sessionId: result.id } });
    return withWhatsappFallback(result);
  });
}

// Enforces the ≥2-day gap against the student's other (non-cancelled) session, in the
// same direction as the initial booking check (bookSessions, above): Session 1 must
// stay chronologically before Session 2, not just >= MIN_SESSION_GAP_DAYS apart. A
// plain abs() gap check would let a reschedule invert them (e.g. move Session 2 to a
// date earlier than Session 1) while still satisfying the gap — sessionNumber is a
// fixed curriculum-stage label (see docs/session-scheduling-use-cases.md), not
// recomputed from date, so downstream logic (completeSession's workflow-status
// mapping, the "Session 2 locked until Session 1 complete" rule) depends on this order
// holding.
// `enforceMinGap: false` (admin overrides) still blocks inverting Session 1 and Session 2's
// chronological order — downstream logic (completeSession's workflow-status mapping, "Session
// 2 locked until Session 1 complete") depends on that order holding regardless of who moved
// the date — but allows a same-day-or-later gap narrower than MIN_SESSION_GAP_DAYS, which is
// just spacing and is fine for a deliberate admin override.
async function assertSessionGap(
  studentId: string,
  sessionNumber: SessionNumber,
  targetDate: string,
  enforceMinGap: boolean
) {
  const other = await prisma.session.findFirst({
    where: { studentId, sessionNumber: sessionNumber === "SESSION_1" ? "SESSION_2" : "SESSION_1", status: { not: "CANCELLED" } },
  });
  if (other) {
    const otherDateStr = other.scheduledDate.toISOString().slice(0, 10);
    const gapDays =
      sessionNumber === "SESSION_1"
        ? diffCalendarDays(targetDate, otherDateStr)
        : diffCalendarDays(otherDateStr, targetDate);
    const minGap = enforceMinGap ? MIN_SESSION_GAP_DAYS : 0;
    if (gapDays < minGap) {
      throw new BadRequestError(
        sessionNumber === "SESSION_1"
          ? enforceMinGap
            ? `Session 1 must stay at least ${MIN_SESSION_GAP_DAYS} calendar days before Session 2`
            : "Session 1 must stay on or before Session 2"
          : enforceMinGap
            ? `Session 2 must stay at least ${MIN_SESSION_GAP_DAYS} calendar days after Session 1`
            : "Session 2 must stay on or after Session 1"
      );
    }
  }
}

export async function rescheduleSession(id: string, input: RescheduleSessionBody) {
  const session = await getSessionById(id);
  // Also reactivates a CANCELLED session (still locked to its counsellor) — the
  // documented "Admin cancels, student re-books" flow (resolved decision H) has no
  // other path back in, since @@unique([studentId, sessionNumber]) blocks a fresh
  // create once any row (even a cancelled one) exists for that slot.
  if (session.status !== "SCHEDULED" && session.status !== "CANCELLED") {
    throw new ConflictError(`A ${session.status.toLowerCase()} session can't be rescheduled`);
  }

  if (input.initiatedBy === "STUDENT" && session.status === "SCHEDULED") {
    // The 24h cutoff protects an upcoming, still-live session — irrelevant when
    // reactivating a cancelled one (its old date may already be in the past).
    const startsAt = combineDateTime(session.scheduledDate, session.startTime);
    const cutoff = new Date(startsAt.getTime() - RESCHEDULE_CUTOFF_HOURS * 60 * 60_000);
    if (new Date() > cutoff) {
      throw new BadRequestError(`Reschedule requests must be made at least ${RESCHEDULE_CUTOFF_HOURS} hours before the session`);
    }
    // "Only 1 reschedule is allowed per student" (per session — docs/Session Handling_
    // Cancellation  Rescheduling.pdf §1, Option A). A further self-service attempt
    // routes to Admin (same message shape as the 24h cutoff); an Admin-initiated
    // reschedule isn't limited. The student's other escape hatch is Option B — see
    // restartStudentSessions below. (Counsellors have no reschedule endpoint at all —
    // they contact Admin manually.)
    if (session.studentRescheduleUsed) {
      throw new BadRequestError(
        "You've already used your one self-service reschedule for this session. Please contact Admin for further changes."
      );
    }
  }

  // Admin reschedules are deliberate overrides and can collapse the ≥2-day spacing, same
  // as createSessionManually — but never invert Session 1/2's chronological order, which
  // assertSessionGap still enforces regardless of initiator (see its comment above).
  await assertSessionGap(session.studentId, session.sessionNumber, input.date, input.initiatedBy !== "ADMIN");

  // Reactivating a cancelled session is a fresh start regardless of initiator — checked
  // first so a STUDENT-initiated rebook doesn't burn their one-time SCHEDULED-session
  // reschedule allowance on what is really a brand-new booking. Otherwise, only a
  // STUDENT-initiated move consumes the allowance (ADMIN doesn't); leave the flag
  // untouched (`undefined` = not included in the update) when neither applies.
  const studentRescheduleUsed =
    session.status === "CANCELLED" ? false : input.initiatedBy === "STUDENT" ? true : undefined;

  const updated = await claimSlotAndUpdateSession(session, input.date, input.startTime, { studentRescheduleUsed });

  const studentName = fullName(updated.student.user);
  const counsellorName = fullName(updated.counsellor.user);
  const newDateTime = formatDateTime(input.date, input.startTime);
  const sessionNumberDigit = updated.sessionNumber === "SESSION_1" ? "1" : "2";

  sendEmailBestEffort(updated.student.user.email, "SESSION_RESCHEDULED_STUDENT", {
    studentName,
    sessionNumber: sessionNumberDigit,
    newDateTime,
  });
  if (updated.student.parentEmail) {
    sendEmailBestEffort(updated.student.parentEmail, "SESSION_RESCHEDULED_PARENT", {
      parentName: "Parent",
      studentName,
      sessionNumber: sessionNumberDigit,
      newDateTime,
    });
  }
  sendEmailBestEffort(updated.counsellor.user.email, "SESSION_RESCHEDULED_COUNSELLOR", {
    counsellorName,
    studentName,
    sessionNumber: sessionNumberDigit,
    newDateTime,
  });

  return updated;
}

// --- Restart (docs/Session Handling_Cancellation  Rescheduling.pdf §1, Option B) ---
//
// "Before starting Session 1, both Session 1 and Session 2 are cancelled together and
// the student starts fresh, rebooking both against current availability." The escape
// hatch when the 1-reschedule limit isn't enough, or a counsellor's proposal doesn't
// work for the student. Cancels both sessions in one transaction; bookSessions (below)
// is what allows rebooking afterward — it reactivates these rows once both are
// CANCELLED rather than blocking on "sessions already booked".

export async function restartStudentSessions(studentId: string) {
  const sessions = await prisma.session.findMany({ where: { studentId }, include: sessionInclude });
  const session1 = sessions.find((s) => s.sessionNumber === "SESSION_1");
  if (!session1) {
    throw new NotFoundError("This student has no Session 1 to restart from");
  }
  if (session1.status === "COMPLETED" || session1.studentJoinedAt || session1.counsellorJoinedAt) {
    throw new ConflictError("Session 1 has already started — restart is only available before then");
  }

  const activeSessions = sessions.filter((s) => s.status !== "CANCELLED");
  if (activeSessions.length === 0) {
    throw new ConflictError("There's nothing to restart — both sessions are already cancelled");
  }

  const cancelled = await prisma.$transaction(async (tx) => {
    const results = [];
    for (const s of activeSessions) {
      const slot = await tx.counsellorSlot.findUnique({ where: { sessionId: s.id } });
      if (slot) {
        await tx.counsellorSlot.update({ where: { id: slot.id }, data: { status: "OPEN", sessionId: null } });
      }
      results.push(
        withWhatsappFallback(
          await tx.session.update({
            where: { id: s.id },
            data: {
              status: "CANCELLED",
              cancellationReason: "OTHER",
              cancellationNotes: "Student restarted booking from scratch (Option B)",
            },
            include: sessionInclude,
          })
        )
      );
    }
    return results;
  });

  sendSessionsCancelledEmails(cancelled);

  return { cancelled };
}

// The three SESSION_CANCELLED_* emails for each session in a bulk cancel — shared by the
// student "restart" and the admin "detach" below.
function sendSessionsCancelledEmails(
  cancelled: Array<{
    sessionNumber: SessionNumber;
    scheduledDate: Date;
    startTime: string;
    student: { parentEmail: string | null; user: { email: string; firstName: string; lastName: string } };
    counsellor: { user: { email: string; firstName: string; lastName: string } };
  }>
): void {
  for (const s of cancelled) {
    const studentName = fullName(s.student.user);
    const originalDateTime = formatDateTime(s.scheduledDate.toISOString().slice(0, 10), s.startTime);
    const sessionNumberDigit = s.sessionNumber === "SESSION_1" ? "1" : "2";
    const counsellorName = fullName(s.counsellor.user);
    sendEmailBestEffort(s.student.user.email, "SESSION_CANCELLED_STUDENT", { studentName, sessionNumber: sessionNumberDigit, originalDateTime });
    if (s.student.parentEmail) {
      sendEmailBestEffort(s.student.parentEmail, "SESSION_CANCELLED_PARENT", { parentName: "Parent", studentName, sessionNumber: sessionNumberDigit, originalDateTime });
    }
    sendEmailBestEffort(s.counsellor.user.email, "SESSION_CANCELLED_COUNSELLOR", { counsellorName, studentName, sessionNumber: sessionNumberDigit, originalDateTime });
  }
}

// --- Detach (admin) ---
//
// Pulls a student off their counsellor entirely so both sessions can be reassigned to
// someone else. Session 1 and Session 2 must be done by the same counsellor, so both are
// cancelled together — unlike restart this works even after Session 1 has started or been
// completed, as long as the student is still between SESSION_SCHEDULED and
// COUNSELLOR_FEEDBACK_REPORT (i.e. Session 2 isn't done yet). The
// student is rolled back to ASSESSMENT_COMPLETED, since advanceWorkflowStatus is
// forward-only and a later rebooking would otherwise leave them stuck at
// SESSION_1_COMPLETED; from there they (or an admin) book both sessions from scratch.
export async function detachStudentFromCounsellor(studentId: string) {
  const student = await getStudentOrThrow(studentId);
  const sessions = await prisma.session.findMany({ where: { studentId }, include: sessionInclude });
  const session2 = sessions.find((s) => s.sessionNumber === "SESSION_2");
  // Only while the student is still in the session phase (Session 1 booked/done, Session 2
  // not yet done). Once Session 2 is over — or they've moved on to counsellor/student
  // feedback or beyond — the counselling is finished and can't be reassigned.
  const stageIdx = WORKFLOW_STATUS_ORDER.indexOf(student.workflowStatus);
  const inSessionPhase =
    stageIdx >= WORKFLOW_STATUS_ORDER.indexOf("SESSION_SCHEDULED") &&
    stageIdx <= WORKFLOW_STATUS_ORDER.indexOf("COUNSELLOR_FEEDBACK_REPORT");
  if (!inSessionPhase || session2?.status === "COMPLETED") {
    throw new ConflictError(
      "This student can only be detached while they're at the Session 1 or Session 2 stage — Session 2 is already over, or they've not reached the sessions yet"
    );
  }
  const activeSessions = sessions.filter((s) => s.status !== "CANCELLED");
  if (activeSessions.length === 0) {
    throw new ConflictError("There's nothing to detach — this student has no active sessions");
  }

  const cancelled = await prisma.$transaction(async (tx) => {
    const results = [];
    for (const s of activeSessions) {
      const slot = await tx.counsellorSlot.findUnique({ where: { sessionId: s.id } });
      if (slot) {
        await tx.counsellorSlot.update({ where: { id: slot.id }, data: { status: "OPEN", sessionId: null } });
      }
      results.push(
        withWhatsappFallback(
          await tx.session.update({
            where: { id: s.id },
            data: {
              status: "CANCELLED",
              cancellationReason: "OTHER",
              cancellationNotes: "Student detached from counsellor by admin — both sessions to be reassigned",
            },
            include: sessionInclude,
          })
        )
      );
    }

    const currentIdx = WORKFLOW_STATUS_ORDER.indexOf(student.workflowStatus);
    if (currentIdx >= WORKFLOW_STATUS_ORDER.indexOf("SESSION_SCHEDULED")) {
      await tx.student.update({ where: { id: studentId }, data: { workflowStatus: "ASSESSMENT_COMPLETED" } });
    }
    return results;
  });

  sendSessionsCancelledEmails(cancelled);
  return { cancelled };
}

export async function cancelSession(id: string, input: CancelSessionBody) {
  const session = await getSessionById(id);
  if (session.status === "CANCELLED" || session.status === "COMPLETED") {
    throw new ConflictError(`This session is already ${session.status.toLowerCase()}`);
  }

  const originalDateTime = formatDateTime(session.scheduledDate.toISOString().slice(0, 10), session.startTime);

  const updated = await prisma.$transaction(async (tx) => {
    const slot = await tx.counsellorSlot.findUnique({ where: { sessionId: id } });
    if (slot) {
      await tx.counsellorSlot.update({ where: { id: slot.id }, data: { status: "OPEN", sessionId: null } });
    }
    const result = await tx.session.update({
      where: { id },
      data: {
        status: "CANCELLED",
        cancellationReason: input.reason as CancellationReason,
        cancellationNotes: input.notes,
      },
      include: sessionInclude,
    });
    return withWhatsappFallback(result);
  });

  const studentName = fullName(updated.student.user);
  const counsellorName = fullName(updated.counsellor.user);
  const sessionNumberDigit = updated.sessionNumber === "SESSION_1" ? "1" : "2";

  sendEmailBestEffort(updated.student.user.email, "SESSION_CANCELLED_STUDENT", {
    studentName,
    sessionNumber: sessionNumberDigit,
    originalDateTime,
  });
  if (updated.student.parentEmail) {
    sendEmailBestEffort(updated.student.parentEmail, "SESSION_CANCELLED_PARENT", {
      parentName: "Parent",
      studentName,
      sessionNumber: sessionNumberDigit,
      originalDateTime,
    });
  }
  sendEmailBestEffort(updated.counsellor.user.email, "SESSION_CANCELLED_COUNSELLOR", {
    counsellorName,
    studentName,
    sessionNumber: sessionNumberDigit,
    originalDateTime,
  });

  return updated;
}

// --- No-show tracking (docs/Session Handling_Cancellation  Rescheduling.pdf §2, §4) ---
//
// Complements the passive, lazy `reconcileNoShow` above (which silently backfills the
// flags whenever a session is read after it ends): this is the explicit, immediate path
// — "the counsellor marks 'Student did not join' from their session screen at or after
// the scheduled time" — with the notification side effects the doc requires. Marking
// doesn't change `status`; the session stays SCHEDULED (a no-show is a fact about what
// happened, not itself a cancellation) until someone reschedules or cancels it via the
// existing endpoints.

export async function markSessionNoShow(id: string, party: "STUDENT" | "COUNSELLOR") {
  const session = await getSessionById(id);
  if (session.status !== "SCHEDULED") {
    throw new ConflictError(`A ${session.status.toLowerCase()} session can't be marked no-show`);
  }
  const startsAt = combineDateTime(session.scheduledDate, session.startTime);
  if (new Date() < startsAt) {
    throw new BadRequestError("A session can only be marked no-show at or after its scheduled start time");
  }

  // Idempotent: already flagged for this party — return as-is, no duplicate alerts.
  if (party === "STUDENT" ? session.studentNoShow : session.counsellorNoShow) {
    return session;
  }

  const updated = withWhatsappFallback(
    await prisma.session.update({
      where: { id },
      data: party === "STUDENT" ? { studentNoShow: true } : { counsellorNoShow: true },
      include: sessionInclude,
    })
  );

  const studentName = fullName(updated.student.user);
  const counsellorName = fullName(updated.counsellor.user);
  const sessionNumberDigit = updated.sessionNumber === "SESSION_1" ? "1" : "2";
  const sessionDateTime = formatDateTime(updated.scheduledDate.toISOString().slice(0, 10), updated.startTime);

  if (party === "STUDENT") {
    // "That single occurrence is auto-flagged to Admin." The reschedule prompt itself
    // waits for sendNoShowReschedulePrompt (Admin-only) — "once Admin permits."
    sendEmailBestEffort(env.ADMIN_NOTIFICATION_EMAIL, "SESSION_STUDENT_NO_SHOW_ADMIN", {
      studentName,
      counsellorName,
      sessionNumber: sessionNumberDigit,
      sessionDateTime,
    });
  } else {
    // Counsellor no-show "should always route to Admin every time, without exception"
    // AND the student gets an apology + reschedule prompt immediately, with no Admin
    // gate — "so the student isn't left waiting on Admin before they can rebook."
    sendEmailBestEffort(env.ADMIN_NOTIFICATION_EMAIL, "SESSION_COUNSELLOR_NO_SHOW_ADMIN", {
      studentName,
      counsellorName,
      sessionNumber: sessionNumberDigit,
      sessionDateTime,
    });
    sendEmailBestEffort(updated.student.user.email, "SESSION_COUNSELLOR_NO_SHOW_STUDENT", {
      studentName,
      sessionDateTime,
      portalLink: env.APP_WEB_URL,
    });
  }

  return updated;
}

// Admin explicitly "permitting" the reschedule prompt IS this call — no separate
// persisted approval flag, matching the app's fire-and-forget/no-log convention
// (docs/session-scheduling-use-cases.md resolved decision G).
export async function sendNoShowReschedulePrompt(id: string) {
  const session = await getSessionById(id);
  if (!session.studentNoShow) {
    throw new BadRequestError("This session hasn't been marked as a student no-show");
  }

  const studentName = fullName(session.student.user);
  const sessionDateTime = formatDateTime(session.scheduledDate.toISOString().slice(0, 10), session.startTime);

  sendEmailBestEffort(session.student.user.email, "SESSION_MISSED_STUDENT", {
    studentName,
    sessionDateTime,
    portalLink: env.APP_WEB_URL,
  });

  return { sent: true };
}

// --- Day-of reminder (manual trigger — an ops override for a one-off resend/early send;
// the scheduler's runSessionDayReminders (src/scheduler/jobs.ts) is the automatic path) ---

export async function sendDayReminder(id: string, input: SendDayReminderBody) {
  const session = await getSessionById(id);
  const studentName = fullName(session.student.user);
  const counsellorName = fullName(session.counsellor.user);
  const sessionTemplateStudent = session.sessionNumber === "SESSION_1" ? "SESSION_1_DAY_REMINDER_STUDENT" : "SESSION_2_DAY_REMINDER_STUDENT";
  const sessionTemplateParent = session.sessionNumber === "SESSION_1" ? "SESSION_1_DAY_REMINDER_PARENT" : "SESSION_2_DAY_REMINDER_PARENT";
  const sessionTemplateCounsellor = session.sessionNumber === "SESSION_1" ? "SESSION_1_DAY_REMINDER_COUNSELLOR" : "SESSION_2_DAY_REMINDER_COUNSELLOR";

  sendEmailBestEffort(session.student.user.email, sessionTemplateStudent, {
    studentName,
    sessionTime: session.startTime,
    portalLink: input.portalLink,
  });
  if (session.student.parentEmail) {
    sendEmailBestEffort(session.student.parentEmail, sessionTemplateParent, {
      parentName: "Parent",
      studentName,
      sessionTime: session.startTime,
    });
  }
  sendEmailBestEffort(session.counsellor.user.email, sessionTemplateCounsellor, {
    counsellorName,
    studentName,
    sessionTime: session.startTime,
    portalLink: input.portalLink,
  });

  // Mark it sent so the scheduler's same-day batch (dayReminderSentAt: null guard,
  // jobs.ts runSessionDayReminders) doesn't also send this session's reminder later today.
  if (!session.dayReminderSentAt) {
    await prisma.session.update({ where: { id }, data: { dayReminderSentAt: new Date() } });
  }

  return { sent: true };
}

export type { SessionNumber };
