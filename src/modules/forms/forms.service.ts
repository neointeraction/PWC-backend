import type { Prisma, WorkflowStatus } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { BadRequestError, ConflictError, NotFoundError } from "../../common/errors/AppError.js";
import { advanceWorkflowStatus, assertWorkflowStageAtLeast } from "../../common/workflow/workflowStatus.js";
import { assertStudentProjectWindowOpen } from "../../common/utils/projectWindow.js";
import { sendTemplateEmail } from "../email/email.service.js";
import { fullName } from "../../common/utils/fullName.js";
import { isSeniorClass, streamLabel, subStreamLabel } from "../../common/constants/streams.js";
import { formCohort, resolveStudentCohort } from "../../common/utils/studentCohort.js";
import { renderStudentReportPdf } from "../reports/report-pdf.service.js";
import type { FormTypeParams, GetFormTemplateQuery, SaveFormAnswersBody } from "./forms.schema.js";

type FormType = FormTypeParams["formType"];
type SubmittedByRole = "STUDENT" | "PARENT";

// Every form type is filled by exactly one role — see docs/db-design.md. (The student
// profile isn't a forms-API form; it's captured at POST /students.)
const FORM_TYPE_TO_ROLE: Record<FormType, SubmittedByRole> = {
  PRE_COUNSELLING_STUDENT: "STUDENT",
  FEEDBACK_STUDENT: "STUDENT",
  PRE_COUNSELLING_PARENT: "PARENT",
  FEEDBACK_PARENT: "PARENT",
};

// Each paired form maps to its other half, plus the workflow stage reached once BOTH
// halves are submitted. Submitting one side alone advances nothing.
const FORM_PAIRS: Partial<Record<FormType, { counterpart: FormType; reaches: WorkflowStatus }>> = {
  PRE_COUNSELLING_STUDENT: { counterpart: "PRE_COUNSELLING_PARENT", reaches: "PRE_COUNSELLING_FORMS_SUBMITTED" },
  PRE_COUNSELLING_PARENT: { counterpart: "PRE_COUNSELLING_STUDENT", reaches: "PRE_COUNSELLING_FORMS_SUBMITTED" },
  FEEDBACK_STUDENT: { counterpart: "FEEDBACK_PARENT", reaches: "STUDENT_PARENT_FEEDBACK" },
  FEEDBACK_PARENT: { counterpart: "FEEDBACK_STUDENT", reaches: "STUDENT_PARENT_FEEDBACK" },
};

// The stage a student must have reached before they can open/save/submit each form — the
// project window is the only other gate on this (login-less) flow, so without it a form
// could be filled in out of order (e.g. feedback before the sessions have happened).
const FORM_MIN_STAGE: Partial<Record<FormType, { stage: WorkflowStatus; message: string }>> = {
  PRE_COUNSELLING_STUDENT: { stage: "PROFILE_COMPLETED", message: "Confirm your profile before filling in the pre-counselling form" },
  PRE_COUNSELLING_PARENT: { stage: "PROFILE_COMPLETED", message: "The student's profile hasn't been confirmed yet, so this form isn't open" },
  FEEDBACK_STUDENT: { stage: "SESSION_2_COMPLETED", message: "The feedback form opens once both counselling sessions are completed" },
  FEEDBACK_PARENT: { stage: "SESSION_2_COMPLETED", message: "The feedback form opens once both counselling sessions are completed" },
};

async function isFormSubmitted(
  tx: Prisma.TransactionClient,
  studentId: string,
  formType: FormType,
  cohort: string
): Promise<boolean> {
  const template = await tx.formTemplate.findFirst({
    where: { formType, cohort, isActive: true },
    orderBy: { version: "desc" },
  });
  if (!template) return false;

  const submission = await tx.formSubmission.findUnique({
    where: {
      studentId_formTemplateId_submittedByRole: {
        studentId,
        formTemplateId: template.id,
        submittedByRole: FORM_TYPE_TO_ROLE[formType],
      },
    },
  });
  return Boolean(submission?.submittedAt);
}

async function resolveTemplateOrThrow(formType: FormType, cohort: string, version?: number) {
  const template = await prisma.formTemplate.findFirst({
    where: {
      formType,
      cohort,
      ...(version ? { version } : { isActive: true }),
    },
    orderBy: { version: "desc" },
    include: {
      questions: { orderBy: { order: "asc" } },
    },
  });

  if (!template) {
    throw new NotFoundError(
      `No ${formType} form found for cohort "${cohort}"${version ? ` version ${version}` : ""}`
    );
  }

  return template;
}

function isAnswerEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value as object).length === 0;
  return false;
}

interface OtherTextOption {
  value: string;
  isOtherOption?: boolean;
}

interface MatrixFieldDef {
  key: string;
  allowOtherText?: boolean;
  options?: OtherTextOption[];
}

function findOtherOptionValue(options: unknown): string | undefined {
  if (!Array.isArray(options)) return undefined;
  return (options as OtherTextOption[]).find((o) => o?.isOtherOption)?.value;
}

// A question with an "Any Other: ___" choice (see isOtherOption in seed-data/types.ts)
// is answered with `{ value, other }` — this is "empty" if that option is selected but
// the free text is blank, even though the answer object itself has keys.
function isOtherTextMissing(value: unknown, otherOptionValue: string | undefined): boolean {
  if (!otherOptionValue || typeof value !== "object" || value === null) return false;
  const { value: selected, other } = value as { value?: unknown; other?: unknown };
  const otherSelected = Array.isArray(selected) ? selected.includes(otherOptionValue) : selected === otherOptionValue;
  if (!otherSelected) return false;
  return typeof other !== "string" || other.trim().length === 0;
}

// Mirrors isMatrixIncomplete in PWC-frontend's QuestionRenderer.tsx — a MATRIX answer
// only counts as complete once every row (or every field, for a rows-less matrix) has a
// non-empty value for each field. Checking only `Object.keys(answer).length` (as
// isAnswerEmpty does for plain objects) let a single filled row pass a 10+ row matrix.
function isMatrixIncomplete(options: unknown, answer: unknown): boolean {
  if (!options || typeof options !== "object") return false;
  const { rows, fields } = options as {
    rows?: Array<{ key: string; optional?: boolean }>;
    fields?: MatrixFieldDef[];
  };
  if (!fields || fields.length === 0) return false;
  const data = (typeof answer === "object" && answer !== null ? answer : {}) as Record<string, unknown>;

  if (!rows || rows.length === 0) {
    return fields.some((f) => isAnswerEmpty(data[f.key]));
  }
  return rows.some((row) => {
    if (row.optional) return false;
    const rowData = (data[row.key] ?? {}) as Record<string, unknown>;
    return fields.some((f) => isAnswerEmpty(rowData[f.key]));
  });
}

function isAnswerIncomplete(
  question: { allowOtherText: boolean; questionType: string; options: unknown },
  answer: unknown
): boolean {
  if (isAnswerEmpty(answer)) return true;

  if (question.allowOtherText && isOtherTextMissing(answer, findOtherOptionValue(question.options))) {
    return true;
  }

  if (question.questionType === "MATRIX" && question.options && typeof question.options === "object") {
    if (isMatrixIncomplete(question.options, answer)) return true;

    const { rows, fields } = question.options as { rows?: Array<{ key: string }>; fields?: MatrixFieldDef[] };
    const otherFields = (fields ?? []).filter((f) => f.allowOtherText);
    if (otherFields.length > 0 && typeof answer === "object") {
      const rowKeys = rows?.map((r) => r.key) ?? [undefined];
      for (const rowKey of rowKeys) {
        const rowAnswer = rowKey ? (answer as Record<string, unknown>)[rowKey] : answer;
        if (!rowAnswer || typeof rowAnswer !== "object") continue;
        for (const field of otherFields) {
          const fieldAnswer = (rowAnswer as Record<string, unknown>)[field.key];
          if (isOtherTextMissing(fieldAnswer, findOtherOptionValue(field.options))) return true;
        }
      }
    }
  }

  return false;
}

// Starting values for the Class 11/12 pre-counselling "academic record" matrix, taken from
// what the profile already captured. Pre-fills the Stream row and, when set, the First
// Language row (firstLanguage is optional on the student). Returns {} when there's nothing to prefill.
async function getPrefill(formType: FormType, studentId: string): Promise<Record<string, unknown>> {
  if (formType !== "PRE_COUNSELLING_STUDENT") return {};
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    select: { className: true, stream: true, subStream: true, firstLanguage: true },
  });
  if (!student || !isSeniorClass(student.className)) return {};
  const table: Record<string, unknown> = {};
  const subject = streamLabel(student.stream);
  if (subject) {
    const detail = subStreamLabel(student.subStream) ?? subject;
    table.stream = { subject, c11: detail, c12: detail };
  }
  if (student.firstLanguage) {
    table.first_language = { subject: student.firstLanguage, c11: student.firstLanguage, c12: student.firstLanguage };
  }
  return Object.keys(table).length > 0 ? { academic_record_table: table } : {};
}

// `prefillFor` is the studentId the caller is allowed to see prefill data for (the
// controller passes it only when the caller owns that student or is staff).
export async function getFormTemplate(formType: FormType, query: GetFormTemplateQuery, prefillFor?: string) {
  let cohort = query.cohort;
  if (!cohort) {
    if (!query.studentId) throw new BadRequestError("Provide either cohort or studentId");
    cohort = formCohort(formType, await resolveStudentCohort(query.studentId));
  }
  const template = await resolveTemplateOrThrow(formType, cohort, query.version);
  if (!prefillFor) return template;
  return { ...template, prefill: await getPrefill(formType, prefillFor) };
}

export async function saveFormAnswers(
  formType: FormType,
  studentId: string,
  input: SaveFormAnswersBody,
  options: { finalize: boolean }
) {
  // No login on this flow — the project window is the gate: reject drafts and submits
  // once the student's project has ended (or been closed). Also 404s an unknown student.
  await assertStudentProjectWindowOpen(studentId);
  const minStage = FORM_MIN_STAGE[formType];
  if (minStage) await assertWorkflowStageAtLeast(prisma, studentId, minStage.stage, minStage.message);
  const studentCohort = input.cohort ?? (await resolveStudentCohort(studentId));
  const template = await resolveTemplateOrThrow(formType, formCohort(formType, studentCohort), input.version);
  const submittedByRole = FORM_TYPE_TO_ROLE[formType];

  const questionsByFieldKey = new Map(template.questions.map((q) => [q.fieldKey, q]));
  for (const a of input.answers) {
    if (!questionsByFieldKey.has(a.fieldKey)) {
      throw new BadRequestError(`Unknown question fieldKey "${a.fieldKey}" for this form`);
    }
  }

  // Set inside the transaction when this submission is the second half of the
  // FEEDBACK_STUDENT/FEEDBACK_PARENT pair (i.e. both sides are now in), so the parent
  // email below only fires once the transaction has actually committed.
  const reachedStudentParentFeedback = await prisma.$transaction(async (tx) => {
    const existing = await tx.formSubmission.findUnique({
      where: {
        studentId_formTemplateId_submittedByRole: {
          studentId,
          formTemplateId: template.id,
          submittedByRole,
        },
      },
    });

    if (existing?.submittedAt) {
      throw new ConflictError("This form has already been submitted and is locked");
    }

    const submission =
      existing ??
      (await tx.formSubmission.create({
        data: { studentId, formTemplateId: template.id, submittedByRole },
      }));

    for (const a of input.answers) {
      const question = questionsByFieldKey.get(a.fieldKey)!;
      await tx.formAnswer.upsert({
        where: {
          submissionId_questionId: { submissionId: submission.id, questionId: question.id },
        },
        update: { answer: a.answer as never },
        create: { submissionId: submission.id, questionId: question.id, answer: a.answer as never },
      });
    }

    if (options.finalize) {
      const allAnswers = await tx.formAnswer.findMany({ where: { submissionId: submission.id } });
      const questionsById = new Map(template.questions.map((q) => [q.id, q]));
      const answeredQuestionIds = new Set(
        allAnswers
          .filter((a) => !isAnswerIncomplete(questionsById.get(a.questionId)!, a.answer))
          .map((a) => a.questionId)
      );
      const missing = template.questions.filter(
        (q) => q.isRequired && !answeredQuestionIds.has(q.id)
      );
      if (missing.length > 0) {
        throw new BadRequestError("Missing required answers", {
          missingFieldKeys: missing.map((q) => q.fieldKey),
        });
      }

      await tx.formSubmission.update({
        where: { id: submission.id },
        data: { submittedAt: new Date() },
      });

      const pair = FORM_PAIRS[formType];
      if (pair && (await isFormSubmitted(tx, studentId, pair.counterpart, formCohort(pair.counterpart, studentCohort)))) {
        await advanceWorkflowStatus(tx, studentId, pair.reaches);
        return pair.reaches === "STUDENT_PARENT_FEEDBACK";
      }
    }

    return false;
  });

  // The parent is notified their report is ready as soon as both feedback forms are in —
  // not on the student separately accepting the report (POST .../report/accept), since
  // that's an independent action that may happen before, long after, or never relative to
  // the parent's own form. Best-effort and fire-and-forget (not awaited): rendering the
  // PDF takes a few seconds (headless Chromium), which must never delay this form submit's
  // response, and a failure here must never fail it either. If the PDF render fails, the
  // email is skipped rather than sent without its attachment — the copy already promises
  // "please find it attached" (parents have no login to fall back on), so a body with
  // nothing attached would be actively misleading. There's no retry: a render failure here
  // is a dead end until this whole flow gets a persisted notification/retry log, same as
  // every other best-effort email in this codebase today.
  if (reachedStudentParentFeedback) {
    void (async () => {
      const student = await prisma.student.findUnique({
        where: { id: studentId },
        select: {
          parentEmail: true,
          fatherName: true,
          motherName: true,
          user: { select: { firstName: true, lastName: true } },
        },
      });
      if (!student?.parentEmail) return;

      const pdf = await renderStudentReportPdf(studentId);
      await sendTemplateEmail(
        student.parentEmail,
        "REPORT_READY_PARENT",
        { parentName: student.fatherName || student.motherName || "Parent", studentName: fullName(student.user) },
        [
          {
            filename: `${fullName(student.user)} - kREATE Report.pdf`,
            contentType: "application/pdf",
            base64Content: pdf.toString("base64"),
          },
        ]
      );
    })().catch((err) => {
      console.error(`[forms] failed to render/send report PDF for student ${studentId}:`, err);
    });
  }

  return getFormSubmission(formType, studentId, studentCohort, input.version);
}

export async function getFormSubmission(
  formType: FormType,
  studentId: string,
  cohort: string | undefined,
  version?: number
) {
  const studentCohort = cohort ?? (await resolveStudentCohort(studentId));
  const template = await resolveTemplateOrThrow(formType, formCohort(formType, studentCohort), version);
  const submittedByRole = FORM_TYPE_TO_ROLE[formType];

  const submission = await prisma.formSubmission.findUnique({
    where: {
      studentId_formTemplateId_submittedByRole: {
        studentId,
        formTemplateId: template.id,
        submittedByRole,
      },
    },
    include: {
      answers: { include: { question: true }, orderBy: { question: { order: "asc" } } },
    },
  });

  if (!submission) {
    throw new NotFoundError("No submission found for this student/form");
  }

  return submission;
}

// Per-form submission flags for a student — drives reminder/link logic (e.g. "has the
// parent submitted their pre-counselling and feedback forms yet?"). A form counts as
// submitted only once finalized (`submittedAt` set), not while it's a saved draft.
export async function getFormStatus(studentId: string) {
  const student = await prisma.student.findUnique({ where: { id: studentId } });
  if (!student) {
    throw new NotFoundError("Student not found");
  }

  const submissions = await prisma.formSubmission.findMany({
    where: { studentId, submittedAt: { not: null } },
    select: { submittedAt: true, formTemplate: { select: { formType: true } } },
  });

  const statusFor = (formType: FormType): { submitted: boolean; submittedAt: Date | null } => {
    const matches = submissions.filter((s) => s.formTemplate.formType === formType);
    const latest = matches.reduce<Date | null>(
      (acc, s) => (s.submittedAt && (!acc || s.submittedAt > acc) ? s.submittedAt : acc),
      null
    );
    return { submitted: matches.length > 0, submittedAt: latest };
  };

  const forms = {
    preCounsellingStudent: statusFor("PRE_COUNSELLING_STUDENT"),
    preCounsellingParent: statusFor("PRE_COUNSELLING_PARENT"),
    feedbackStudent: statusFor("FEEDBACK_STUDENT"),
    feedbackParent: statusFor("FEEDBACK_PARENT"),
  };

  return {
    studentId,
    forms,
    preCounsellingComplete:
      forms.preCounsellingStudent.submitted && forms.preCounsellingParent.submitted,
    feedbackComplete: forms.feedbackStudent.submitted && forms.feedbackParent.submitted,
  };
}
