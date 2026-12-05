import {
  extendZodWithOpenApi,
  OpenAPIRegistry,
  OpenApiGeneratorV3,
} from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import {
  checkDuplicateStudentsBodySchema,
  createStudentSchema,
  discontinueStudentBodySchema,
  listStudentsQuerySchema,
  studentIdParamsSchema,
  updateMyStudentSchema,
  updateStudentSchema,
  updateWorkflowStatusBodySchema,
} from "../modules/students/students.schema.js";
import {
  formStudentParamsSchema,
  formTypeParamsSchema,
  getFormTemplateQuerySchema,
  saveFormAnswersBodySchema,
} from "../modules/forms/forms.schema.js";
import {
  attemptIdParamsSchema,
  listAssessmentQuestionsQuerySchema,
  saveAssessmentAnswersBodySchema,
  startAttemptBodySchema,
} from "../modules/assessment/assessment.schema.js";
import {
  careerLibraryIdParamsSchema,
  createCareerEntrySchema,
  listCareerLibraryQuerySchema,
  listCoursesQuerySchema,
  listEntranceExamsQuerySchema,
  listInstitutionsQuerySchema,
  listCareerEntryProposalsQuerySchema,
  lookupIdParamsSchema,
  submitCourseSchema,
  submitEntranceExamSchema,
  submitInstitutionSchema,
  updateCareerEntryProposalSchema,
  updateCareerEntrySchema,
  updateCourseSchema,
  updateEntranceExamSchema,
  updateInstitutionSchema,
} from "../modules/career-library/career-library.schema.js";
import {
  createClusterSchema,
  createDomainSchema,
  createIndustrySchema,
  listClustersQuerySchema,
  listDomainsQuerySchema,
  listIndustriesQuerySchema,
  taxonomyIdParamsSchema,
  updateClusterSchema,
  updateDomainSchema,
  updateIndustrySchema,
} from "../modules/career-taxonomy/career-taxonomy.schema.js";
import { sendTemplateEmailBodySchema } from "../modules/email/email.schema.js";
import {
  changePasswordBodySchema,
  forgotPasswordBodySchema,
  loginBodySchema,
  resetPasswordBodySchema,
} from "../modules/auth/auth.schema.js";
import {
  assignProjectBodySchema,
  counsellorIdParamsSchema as counsellorCrudIdParamsSchema,
  counsellorProjectParamsSchema,
  createCounsellorSchema,
  listCounsellorsQuerySchema,
  updateCounsellorSchema,
} from "../modules/counsellors/counsellors.schema.js";
import {
  createProjectSchema,
  createProjectWizardSchema,
  listProjectsQuerySchema,
  projectIdParamsSchema,
  updateProjectSchema,
} from "../modules/projects/projects.schema.js";
import {
  createEducationEntrySchema,
  educationEntryIdParamsSchema,
  listEducationEntriesQuerySchema,
  updateEducationEntrySchema,
} from "../modules/career-library/career-library.schema.js";
import { previewScoreBodySchema } from "../modules/assessment/assessment.schema.js";
import { reportStudentParamsSchema } from "../modules/reports/reports.schema.js";
import { askUsBodySchema } from "../modules/ask-us/ask-us.schema.js";
import { careerNewsIdParamsSchema, createCareerNewsSchema } from "../modules/career-news/career-news.schema.js";
import {
  createPortfolioItemSchema,
  portfolioItemParamsSchema,
  updatePortfolioItemSchema,
  wishListBodySchema,
} from "../modules/portfolio/portfolio.schema.js";
import {
  amendmentBodySchema,
  amendmentParamsSchema,
  finalizeCounsellorChartBodySchema,
  manualEntryIdParamsSchema,
  putCounsellorChartBodySchema,
  studentIdParamsSchema as chartStudentIdParamsSchema,
} from "../modules/counsellor-chart/counsellor-chart.schema.js";
import {
  counsellorIdParamsSchema as feedbackCounsellorIdParamsSchema,
  studentIdParamsSchema as feedbackStudentIdParamsSchema,
} from "../modules/feedback/feedback.schema.js";
import {
  adminIdParamsSchema,
  createAdminSchema,
  listAdminsQuerySchema,
  updateAdminSchema,
} from "../modules/admins/admins.schema.js";
import {
  addSlotsBodySchema,
  bookSessionsBodySchema,
  bookingOptionsQuerySchema,
  cancelSessionBodySchema,
  counsellorIdParamsSchema,
  counsellorMyStudentsQuerySchema,
  counsellorSessionsQuerySchema,
  createSessionBodySchema,
  importSlotsBodySchema,
  joinSessionBodySchema,
  listSessionsQuerySchema,
  listSlotsQuerySchema,
  markNoShowBodySchema,
  rescheduleSessionBodySchema,
  sendDayReminderBodySchema,
  sessionIdParamsSchema,
  setNotesBodySchema,
  slotIdParamsSchema,
  studentIdParamsSchema as sessionStudentIdParamsSchema,
} from "../modules/sessions/sessions.schema.js";

extendZodWithOpenApi(z);

const registry = new OpenAPIRegistry();

// Bearer JWT — applied as the document-level default below, so every path requires it in
// Swagger's "Authorize" flow except the ones that override with `security: []` (the public
// auth/health routes).
registry.registerComponent("securitySchemes", "bearerAuth", {
  type: "http",
  scheme: "bearer",
  bearerFormat: "JWT",
});
const PUBLIC = { security: [] as Array<Record<string, string[]>> };

const errorResponseSchema = z.object({
  error: z.object({
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

const genericObjectSchema = z.object({}).passthrough();

const errorResponses = {
  400: { description: "Validation error", content: { "application/json": { schema: errorResponseSchema } } },
  404: { description: "Not found", content: { "application/json": { schema: errorResponseSchema } } },
  409: { description: "Conflict (duplicate unique field)", content: { "application/json": { schema: errorResponseSchema } } },
};

registry.registerPath({
  method: "get",
  path: "/health",
  tags: ["Health"],
  summary: "Liveness check",
  ...PUBLIC,
  responses: {
    200: {
      description: "Service is up",
      content: { "application/json": { schema: z.object({ status: z.literal("ok"), timestamp: z.string() }) } },
    },
  },
});

// --- Auth ---

registry.registerPath({
  method: "post",
  path: "/api/v1/auth/login",
  tags: ["Auth"],
  summary: "Log in. Sets an httpOnly refreshToken cookie and returns a short-lived access token + the user profile.",
  ...PUBLIC,
  request: { body: { content: { "application/json": { schema: loginBodySchema } } } },
  responses: {
    200: { description: "Access token + user", content: { "application/json": { schema: genericObjectSchema } } },
    401: { description: "Invalid credentials or inactive account", content: { "application/json": { schema: errorResponseSchema } } },
    400: errorResponses[400],
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/auth/refresh",
  tags: ["Auth"],
  summary: "Exchange the refreshToken cookie for a new access token. Rotates the refresh token (single-use).",
  ...PUBLIC,
  responses: {
    200: { description: "New access token + user", content: { "application/json": { schema: genericObjectSchema } } },
    401: { description: "Missing, invalid, expired, or already-used refresh token", content: { "application/json": { schema: errorResponseSchema } } },
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/auth/logout",
  tags: ["Auth"],
  summary: "Revoke the current refresh token and clear the cookie. Idempotent — 204 even with no/invalid cookie.",
  ...PUBLIC,
  responses: {
    204: { description: "Logged out" },
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/auth/change-password",
  tags: ["Auth"],
  summary: "Change the current user's password (requires auth). Clears mustChangePassword and revokes all sessions.",
  request: { body: { content: { "application/json": { schema: changePasswordBodySchema } } } },
  responses: {
    204: { description: "Password changed" },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/auth/forgot-password",
  tags: ["Auth"],
  summary: "Request a password reset link (public). Always 202 — never reveals whether the email exists.",
  ...PUBLIC,
  request: { body: { content: { "application/json": { schema: forgotPasswordBodySchema } } } },
  responses: {
    202: { description: "If an account exists, a reset link was emailed", content: { "application/json": { schema: genericObjectSchema } } },
    400: errorResponses[400],
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/auth/reset-password",
  tags: ["Auth"],
  summary: "Consume a reset token and set a new password (public). Single-use token; revokes all sessions.",
  ...PUBLIC,
  request: { body: { content: { "application/json": { schema: resetPasswordBodySchema } } } },
  responses: {
    204: { description: "Password reset" },
    400: errorResponses[400],
  },
});

// --- Students ---

registry.registerPath({
  method: "post",
  path: "/api/v1/students",
  tags: ["Students"],
  summary: "Create a student (also creates a linked User with role STUDENT). studentCode is admin-supplied (e.g. S0001). Admin only.",
  request: { body: { content: { "application/json": { schema: createStudentSchema } } } },
  responses: {
    201: {
      description: "Student created. Response includes a one-time tempPassword for the linked user account.",
      content: { "application/json": { schema: genericObjectSchema } },
    },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/students",
  tags: ["Students"],
  summary:
    "List students. Each row includes a computed `stageInfo` { stage, stageLabel, stageEnteredAt, ageDays, flagged, flagReason } — the derived stage and ageing/🚩-flag (idle > 2 calendar days on an actionable stage, or a missed session). Filter with `stage` (derived-stage dropdown), `flagged=true` (follow-up toggle), and `discontinued` (true/false — filter by isDiscontinued). Ageing is computed live, never stored. Staff only.",
  request: { query: listStudentsQuerySchema },
  responses: {
    200: { description: "List of students, each with stageInfo", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/students/check-duplicates",
  tags: ["Students"],
  summary:
    "Bulk pre-check for the project-creation wizard's student file upload: given up to 2000 rows of { email?, studentCode?, mobile? } (at least one field per row), reports which rows already exist ANYWHERE in the system (not scoped to a projectId) — email/studentCode/mobile are each globally unique. Returns one result per input row, in order, with which field(s) matched and the existing student/project. Staff only.",
  request: { body: { content: { "application/json": { schema: checkDuplicateStudentsBodySchema } } } },
  responses: {
    200: {
      description: "One result per input row: { index, isDuplicate, matches: [{ field, value, studentId, projectId, projectName }] }",
      content: { "application/json": { schema: genericObjectSchema } },
    },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/students/me",
  tags: ["Students"],
  summary: "Student self-service: the logged-in student's own record (id, studentCode, project, division, workflowStatus, contacts, active cohort). The entry point for every student-facing page. 404 for a non-student account.",
  responses: {
    200: { description: "The caller's own student record", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/v1/students/me",
  tags: ["Students"],
  summary: "Student self-service edit: the logged-in student updates their own name and contact/parent details (eleven fields: firstName, lastName, whatsappNumber, parentMobile/Email, father/mother name/occupation/employer). firstName/lastName apply only while workflowStatus is DRAFT (before confirm-profile) — afterwards they are silently ignored (still 200, other fields still saved); empty/whitespace-only firstName → 400, lastName \"\" or null clears it (it's optional). email/mobile/studentCode/division/project/workflowStatus stay admin-only. 404 for a non-student account.",
  request: {
    body: { content: { "application/json": { schema: updateMyStudentSchema } } },
  },
  responses: {
    200: { description: "The caller's updated student record", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/students/{id}",
  tags: ["Students"],
  summary: "Get a student by id",
  request: { params: studentIdParamsSchema },
  responses: {
    200: { description: "Student", content: { "application/json": { schema: genericObjectSchema } } },
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/v1/students/{id}",
  tags: ["Students"],
  summary: "Update a student",
  request: {
    params: studentIdParamsSchema,
    body: { content: { "application/json": { schema: updateStudentSchema } } },
  },
  responses: {
    200: { description: "Updated student", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/v1/students/{id}",
  tags: ["Students"],
  summary: "Delete a student (deletes the linked User too)",
  request: { params: studentIdParamsSchema },
  responses: {
    204: { description: "Deleted" },
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/students/{id}/confirm-profile",
  tags: ["Students"],
  summary: "Student confirms their own profile data is correct (or staff on their behalf). Advances workflowStatus DRAFT -> PROFILE_COMPLETED. 409 if not currently DRAFT.",
  request: { params: studentIdParamsSchema },
  responses: {
    200: { description: "Updated student", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/v1/students/{id}/workflow-status",
  tags: ["Students"],
  summary: "Admin override to set a student's workflowStatus directly (not forward-only) — covers stages not yet wired to an automatic trigger (Sessions, Counsellor Chart/Feedback, Reports)",
  request: {
    params: studentIdParamsSchema,
    body: { content: { "application/json": { schema: updateWorkflowStatusBodySchema } } },
  },
  responses: {
    200: { description: "Updated student", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/students/{id}/follow-up",
  tags: ["Students"],
  summary: "Admin marks a 🚩 follow-up as done. Records lastFollowUpAt; stageInfo.flagged stays false for AGEING_FLAG_THRESHOLD_DAYS (2) calendar days after, then re-flags if the student is still stuck. Repeatable. Admin only.",
  request: { params: studentIdParamsSchema },
  responses: {
    200: { description: "Updated student", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/students/{id}/discontinue",
  tags: ["Students"],
  summary: "Marks a student inactive (dropped out mid-project) — not a delete, data/history preserved. Independent of workflowStatus. stageInfo.stage reads DISCONTINUED and is never ageing/missed-session flagged while set. Admin only. 409 if already discontinued.",
  request: {
    params: studentIdParamsSchema,
    body: { content: { "application/json": { schema: discontinueStudentBodySchema } } },
  },
  responses: {
    200: { description: "Updated student", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/students/{id}/reinstate",
  tags: ["Students"],
  summary: "Reverses /discontinue — clears isDiscontinued/discontinuedAt/discontinuedReason; the student's stage resumes from their untouched workflowStatus. Admin only. 409 if not currently discontinued.",
  request: { params: studentIdParamsSchema },
  responses: {
    200: { description: "Updated student", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

// --- Forms ---

registry.registerPath({
  method: "get",
  path: "/api/v1/forms/{formType}",
  tags: ["Forms"],
  summary: "Get a form template with its ordered questions",
  request: { params: formTypeParamsSchema, query: getFormTemplateQuerySchema },
  responses: {
    200: { description: "Form template with questions", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/forms/{formType}/students/{studentId}",
  tags: ["Forms"],
  summary: "Get a student's (or parent's) submission for a form, with answers",
  request: { params: formStudentParamsSchema, query: getFormTemplateQuerySchema },
  responses: {
    200: { description: "Form submission with answers", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "put",
  path: "/api/v1/forms/{formType}/students/{studentId}",
  tags: ["Forms"],
  summary: "Save/update in-progress answers (\"Save as Draft\"). Idempotent until submitted.",
  request: {
    params: formStudentParamsSchema,
    body: { content: { "application/json": { schema: saveFormAnswersBodySchema } } },
  },
  responses: {
    200: { description: "Updated draft submission", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/forms/{formType}/students/{studentId}/submit",
  tags: ["Forms"],
  summary: "Finalize a form submission. Validates required questions are answered, then locks it.",
  request: {
    params: formStudentParamsSchema,
    body: { content: { "application/json": { schema: saveFormAnswersBodySchema } } },
  },
  responses: {
    200: { description: "Submitted (locked) submission", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

// --- Assessment ---

registry.registerPath({
  method: "get",
  path: "/api/v1/assessment/questions",
  tags: ["Assessment"],
  summary: "List assessment questions for a cohort (correctOption is never included in the response)",
  request: { query: listAssessmentQuestionsQuerySchema },
  responses: {
    200: { description: "List of assessment questions", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/assessment/stream-weights",
  tags: ["Assessment"],
  summary: "List Stream Fit lookup rows (Career Direction \"Add Row\" dropdown; weights omitted)",
  responses: {
    200: { description: "List of stream weight rows", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/assessment/graduate-stream-weights",
  tags: ["Assessment"],
  summary: "List Graduation Fit lookup rows (Career Direction \"Add Row\" dropdown; weights omitted)",
  responses: {
    200: { description: "List of graduate stream weight rows", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/assessment/attempts",
  tags: ["Assessment"],
  summary: "Start a new attempt, or resume the student's existing in-progress one for this cohort",
  request: { body: { content: { "application/json": { schema: startAttemptBodySchema } } } },
  responses: {
    200: { description: "Attempt (new or resumed)", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/assessment/attempts/{attemptId}",
  tags: ["Assessment"],
  summary: "Get an attempt with its answers",
  request: { params: attemptIdParamsSchema },
  responses: {
    200: { description: "Attempt with answers", content: { "application/json": { schema: genericObjectSchema } } },
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "put",
  path: "/api/v1/assessment/attempts/{attemptId}/answers",
  tags: ["Assessment"],
  summary: "Save/update answers (\"Save Progress\"). Idempotent until submitted.",
  request: {
    params: attemptIdParamsSchema,
    body: { content: { "application/json": { schema: saveAssessmentAnswersBodySchema } } },
  },
  responses: {
    200: { description: "Updated attempt", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/assessment/attempts/{attemptId}/submit",
  tags: ["Assessment"],
  summary: "Finalize an attempt. Validates every question is answered, then locks it.",
  request: { params: attemptIdParamsSchema },
  responses: {
    200: { description: "Submitted (locked) attempt", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

// --- Career Library ---

registry.registerPath({
  method: "get",
  path: "/api/v1/career-library",
  tags: ["Career Library"],
  summary:
    "Search/list career library entries. Defaults to status=ACTIVE; pass status=DRAFT to see " +
    "an admin's own unpublished entries. Counsellor-submitted job roles awaiting review live " +
    "in GET /api/v1/career-library/proposals instead — they're never in this table.",
  request: { query: listCareerLibraryQuerySchema },
  responses: {
    200: {
      description: "Paginated list of career library entries",
      content: { "application/json": { schema: genericObjectSchema } },
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/career-library/filters",
  tags: ["Career Library"],
  summary: "Distinct filter values (clusters, industries, domains, AI resilience grades) for building UI filter dropdowns",
  responses: {
    200: { description: "Filter option lists", content: { "application/json": { schema: genericObjectSchema } } },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/career-library/{id}",
  tags: ["Career Library"],
  summary: "Get a career library entry, with related UG institutions/courses/entrance exams (by industry/cluster/exam-name mapping)",
  request: { params: careerLibraryIdParamsSchema },
  responses: {
    200: { description: "Career library entry with related data", content: { "application/json": { schema: genericObjectSchema } } },
    404: errorResponses[404],
  },
});

// --- Sessions ---

registry.registerPath({
  method: "post",
  path: "/api/v1/sessions/slots/import",
  tags: ["Sessions"],
  summary: "One-time bulk import of the counsellor-availability sheet for a project (single upload only, ever)",
  request: { body: { content: { "application/json": { schema: importSlotsBodySchema } } } },
  responses: {
    201: { description: "Slots imported", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/sessions/slots",
  tags: ["Sessions"],
  summary: "Add availability slots for one counsellor on a project (used after the one-time import — e.g. a counsellor assigned to the project later)",
  request: { body: { content: { "application/json": { schema: addSlotsBodySchema } } } },
  responses: {
    201: { description: "Slots added", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/sessions/slots",
  tags: ["Sessions"],
  summary: "List counsellor slots (oversight)",
  request: { query: listSlotsQuerySchema },
  responses: {
    200: { description: "List of slots", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/v1/sessions/slots/{id}",
  tags: ["Sessions"],
  summary: "Remove an unbooked counsellor slot (409 if it is BOOKED — cancel its session first)",
  request: { params: slotIdParamsSchema },
  responses: {
    204: { description: "Slot removed" },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/sessions/students/{studentId}/booking-options",
  tags: ["Sessions"],
  summary: "Blind Session 1 slot options, or (with session1Date/session1StartTime) Session 2 options locked to Session 1's would-be counsellor",
  request: { params: sessionStudentIdParamsSchema, query: bookingOptionsQuerySchema },
  responses: {
    200: { description: "List of open (date, startTime, endTime) options", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/sessions/students/{studentId}/book",
  tags: ["Sessions"],
  summary: "Book Session 1 & 2 together (blind assignment, same counsellor locked, >=2 calendar day gap). Requires workflowStatus >= ASSESSMENT_COMPLETED.",
  request: { params: sessionStudentIdParamsSchema, body: { content: { "application/json": { schema: bookSessionsBodySchema } } } },
  responses: {
    201: { description: "Both sessions created", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/sessions/students/{studentId}",
  tags: ["Sessions"],
  summary: "List a student's sessions (dashboard cards)",
  request: { params: sessionStudentIdParamsSchema },
  responses: {
    200: { description: "List of sessions", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/sessions/students/{studentId}/restart",
  tags: ["Sessions"],
  summary: "Option B: cancel both sessions together and clear the way to rebook via booking-options/book, before Session 1 has started.",
  request: { params: sessionStudentIdParamsSchema },
  responses: {
    200: { description: "Both sessions cancelled", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/sessions/students/{studentId}/detach",
  tags: ["Sessions"],
  summary: "Admin: detach a student from their counsellor — cancels both sessions (even after Session 1 has started/completed), frees the slots, and rolls the student back to ASSESSMENT_COMPLETED so both can be reassigned. 409 once Session 2 is completed.",
  request: { params: sessionStudentIdParamsSchema },
  responses: {
    200: { description: "Both sessions cancelled", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/sessions/counsellors/{counsellorId}",
  tags: ["Sessions"],
  summary: "List a counsellor's sessions (dashboard), optionally filtered by status",
  request: { params: counsellorIdParamsSchema, query: counsellorSessionsQuerySchema },
  responses: {
    200: { description: "List of sessions", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/sessions/counsellors/{counsellorId}/my-students",
  tags: ["Sessions"],
  summary: "\"My Students\" — a counsellor's roster across every project they're assigned to, with form/assessment/session status",
  request: { params: counsellorIdParamsSchema, query: counsellorMyStudentsQuerySchema },
  responses: {
    200: { description: "List of students with status summary", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/sessions",
  tags: ["Sessions"],
  summary: "Admin manual session creation, for edge cases outside self-service booking (bypasses the slot inventory)",
  request: { body: { content: { "application/json": { schema: createSessionBodySchema } } } },
  responses: {
    201: { description: "Session created", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/sessions",
  tags: ["Sessions"],
  summary: "Admin oversight: list/filter all sessions (project/student/counsellor/status/date range)",
  request: { query: listSessionsQuerySchema },
  responses: {
    200: { description: "List of sessions", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/sessions/{id}",
  tags: ["Sessions"],
  summary: "Get a session by id",
  request: { params: sessionIdParamsSchema },
  responses: {
    200: { description: "Session", content: { "application/json": { schema: genericObjectSchema } } },
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/sessions/{id}/join",
  tags: ["Sessions"],
  summary: "Record a Join Now click and reveal the meeting link (always the assigned counsellor's Counsellor.meetingLink — no per-session link). Window: T-minus-10-minutes through the session's endTime.",
  request: { params: sessionIdParamsSchema, body: { content: { "application/json": { schema: joinSessionBodySchema } } } },
  responses: {
    200: { description: "Session + meetingLink", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/sessions/{id}/complete",
  tags: ["Sessions"],
  summary: "Mark a session COMPLETED (the \"Session Completed\" button). Advances workflowStatus to SESSION_1_COMPLETED / SESSION_2_COMPLETED.",
  request: { params: sessionIdParamsSchema },
  responses: {
    200: { description: "Updated session", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/v1/sessions/{id}/notes",
  tags: ["Sessions"],
  summary: "Counsellor adds/updates session notes (independent of the scheduling flow)",
  request: { params: sessionIdParamsSchema, body: { content: { "application/json": { schema: setNotesBodySchema } } } },
  responses: {
    200: { description: "Updated session", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/sessions/{id}/reschedule",
  tags: ["Sessions"],
  summary: "Reschedule to a new date/time for the same (already-locked) counsellor. Student-initiated reschedules are blocked within 24h of the session.",
  request: { params: sessionIdParamsSchema, body: { content: { "application/json": { schema: rescheduleSessionBodySchema } } } },
  responses: {
    200: { description: "Updated session", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/sessions/{id}/cancel",
  tags: ["Sessions"],
  summary: "Cancel a session and release its slot back to OPEN",
  request: { params: sessionIdParamsSchema, body: { content: { "application/json": { schema: cancelSessionBodySchema } } } },
  responses: {
    200: { description: "Cancelled session", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/sessions/{id}/no-show",
  tags: ["Sessions"],
  summary: "Staff. Mark a party as having missed the session (party: STUDENT|COUNSELLOR), at or after startTime. STUDENT alerts Admin only; COUNSELLOR alerts Admin and immediately emails the student an apology + reschedule prompt, no Admin gate. Idempotent per party.",
  request: { params: sessionIdParamsSchema, body: { content: { "application/json": { schema: markNoShowBodySchema } } } },
  responses: {
    200: { description: "Updated session", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/sessions/{id}/no-show/reschedule-prompt",
  tags: ["Sessions"],
  summary: "Admin only. Sends the reschedule prompt to the student after a student no-show — this call is the 'Admin permits' step. 400 if the session isn't flagged studentNoShow.",
  request: { params: sessionIdParamsSchema },
  responses: {
    202: { description: "Reschedule prompt sent", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/sessions/{id}/send-day-reminder",
  tags: ["Sessions"],
  summary: "Manually trigger the same-day reminder email to student + parent (no scheduler/cron exists yet — same gap as the Email module)",
  request: { params: sessionIdParamsSchema, body: { content: { "application/json": { schema: sendDayReminderBodySchema } } } },
  responses: {
    202: { description: "Reminder sent", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

// --- Email ---

registry.registerPath({
  method: "get",
  path: "/api/v1/email/templates",
  tags: ["Email"],
  summary: "List available email template keys",
  responses: {
    200: { description: "Template keys", content: { "application/json": { schema: genericObjectSchema } } },
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/email/send",
  tags: ["Email"],
  summary: "Render a template with merge data and send it via the configured email provider",
  request: { body: { content: { "application/json": { schema: sendTemplateEmailBodySchema } } } },
  responses: {
    202: { description: "Email accepted by the provider", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

// --- App Admins (SUPER_ADMIN only) ---

registry.registerPath({
  method: "post",
  path: "/api/v1/admins",
  tags: ["Admins"],
  summary: "Create an App Admin (User with role ADMIN or VIEW_ONLY_ADMIN) + temp password. SUPER_ADMIN only.",
  request: { body: { content: { "application/json": { schema: createAdminSchema } } } },
  responses: {
    201: { description: "Admin created (+ tempPassword)", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/admins",
  tags: ["Admins"],
  summary: "List App Admins (ADMIN + VIEW_ONLY_ADMIN), each with lastLoginAt (null until first login) for the \"Last Active\" column. Query: role?. SUPER_ADMIN only.",
  request: { query: listAdminsQuerySchema },
  responses: {
    200: { description: "List of app admins", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/admins/{id}",
  tags: ["Admins"],
  summary: "Get an App Admin by id (404 for non-admin users). SUPER_ADMIN only.",
  request: { params: adminIdParamsSchema },
  responses: {
    200: { description: "App admin", content: { "application/json": { schema: genericObjectSchema } } },
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/v1/admins/{id}",
  tags: ["Admins"],
  summary: "Update an App Admin: firstName?/lastName?/role?/isActive?. `role` flips ADMIN <-> VIEW_ONLY_ADMIN (the view-only toggle). SUPER_ADMIN only.",
  request: { params: adminIdParamsSchema, body: { content: { "application/json": { schema: updateAdminSchema } } } },
  responses: {
    200: { description: "Updated app admin", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/admins/{id}/regenerate-password",
  tags: ["Admins"],
  summary: "Mint a fresh temporary password for an App Admin — returns { admin, tempPassword } once (plaintext never stored) and sets mustChangePassword. 404 for a non-admin id. SUPER_ADMIN only.",
  request: { params: adminIdParamsSchema },
  responses: {
    200: { description: "New temp password minted (+ tempPassword)", content: { "application/json": { schema: genericObjectSchema } } },
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/v1/admins/{id}",
  tags: ["Admins"],
  summary: "Delete an App Admin. SUPER_ADMIN only.",
  request: { params: adminIdParamsSchema },
  responses: {
    204: { description: "Deleted" },
    404: errorResponses[404],
  },
});

// --- Counsellors ---

registry.registerPath({
  method: "post",
  path: "/api/v1/counsellors",
  tags: ["Counsellors"],
  summary: "Create a counsellor (creates a linked User with role COUNSELLOR + temp password). counsellorCode is admin-supplied (e.g. C0001). Optionally assign to projects. Admin only.",
  request: { body: { content: { "application/json": { schema: createCounsellorSchema } } } },
  responses: {
    201: { description: "Counsellor created (+ tempPassword)", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/counsellors",
  tags: ["Counsellors"],
  summary: "List counsellors (with user, assigned projects). Each projects[] entry carries totalAllotted (slots in that project, any status), session1Balance and session2Balance (SESSION_1/SESSION_2 sessions for that project's students still SCHEDULED/RESCHEDULED). Staff.",
  request: { query: listCounsellorsQuerySchema },
  responses: {
    200: { description: "List of counsellors", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/counsellors/me",
  tags: ["Counsellors"],
  summary: "Counsellor self-service: the logged-in counsellor's own record (id, counsellorCode, assigned projects). The entry point for every counsellor-facing page that needs the Counsellor id (sessions, feedback score, my-students). 404 for a non-counsellor account.",
  responses: {
    200: { description: "The caller's own counsellor record", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/counsellors/{id}",
  tags: ["Counsellors"],
  summary: "Get a counsellor by id (projects[] carries the same totalAllotted/session1Balance/session2Balance counts as the list). Staff.",
  request: { params: counsellorCrudIdParamsSchema },
  responses: {
    200: { description: "Counsellor", content: { "application/json": { schema: genericObjectSchema } } },
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/v1/counsellors/{id}",
  tags: ["Counsellors"],
  summary: "Update a counsellor (firstName/lastName/mobile/isActive). Admin only.",
  request: { params: counsellorCrudIdParamsSchema, body: { content: { "application/json": { schema: updateCounsellorSchema } } } },
  responses: {
    200: { description: "Updated counsellor", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/v1/counsellors/{id}",
  tags: ["Counsellors"],
  summary: "Delete a counsellor (409 if they have sessions — deactivate with isActive:false instead). Admin only.",
  request: { params: counsellorCrudIdParamsSchema },
  responses: {
    204: { description: "Deleted" },
    409: errorResponses[409],
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/counsellors/{id}/projects",
  tags: ["Counsellors"],
  summary: "Assign a counsellor to a project (ProjectCounsellor). Admin only.",
  request: { params: counsellorCrudIdParamsSchema, body: { content: { "application/json": { schema: assignProjectBodySchema } } } },
  responses: {
    200: { description: "Updated counsellor", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/v1/counsellors/{id}/projects/{projectId}",
  tags: ["Counsellors"],
  summary: "Unassign a counsellor from a project. Admin only.",
  request: { params: counsellorProjectParamsSchema },
  responses: {
    200: { description: "Updated counsellor", content: { "application/json": { schema: genericObjectSchema } } },
    404: errorResponses[404],
  },
});

// --- Projects ---

registry.registerPath({
  method: "post",
  path: "/api/v1/projects",
  tags: ["Projects"],
  summary: "Create a project (a project is the institute — carries name/address/contact directly). code is admin-supplied (e.g. P0001). Admin only.",
  request: { body: { content: { "application/json": { schema: createProjectSchema } } } },
  responses: {
    201: { description: "Project created", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/projects/wizard",
  tags: ["Projects"],
  summary: "Combined 'Finish' call for the create-project wizard: creates the project, onboards its student roster, and imports its counsellor-availability sheet (matching/creating counsellors by counsellorCode) in one transaction. The project's own fields are still all-or-nothing (409 on conflict); a conflicting student row or counsellor slot is skipped rather than failing the call — see docs/api-list.md. Admin only.",
  request: { body: { content: { "application/json": { schema: createProjectWizardSchema } } } },
  responses: {
    201: { description: "{ project, studentsCreated, studentsSkipped, counsellorsAssigned, slotsImported, slotsSkipped }", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/projects",
  tags: ["Projects"],
  summary: "List projects (with counts + hasFlaggedStudent). Staff. A COUNSELLOR sees only their projects (assigned via ProjectCounsellor, or where they have a session with a student), and hasFlaggedStudent then counts only their own students; _count stays project-wide.",
  request: { query: listProjectsQuerySchema },
  responses: {
    200: { description: "List of projects", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/projects/{id}",
  tags: ["Projects"],
  summary: "Get a project by id. Staff. A COUNSELLOR gets 404 for a project that isn't theirs (not assigned and no session with any of its students).",
  request: { params: projectIdParamsSchema },
  responses: {
    200: { description: "Project", content: { "application/json": { schema: genericObjectSchema } } },
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/v1/projects/{id}",
  tags: ["Projects"],
  summary: "Update a project (name/dates/status — status:CLOSED is the soft-close). Admin only.",
  request: { params: projectIdParamsSchema, body: { content: { "application/json": { schema: updateProjectSchema } } } },
  responses: {
    200: { description: "Updated project", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/v1/projects/{id}",
  tags: ["Projects"],
  summary: "Soft-delete a project (status → DELETED, reversible — data preserved). Admin only.",
  request: { params: projectIdParamsSchema },
  responses: {
    200: { description: "The soft-deleted project (status DELETED)", content: { "application/json": { schema: genericObjectSchema } } },
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/v1/projects/{id}/purge",
  tags: ["Projects"],
  summary:
    "Hard-delete a project and everything scoped to it (students, their User accounts, " +
    "sessions, counsellor slots, form/assessment/chart/report data, ProjectCounsellor " +
    "links) in one transaction — irreversible. Assigned Counsellor records and their User " +
    "accounts are untouched. Only allowed once the project is CLOSED (or already " +
    "soft-deleted). Admin only.",
  request: { params: projectIdParamsSchema },
  responses: {
    204: { description: "Project and all scoped data permanently deleted" },
    400: errorResponses[400],
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/v1/projects/{id}/restore",
  tags: ["Projects"],
  summary: "Restore a soft-deleted project back to ACTIVE. Admin only.",
  request: { params: projectIdParamsSchema },
  responses: {
    200: { description: "The restored project (status ACTIVE)", content: { "application/json": { schema: genericObjectSchema } } },
    404: errorResponses[404],
  },
});

// --- Career Library (writes) ---

registry.registerPath({
  method: "post",
  path: "/api/v1/career-library",
  tags: ["Career Library"],
  summary:
    "Create a career library entry. Staff — an admin's is added to the library as submitted " +
    "(DRAFT by default; publish by setting ACTIVE), while a counsellor's is staged as a " +
    "CareerLibraryEntryProposal (see GET/approve/reject /career-library/proposals) and never " +
    "touches this table until an admin approves it. Pass studentId when adding a job role " +
    "from a student's Counsellor Chart — the student's project is derived server-side and " +
    "stamped on too, so the chart can re-list it later via studentId on this list and the " +
    "proposals list.",
  request: { body: { content: { "application/json": { schema: createCareerEntrySchema } } } },
  responses: {
    201: { description: "Entry created", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/v1/career-library/{id}",
  tags: ["Career Library"],
  summary:
    "Update a career library entry (incl. status publish/unpublish). Admin only. Omitting a scalar leaves it unchanged; sending null clears it (nullable columns only — empty strings are rejected).",
  request: { params: careerLibraryIdParamsSchema, body: { content: { "application/json": { schema: updateCareerEntrySchema } } } },
  responses: {
    200: { description: "Updated entry", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/v1/career-library/{id}",
  tags: ["Career Library"],
  summary: "Delete a career library entry. Admin only.",
  request: { params: careerLibraryIdParamsSchema },
  responses: {
    204: { description: "Deleted" },
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/career-library/proposals",
  tags: ["Career Library"],
  summary:
    "List counsellor-submitted job role proposals awaiting review. Staff. An admin sees " +
    "everyone's (the review queue); a counsellor always sees only their own, regardless of " +
    "the studentId filter. Pass studentId to scope to one Counsellor Chart, e.g. to re-list " +
    "'job roles I already added here' when reopening a chart.",
  request: { query: listCareerEntryProposalsQuerySchema },
  responses: {
    200: { description: "Paginated proposals", content: { "application/json": { schema: genericObjectSchema } } },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/career-library/proposals/{id}",
  tags: ["Career Library"],
  summary: "Get a job role proposal by id, with its linked exam/course/institution/education entries resolved. Staff.",
  request: { params: careerLibraryIdParamsSchema },
  responses: {
    200: { description: "Proposal", content: { "application/json": { schema: genericObjectSchema } } },
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/v1/career-library/proposals/{id}",
  tags: ["Career Library"],
  summary:
    "Edit a still-pending job role proposal. The counsellor who submitted it may edit their " +
    "own; an admin may edit any of them. 403 for any other counsellor.",
  request: { params: careerLibraryIdParamsSchema, body: { content: { "application/json": { schema: updateCareerEntryProposalSchema } } } },
  responses: {
    200: { description: "Updated proposal", content: { "application/json": { schema: genericObjectSchema } } },
    403: { description: "Not the proposal's submitter", content: { "application/json": { schema: errorResponseSchema } } },
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/career-library/proposals/{id}/approve",
  tags: ["Career Library"],
  summary:
    "Approve a counsellor-submitted job role proposal (admin). Copies it into a new career_library_entries row (status ACTIVE) and deletes the proposal.",
  request: { params: careerLibraryIdParamsSchema },
  responses: {
    200: { description: "The newly created entry", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/career-library/proposals/{id}/reject",
  tags: ["Career Library"],
  summary: "Reject a job role proposal (admin). Deletes it permanently — nothing is kept.",
  request: { params: careerLibraryIdParamsSchema },
  responses: {
    200: { description: "Rejected and deleted", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

// --- Career Library (dropdown lookups for select-or-add) ---

registry.registerPath({
  method: "get",
  path: "/api/v1/career-library/entrance-exams",
  tags: ["Career Library"],
  summary:
    "Typeahead list of canonical entrance exams (for the select-or-add dropdown). Pass domainId to scope to exams already used by job roles in that domain. Any authenticated user.",
  request: { query: listEntranceExamsQuerySchema },
  responses: {
    200: { description: "Entrance exams", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/career-library/institutions",
  tags: ["Career Library"],
  summary:
    "Typeahead list of canonical institutions/colleges (for the select-or-add dropdown). Pass domainId to scope to institutions already used by job roles in that domain. Any authenticated user.",
  request: { query: listInstitutionsQuerySchema },
  responses: {
    200: { description: "Institutions", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/career-library/courses",
  tags: ["Career Library"],
  summary:
    "Typeahead list of canonical courses (for the select-or-add dropdown). Pass domainId to scope to courses already used by job roles in that domain. Any authenticated user.",
  request: { query: listCoursesQuerySchema },
  responses: {
    200: { description: "Courses", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
  },
});

// --- Career Library (reference data: counsellor proposes, admin reviews) ---

registry.registerPath({
  method: "post",
  path: "/api/v1/career-library/entrance-exams",
  tags: ["Career Library"],
  summary:
    "Propose a canonical entrance exam. Staff. A counsellor's submission lands DRAFT and stays out of the pickers until approved; an admin's is ACTIVE immediately. An existing row is reused and blank-filled rather than duplicated.",
  request: { body: { content: { "application/json": { schema: submitEntranceExamSchema } } } },
  responses: { 201: { description: "Submitted entrance exam", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/career-library/entrance-exams/{id}/approve",
  tags: ["Career Library"],
  summary: "Publish a DRAFT entrance exam (admin). 409 if it is already active.",
  request: { params: lookupIdParamsSchema },
  responses: { 200: { description: "Approved entrance exam", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/career-library/entrance-exams/{id}/reject",
  tags: ["Career Library"],
  summary: "Reject a DRAFT entrance exam (admin) — hard delete. 409 if active, or linked to a job role.",
  request: { params: lookupIdParamsSchema },
  responses: { 200: { description: "Rejected entrance exam", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});

registry.registerPath({
  method: "patch",
  path: "/api/v1/career-library/entrance-exams/{id}",
  tags: ["Career Library"],
  summary:
    "Directly edit a canonical entrance exam row (admin) — e.g. fixing a value entered wrong via the inline \"add new\". All fields optional; omit to leave unchanged. 409 on a name+level clash with another row, 404 if missing.",
  request: { params: lookupIdParamsSchema, body: { content: { "application/json": { schema: updateEntranceExamSchema } } } },
  responses: { 200: { description: "Updated entrance exam", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});
registry.registerPath({
  method: "post",
  path: "/api/v1/career-library/courses",
  tags: ["Career Library"],
  summary:
    "Propose a canonical course. Staff. A counsellor's submission lands DRAFT and stays out of the pickers until approved; an admin's is ACTIVE immediately. An existing row is reused and blank-filled rather than duplicated.",
  request: { body: { content: { "application/json": { schema: submitCourseSchema } } } },
  responses: { 201: { description: "Submitted course", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/career-library/courses/{id}/approve",
  tags: ["Career Library"],
  summary: "Publish a DRAFT course (admin). 409 if it is already active.",
  request: { params: lookupIdParamsSchema },
  responses: { 200: { description: "Approved course", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/career-library/courses/{id}/reject",
  tags: ["Career Library"],
  summary: "Reject a DRAFT course (admin) — hard delete. 409 if active, or linked to a job role.",
  request: { params: lookupIdParamsSchema },
  responses: { 200: { description: "Rejected course", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});

registry.registerPath({
  method: "patch",
  path: "/api/v1/career-library/courses/{id}",
  tags: ["Career Library"],
  summary:
    "Directly edit a canonical course row (admin) — e.g. fixing a value entered wrong via the inline \"add new\". All fields optional; omit to leave unchanged. 409 on a name+level clash with another row, 404 if missing.",
  request: { params: lookupIdParamsSchema, body: { content: { "application/json": { schema: updateCourseSchema } } } },
  responses: { 200: { description: "Updated course", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});
registry.registerPath({
  method: "post",
  path: "/api/v1/career-library/institutions",
  tags: ["Career Library"],
  summary:
    "Propose a canonical institution. Staff. A counsellor's submission lands DRAFT and stays out of the pickers until approved; an admin's is ACTIVE immediately. An existing row is reused and blank-filled rather than duplicated.",
  request: { body: { content: { "application/json": { schema: submitInstitutionSchema } } } },
  responses: { 201: { description: "Submitted institution", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/career-library/institutions/{id}/approve",
  tags: ["Career Library"],
  summary: "Publish a DRAFT institution (admin). 409 if it is already active.",
  request: { params: lookupIdParamsSchema },
  responses: { 200: { description: "Approved institution", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/career-library/institutions/{id}/reject",
  tags: ["Career Library"],
  summary: "Reject a DRAFT institution (admin) — hard delete. 409 if active, or linked to a job role.",
  request: { params: lookupIdParamsSchema },
  responses: { 200: { description: "Rejected institution", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});

registry.registerPath({
  method: "patch",
  path: "/api/v1/career-library/institutions/{id}",
  tags: ["Career Library"],
  summary:
    "Directly edit a canonical institution row (admin) — e.g. fixing a value entered wrong via the inline \"add new\". All fields optional; omit to leave unchanged. 409 on a name clash with another row, 404 if missing.",
  request: { params: lookupIdParamsSchema, body: { content: { "application/json": { schema: updateInstitutionSchema } } } },
  responses: { 200: { description: "Updated institution", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});

// --- Assessment (score preview) ---

registry.registerPath({
  method: "post",
  path: "/api/v1/assessment/score-preview",
  tags: ["Assessment"],
  summary: "Dev/QA: run the scoring engine over ad-hoc answers (no student/attempt/persistence). Staff.",
  request: { body: { content: { "application/json": { schema: previewScoreBodySchema } } } },
  responses: {
    200: { description: "Computed report", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

// --- Cohorts ---

registry.registerPath({
  method: "get",
  path: "/api/v1/cohorts",
  tags: ["Cohorts"],
  summary: "List active cohorts (read-only lookup for dropdowns, e.g. project creation). Staff.",
  responses: {
    200: { description: "Active cohorts, in display order", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
  },
});

// --- Languages ---

registry.registerPath({
  method: "get",
  path: "/api/v1/languages",
  tags: ["Languages"],
  summary: "List active languages (read-only lookup for the project-creation dropdown). Staff.",
  responses: {
    200: { description: "Active languages, in display order (English is the default)", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
  },
});

// --- SCRI Band Guidance ---

registry.registerPath({
  method: "get",
  path: "/api/v1/scri-band-guidance",
  tags: ["SCRI Band Guidance"],
  summary:
    "List the 4 SCRI band guidance rows (score range, label, meaning, student/parent tips). Static reference data, not scoped to a student — any logged-in role.",
  responses: {
    200: { description: "The 4 SCRI bands, in order", content: { "application/json": { schema: z.object({ data: z.array(genericObjectSchema) }) } } },
  },
});

// --- Reports ---

registry.registerPath({
  method: "get",
  path: "/api/v1/reports/students/{studentId}/assessment",
  tags: ["Reports"],
  summary: "Full student assessment report as structured JSON (student sees own; staff any). 404 until the assessment is completed. A COUNSELLOR login is limited to students it has a session with (404 otherwise).",
  request: { params: reportStudentParamsSchema },
  responses: {
    200: { description: "Assembled report", content: { "application/json": { schema: genericObjectSchema } } },
    404: errorResponses[404],
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/reports/students/{studentId}/summary",
  tags: ["Reports"],
  summary: "Student-dashboard summary of the report: championProfile, topIndustries, topCareers (top-6 career cards), topStreams, topGraduationPathways, finalized/accepted status. Same data as the full report, but a student fetching it never closes the case. Returns available:false with empty sections (not 404) before the assessment is scored. Student (own only) or staff. A COUNSELLOR login is limited to students it has a session with (404 otherwise).",
  request: { params: reportStudentParamsSchema },
  responses: {
    200: { description: "Report summary", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/reports/students/{studentId}/accept",
  tags: ["Reports"],
  summary: "Student/parent accepts the finalized report. Idempotent; 400 until the counsellor's chart is finalized. Backed by the same acceptance stamp as POST /counsellor-chart/students/{studentId}/accept.",
  request: { params: reportStudentParamsSchema },
  responses: {
    200: { description: "{ acceptedAt }", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

// --- Counsellor Chart ---

const chartTag = ["Counsellor Chart"];

registry.registerPath({
  method: "get",
  path: "/api/v1/counsellor-chart/students/{studentId}",
  tags: chartTag,
  summary: "Assemble a student's full counsellor chart (profile + both pre-counselling forms + assessment result + flagged mirror pairs + saved counsellor content). Staff. A COUNSELLOR login is limited to students it has a session with (404 otherwise).",
  request: { params: chartStudentIdParamsSchema },
  responses: {
    200: { description: "Assembled chart", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "put",
  path: "/api/v1/counsellor-chart/students/{studentId}",
  tags: chartTag,
  summary: "Partial save of counsellor-authored chart content (recomputes the SCRI band). Saving real content advances the workflow to COUNSELLOR_FEEDBACK_REPORT. Staff. A COUNSELLOR login is limited to students it has a session with (404 otherwise).",
  request: {
    params: chartStudentIdParamsSchema,
    body: { content: { "application/json": { schema: putCounsellorChartBodySchema } } },
  },
  responses: {
    200: { description: "Updated chart", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/counsellor-chart/students/{studentId}/finalize",
  tags: chartTag,
  summary: "Finalize the chart — stamps finalizedAt and advances the workflow to COUNSELLOR_FEEDBACK. Idempotent; 400 on an empty chart. Staff. A COUNSELLOR login is limited to students it has a session with (404 otherwise).",
  request: {
    params: chartStudentIdParamsSchema,
    body: { content: { "application/json": { schema: finalizeCounsellorChartBodySchema } } },
  },
  responses: {
    200: { description: "Finalized chart", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/counsellor-chart/students/{studentId}/mirror-pair-amendments",
  tags: chartTag,
  summary: "Amend a flagged mirror-pair answer (student's original is preserved) and re-score the attempt. Staff. A COUNSELLOR login is limited to students it has a session with (404 otherwise).",
  request: {
    params: chartStudentIdParamsSchema,
    body: { content: { "application/json": { schema: amendmentBodySchema } } },
  },
  responses: {
    200: { description: "Recomputed AssessmentResult", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/v1/counsellor-chart/students/{studentId}/mirror-pair-amendments/{questionCode}",
  tags: chartTag,
  summary: "Revert an amendment to the student's original answer, then re-score. Staff. A COUNSELLOR login is limited to students it has a session with (404 otherwise).",
  request: { params: amendmentParamsSchema },
  responses: {
    200: { description: "Recomputed AssessmentResult", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/counsellor-chart/manual-entries",
  tags: chartTag,
  summary: "Flat list of every free-text (Manual Entry) row a counsellor has added across the 6 Career Direction tables, across all students. Super Admin.",
  responses: {
    200: { description: "Manual entry rows", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/v1/counsellor-chart/manual-entries/{id}",
  tags: chartTag,
  summary: "Remove one manual-entry row from whichever student's chart and table array holds it. Super Admin.",
  request: { params: manualEntryIdParamsSchema },
  responses: {
    204: { description: "Deleted" },
    ...errorResponses,
  },
});

// --- Feedback ---

registry.registerPath({
  method: "get",
  path: "/api/v1/feedback/students/{studentId}/score",
  tags: ["Feedback"],
  summary: "Counsellor Satisfaction Final Score % for one student. Returns { complete: false, missingForms } when the student/parent pair is incomplete. Staff.",
  request: { params: feedbackStudentIdParamsSchema },
  responses: {
    200: { description: "Feedback score", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/feedback/counsellors/{counsellorId}/score",
  tags: ["Feedback"],
  summary: "A counsellor's Overall Score % — the average of their students' complete-pair Final Scores, with Performance Band and incentive. Staff.",
  request: { params: feedbackCounsellorIdParamsSchema },
  responses: {
    200: { description: "Counsellor feedback score", content: { "application/json": { schema: genericObjectSchema } } },
    ...errorResponses,
  },
});

// --- Career Taxonomy (Cluster → Industry → Domain) ---

const taxTag = ["Career Taxonomy"];
const taxListResponses = {
  200: { description: "Taxonomy nodes", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
  400: errorResponses[400],
};

registry.registerPath({
  method: "get",
  path: "/api/v1/career-taxonomy/tree",
  tags: taxTag,
  summary: "Full live hierarchy (clusters → industries → domains) for the cascading picker. Any authenticated user.",
  responses: { 200: { description: "Taxonomy tree", content: { "application/json": { schema: z.array(genericObjectSchema) } } } },
});

// Clusters
registry.registerPath({
  method: "get",
  path: "/api/v1/career-taxonomy/clusters",
  tags: taxTag,
  summary: "List clusters (live only; ?includeDeleted=true for soft-deleted). Any authenticated user.",
  request: { query: listClustersQuerySchema },
  responses: taxListResponses,
});
registry.registerPath({
  method: "post",
  path: "/api/v1/career-taxonomy/clusters",
  tags: taxTag,
  summary: "Create a cluster (admin). 409 if a live cluster already has the name.",
  request: { body: { content: { "application/json": { schema: createClusterSchema } } } },
  responses: { 201: { description: "Created cluster", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});
registry.registerPath({
  method: "patch",
  path: "/api/v1/career-taxonomy/clusters/{id}",
  tags: taxTag,
  summary: "Rename a cluster (admin). 409 on name clash.",
  request: { params: taxonomyIdParamsSchema, body: { content: { "application/json": { schema: updateClusterSchema } } } },
  responses: { 200: { description: "Updated cluster", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});
registry.registerPath({
  method: "delete",
  path: "/api/v1/career-taxonomy/clusters/{id}",
  tags: taxTag,
  summary: "Soft-delete a cluster (admin). Hidden from pickers; existing job roles still resolve.",
  request: { params: taxonomyIdParamsSchema },
  responses: { 200: { description: "Soft-deleted cluster", content: { "application/json": { schema: genericObjectSchema } } }, 404: errorResponses[404] },
});
registry.registerPath({
  method: "post",
  path: "/api/v1/career-taxonomy/clusters/{id}/restore",
  tags: taxTag,
  summary: "Restore a soft-deleted cluster (admin). 409 if a live cluster now holds the name.",
  request: { params: taxonomyIdParamsSchema },
  responses: { 200: { description: "Restored cluster", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});

// Industries
registry.registerPath({
  method: "get",
  path: "/api/v1/career-taxonomy/industries",
  tags: taxTag,
  summary: "List industries (?clusterId to scope; ?includeDeleted=true). Any authenticated user.",
  request: { query: listIndustriesQuerySchema },
  responses: taxListResponses,
});
registry.registerPath({
  method: "post",
  path: "/api/v1/career-taxonomy/industries",
  tags: taxTag,
  summary: "Create an industry under a cluster (admin). 409 on duplicate name within the cluster.",
  request: { body: { content: { "application/json": { schema: createIndustrySchema } } } },
  responses: { 201: { description: "Created industry", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});
registry.registerPath({
  method: "patch",
  path: "/api/v1/career-taxonomy/industries/{id}",
  tags: taxTag,
  summary: "Rename or re-parent an industry (admin). 409 on name clash within the target cluster.",
  request: { params: taxonomyIdParamsSchema, body: { content: { "application/json": { schema: updateIndustrySchema } } } },
  responses: { 200: { description: "Updated industry", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});
registry.registerPath({
  method: "delete",
  path: "/api/v1/career-taxonomy/industries/{id}",
  tags: taxTag,
  summary: "Soft-delete an industry (admin).",
  request: { params: taxonomyIdParamsSchema },
  responses: { 200: { description: "Soft-deleted industry", content: { "application/json": { schema: genericObjectSchema } } }, 404: errorResponses[404] },
});
registry.registerPath({
  method: "post",
  path: "/api/v1/career-taxonomy/industries/{id}/restore",
  tags: taxTag,
  summary: "Restore a soft-deleted industry (admin). 409 on name clash.",
  request: { params: taxonomyIdParamsSchema },
  responses: { 200: { description: "Restored industry", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});

// Domains
registry.registerPath({
  method: "get",
  path: "/api/v1/career-taxonomy/domains",
  tags: taxTag,
  summary: "List domains (?industryId to scope; ?includeDeleted=true). Any authenticated user.",
  request: { query: listDomainsQuerySchema },
  responses: taxListResponses,
});
registry.registerPath({
  method: "post",
  path: "/api/v1/career-taxonomy/domains",
  tags: taxTag,
  summary: "Create a domain under an industry (admin). 409 on duplicate name within the industry.",
  request: { body: { content: { "application/json": { schema: createDomainSchema } } } },
  responses: { 201: { description: "Created domain", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});
registry.registerPath({
  method: "patch",
  path: "/api/v1/career-taxonomy/domains/{id}",
  tags: taxTag,
  summary: "Rename or re-parent a domain (admin). 409 on name clash within the target industry.",
  request: { params: taxonomyIdParamsSchema, body: { content: { "application/json": { schema: updateDomainSchema } } } },
  responses: { 200: { description: "Updated domain", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});
registry.registerPath({
  method: "delete",
  path: "/api/v1/career-taxonomy/domains/{id}",
  tags: taxTag,
  summary: "Soft-delete a domain (admin).",
  request: { params: taxonomyIdParamsSchema },
  responses: { 200: { description: "Soft-deleted domain", content: { "application/json": { schema: genericObjectSchema } } }, 404: errorResponses[404] },
});
registry.registerPath({
  method: "post",
  path: "/api/v1/career-taxonomy/domains/{id}/restore",
  tags: taxTag,
  summary: "Restore a soft-deleted domain (admin). 409 on name clash.",
  request: { params: taxonomyIdParamsSchema },
  responses: { 200: { description: "Restored domain", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});

// Education Path (global canonical lookup, like exams/courses/institutions)
const eduTag = ["Career Library"];
registry.registerPath({
  method: "get",
  path: "/api/v1/career-library/education",
  tags: eduTag,
  summary:
    "List Education Path entries — the qualifications/programmes a job role can be linked to (?search, ?level, ?status=DRAFT|ACTIVE defaulting to ACTIVE; ?domainId scopes to entries already used by roles in that domain). Any authenticated user.",
  request: { query: listEducationEntriesQuerySchema },
  responses: {
    200: { description: "Education path entries", content: { "application/json": { schema: z.array(genericObjectSchema) } } },
    ...errorResponses,
  },
});
registry.registerPath({
  method: "post",
  path: "/api/v1/career-library/education",
  tags: eduTag,
  summary:
    "Add an Education Path entry. Staff — a counsellor's lands DRAFT and stays out of the pickers until an admin publishes it (PATCH status: ACTIVE); an admin's is ACTIVE immediately. 409 if that programme already exists at that level.",
  request: { body: { content: { "application/json": { schema: createEducationEntrySchema } } } },
  responses: { 201: { description: "Created education path entry", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});
registry.registerPath({
  method: "patch",
  path: "/api/v1/career-library/education/{entryId}",
  tags: eduTag,
  summary: "Update an Education Path entry (admin) — including the DRAFT→ACTIVE publish step via status. Send description: null to clear it. 409 on a clash with another entry at that level.",
  request: { params: educationEntryIdParamsSchema, body: { content: { "application/json": { schema: updateEducationEntrySchema } } } },
  responses: { 200: { description: "Updated education path entry", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});
registry.registerPath({
  method: "post",
  path: "/api/v1/career-library/education/{entryId}/approve",
  tags: eduTag,
  summary: "Approve a proposed Education Path entry (admin) — publishes the DRAFT to ACTIVE so it appears in the pickers. 409 if it is already ACTIVE.",
  request: { params: educationEntryIdParamsSchema },
  responses: { 200: { description: "Approved education path entry", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});
registry.registerPath({
  method: "post",
  path: "/api/v1/career-library/education/{entryId}/reject",
  tags: eduTag,
  summary: "Reject a proposed Education Path entry (admin) — deletes it permanently. 409 if it is already ACTIVE, or if job roles still link to it.",
  request: { params: educationEntryIdParamsSchema },
  responses: { 200: { description: "Rejected and deleted", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});
registry.registerPath({
  method: "delete",
  path: "/api/v1/career-library/education/{entryId}",
  tags: eduTag,
  summary: "Delete an Education Path entry (admin). Permanent — the links from every job role using it cascade away.",
  request: { params: educationEntryIdParamsSchema },
  responses: { 200: { description: "Deleted education path entry", content: { "application/json": { schema: genericObjectSchema } } }, 404: errorResponses[404] },
});

// --- Phase 2: Career Library dashboard news, Ask Us, student Career Portfolio ---

const newsTag = ["Career News"];
registry.registerPath({
  method: "get",
  path: "/api/v1/career-news",
  tags: newsTag,
  summary: "Career Library dashboard news feed, newest first. Any authenticated user. Items: { id, heading, description, link, imageUrl, postedAt }.",
  responses: { 200: { description: "News items", content: { "application/json": { schema: z.array(genericObjectSchema) } } } },
});
registry.registerPath({
  method: "post",
  path: "/api/v1/career-news",
  tags: newsTag,
  summary: "Post a news item. Super Admin only. link is optional (null/omitted = none), otherwise http(s); imageUrl is an http(s) URL or a small (~2MB) PNG/JPEG/WebP/GIF base64 data URL (no file storage yet); heading max 140.",
  request: { body: { content: { "application/json": { schema: createCareerNewsSchema } } } },
  responses: { 201: { description: "Created item", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});
registry.registerPath({
  method: "delete",
  path: "/api/v1/career-news/{id}",
  tags: newsTag,
  summary: "Delete a news item. Super Admin only.",
  request: { params: careerNewsIdParamsSchema },
  responses: { 204: { description: "Deleted" }, 404: errorResponses[404] },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/ask-us",
  tags: ["Ask Us"],
  summary:
    "Submit a career question (students and counsellors). Emails it to the Ask Us inbox (ASK_US_INBOX_EMAIL) with the asker's login email as reply-to and records it. question max 500. 429 after 5 per hour; 502 if the email couldn't be sent (the question is still recorded). Returns { id, submittedAt, replyTo }.",
  request: { body: { content: { "application/json": { schema: askUsBodySchema } } } },
  responses: {
    201: { description: "Sent", content: { "application/json": { schema: genericObjectSchema } } },
    400: errorResponses[400],
    429: { description: "Too many questions", content: { "application/json": { schema: errorResponseSchema } } },
    502: { description: "Email could not be sent", content: { "application/json": { schema: errorResponseSchema } } },
  },
});

const portfolioTag = ["Career Portfolio"];
registry.registerPath({
  method: "get",
  path: "/api/v1/students/me/portfolio",
  tags: portfolioTag,
  summary: "The logged-in student's portfolio: { items: [{ id, category, title, description, tags, date }] (newest first), wishList: [cardKey|\"\", cardKey|\"\"] }. Student only.",
  responses: { 200: { description: "Portfolio", content: { "application/json": { schema: genericObjectSchema } } }, 404: errorResponses[404] },
});
registry.registerPath({
  method: "post",
  path: "/api/v1/students/me/portfolio/items",
  tags: portfolioTag,
  summary: "Add an entry. category: certifications|projects|competitions|skills|activities|achievements; title ≤80; description ≤240; ≤6 unique tags; date YYYY-MM. Max 200 entries. Student only.",
  request: { body: { content: { "application/json": { schema: createPortfolioItemSchema } } } },
  responses: { 201: { description: "Created entry", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});
registry.registerPath({
  method: "patch",
  path: "/api/v1/students/me/portfolio/items/{itemId}",
  tags: portfolioTag,
  summary: "Edit an entry (title/description/tags/date; category is fixed). 404 for another student's entry. Student only.",
  request: { params: portfolioItemParamsSchema, body: { content: { "application/json": { schema: updatePortfolioItemSchema } } } },
  responses: { 200: { description: "Updated entry", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});
registry.registerPath({
  method: "delete",
  path: "/api/v1/students/me/portfolio/items/{itemId}",
  tags: portfolioTag,
  summary: "Delete an entry. 404 for another student's entry. Student only.",
  request: { params: portfolioItemParamsSchema },
  responses: { 204: { description: "Deleted" }, 404: errorResponses[404] },
});
registry.registerPath({
  method: "put",
  path: "/api/v1/students/me/portfolio/wish-list",
  tags: portfolioTag,
  summary: "Replace the two wish-list slots: { wishList: [cardKey, cardKey] }, \"\" = empty slot; the same career can't fill both. cardKey is the career card's `cardKey` from the report summary / report. Student only.",
  request: { body: { content: { "application/json": { schema: wishListBodySchema } } } },
  responses: { 200: { description: "{ wishList }", content: { "application/json": { schema: genericObjectSchema } } }, ...errorResponses },
});

export function generateOpenApiDocument() {
  const generator = new OpenApiGeneratorV3(registry.definitions);
  return generator.generateDocument({
    openapi: "3.0.0",
    info: {
      title: "Counselling Platform API",
      version: "0.1.0",
      description:
        "API for the counselling platform. Most routes require a Bearer access token " +
        "(Authorize button); the public exceptions are auth/login, refresh, logout, " +
        "forgot/reset-password, health, and the parent forms.",
    },
    servers: [{ url: "/" }],
    // Default: every path requires the bearer token, except those that set `security: []`.
    security: [{ bearerAuth: [] }],
  });
}
