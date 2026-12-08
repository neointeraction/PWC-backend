import type { WorkflowStatus } from "@prisma/client";
import { z } from "zod";
import { emailSchema, phoneSchema } from "../../common/validators/shared.js";
import { WORKFLOW_STATUS_ORDER } from "../../common/workflow/workflowStatus.js";
import { DERIVED_STAGES } from "./studentStage.js";
import { SUB_STREAM_MAX_LENGTH, toStreamCode, toSubStreamCode } from "../../common/constants/streams.js";

// Accepts a stable code or a display label (case-insensitive) and normalises to the code.
const streamSchema = z.string().trim().transform((v, ctx) => {
  const code = toStreamCode(v);
  if (!code) ctx.addIssue({ code: "custom", message: `Unknown stream "${v}"` });
  return code ?? z.NEVER;
});
// A listed sub-stream (code or label) is normalised to its code; anything else is a custom
// sub-stream the student typed under "Others" and is stored as typed (trimmed).
const subStreamSchema = z
  .string()
  .trim()
  .min(1, "subStream must not be empty")
  .max(SUB_STREAM_MAX_LENGTH)
  .transform((v) => toSubStreamCode(v) ?? v);
// Class 11/12 only; pair + class rules are enforced in resolveStreamWrite (service layer).
const streamFields = {
  stream: streamSchema.optional(),
  subStream: subStreamSchema.optional(),
  firstLanguage: z.string().trim().min(1).max(100).optional(), // Class 11/12 first language, free text
};

export const workflowStatusSchema = z.enum(
  WORKFLOW_STATUS_ORDER as [WorkflowStatus, ...WorkflowStatus[]]
);

export const createStudentSchema = z.object({
  firstName: z.string().trim().min(1),
  // Optional — many students have a single name. Stored as "" when omitted (column is
  // NOT NULL); never backfilled from firstName.
  lastName: z.string().trim().nullish().transform((v) => v ?? ""),
  email: emailSchema,
  mobile: phoneSchema,
  whatsappNumber: phoneSchema.optional(),
  alternateMobile: phoneSchema.optional(),
  alternateEmail: emailSchema.optional(),
  // Admin-supplied human-readable login id (e.g. "S0001"). Required — no longer generated
  // by the service.
  studentCode: z.string().trim().min(1),
  password: z.string().min(1).optional(), // temp password from the import sheet; generated if omitted
  projectId: z.string().cuid(),
  className: z.string().trim().min(1),
  divisionName: z.string().trim().min(1),
  ...streamFields,
  parentMobile: phoneSchema.optional(),
  parentEmail: emailSchema.optional(),
  fatherWhatsapp: phoneSchema.optional(),
  // Parent/guardian breakdown is optional — bulk imports may carry only a single
  // "parent" contact. Stored as "" when omitted (columns are NOT NULL).
  fatherName: z.string().trim().min(1).optional(),
  fatherOccupation: z.string().trim().min(1).optional(),
  fatherEmployer: z.string().trim().min(1).optional(),
  motherName: z.string().trim().min(1).optional(),
  motherOccupation: z.string().trim().min(1).optional(),
  motherEmployer: z.string().trim().min(1).optional(),
});
export type CreateStudentInput = z.infer<typeof createStudentSchema>;

export const updateStudentSchema = z.object({
  firstName: z.string().trim().min(1).optional(),
  lastName: z.string().trim().nullable().optional().transform((v) => (v === null ? "" : v)), // ""/null clears it
  mobile: phoneSchema.optional(),
  whatsappNumber: phoneSchema.optional(),
  alternateMobile: phoneSchema.optional(),
  alternateEmail: emailSchema.optional(),
  className: z.string().trim().min(1).optional(),
  divisionName: z.string().trim().min(1).optional(),
  ...streamFields,
  parentMobile: phoneSchema.optional(),
  parentEmail: emailSchema.optional(),
  fatherWhatsapp: phoneSchema.optional(),
  fatherName: z.string().trim().min(1).optional(),
  fatherOccupation: z.string().trim().min(1).optional(),
  fatherEmployer: z.string().trim().min(1).optional(),
  motherName: z.string().trim().min(1).optional(),
  motherOccupation: z.string().trim().min(1).optional(),
  motherEmployer: z.string().trim().min(1).optional(),
});
export type UpdateStudentInput = z.infer<typeof updateStudentSchema>;

// Student self-service edit (PATCH /students/me). Deliberately a narrower field set than
// the admin `updateStudentSchema`: identity/enrolment fields a student must NOT change —
// primary mobile, email, studentCode, division, project, workflowStatus — are omitted.
// What's left is the parent/guardian block plus the student's own WhatsApp number, i.e.
// the "extra details" a student fills in and keeps up to date themselves.
// `firstName`/`lastName` are the one identity exception: the student's profile form is
// their single chance to correct their name, so they're accepted here — but only applied
// while `workflowStatus` is still DRAFT (see `updateMyStudent`); after that they're
// silently ignored rather than rejected, since the frontend sends them on every submit.
export const updateMyStudentSchema = z.object({
  firstName: z.string().trim().min(1).optional(),
  lastName: z.string().trim().nullable().optional().transform((v) => (v === null ? "" : v)), // ""/null clears it
  ...streamFields, // Class 11/12, DRAFT only (ignored afterwards, like the name fields)
  whatsappNumber: phoneSchema.optional(),
  alternateMobile: phoneSchema.optional(),
  alternateEmail: emailSchema.optional(),
  parentMobile: phoneSchema.optional(),
  parentEmail: emailSchema.optional(),
  fatherWhatsapp: phoneSchema.optional(),
  fatherName: z.string().trim().min(1).optional(),
  fatherOccupation: z.string().trim().min(1).optional(),
  fatherEmployer: z.string().trim().min(1).optional(),
  motherName: z.string().trim().min(1).optional(),
  motherOccupation: z.string().trim().min(1).optional(),
  motherEmployer: z.string().trim().min(1).optional(),
});
export type UpdateMyStudentInput = z.infer<typeof updateMyStudentSchema>;

export const studentIdParamsSchema = z.object({
  id: z.string().cuid(),
});

export const listStudentsQuerySchema = z.object({
  projectId: z.string().cuid().optional(),
  className: z.string().trim().min(1).optional(),
  divisionName: z.string().trim().min(1).optional(),
  workflowStatus: workflowStatusSchema.optional(),
  // Derived-stage dropdown (the "All Stages" filter) — finer-grained than workflowStatus.
  stage: z.enum(DERIVED_STAGES).optional(),
  // 🚩 toolbar toggle: `flagged=true` → only students needing follow-up. Query params are
  // strings, so accept the literal "true"/"false" (z.coerce.boolean treats "false" as true).
  flagged: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  // `?discontinued=false` → active only (the default follow-up list); `=true` → only
  // discontinued students. Omitted → no filtering, same as today.
  discontinued: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
});
export type ListStudentsQuery = z.infer<typeof listStudentsQuerySchema>;

export const updateWorkflowStatusBodySchema = z.object({
  workflowStatus: workflowStatusSchema,
});
export type UpdateWorkflowStatusBody = z.infer<typeof updateWorkflowStatusBodySchema>;

export const discontinueStudentBodySchema = z.object({
  reason: z.string().trim().min(1).optional(),
});
export type DiscontinueStudentBody = z.infer<typeof discontinueStudentBodySchema>;

// Bulk-upload pre-check (StepStudents.tsx in the frontend project wizard): given the rows
// parsed from an uploaded file, report which ones already exist ANYWHERE in the system
// (email/studentCode/mobile are unique across all projects, not just the one being
// created) so the frontend can flag them before POST /students is ever called per-row.
// At least one of email/studentCode/mobile must be present per row to check.
export const checkDuplicateStudentsBodySchema = z.object({
  students: z
    .array(
      z
        .object({
          email: emailSchema.optional(),
          studentCode: z.string().trim().min(1).optional(),
          mobile: phoneSchema.optional(),
        })
        .refine((row) => row.email || row.studentCode || row.mobile, {
          message: "At least one of email, studentCode, or mobile is required",
        })
    )
    .min(1)
    .max(2000),
});
export type CheckDuplicateStudentsBody = z.infer<typeof checkDuplicateStudentsBodySchema>;
