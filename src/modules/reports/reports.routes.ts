import { Router } from "express";
import { asyncHandler } from "../../common/utils/asyncHandler.js";
import { validate } from "../../common/middlewares/validate.js";
import { requireStaff, requireStudent, requireStudentOrStaff } from "../../common/middlewares/auth.js";
import { counsellorOwnsStudentParam, ownStudentParam } from "../../common/middlewares/ownership.js";
import { authenticateReportRead } from "../../common/middlewares/reportPdfAuth.js";
import * as reportsController from "./reports.controller.js";
import { reportStudentParamsSchema } from "./reports.schema.js";

export const reportsRouter = Router();

// The student assessment report — the student sees their own (student-facing deliverable),
// staff see any, and the backend's own headless report-PDF render can too (via a
// report-pdf token instead of a login — see reportPdfAuth.ts). 404 until the student has
// a computed assessment result.
reportsRouter.get(
  "/students/:studentId/assessment",
  validate({ params: reportStudentParamsSchema }),
  authenticateReportRead,
  counsellorOwnsStudentParam,
  asyncHandler(reportsController.getStudentAssessmentReport)
);

// Student dashboard: a compact read-only summary of the report (champion profile, top
// industries/careers/streams/graduation pathways, finalized/accepted status). Unlike the
// full report above, a student fetching this never closes the case, so the dashboard can
// call it on every load. Returns `available: false` (not 404) before the assessment is
// scored. Student (own only) or staff.
reportsRouter.get(
  "/students/:studentId/summary",
  ...requireStudentOrStaff,
  validate({ params: reportStudentParamsSchema }),
  ownStudentParam,
  counsellorOwnsStudentParam,
  asyncHandler(reportsController.getStudentReportSummary)
);

// Staff download of the kREATE Compass report as a PDF file (Project Students →
// "Download Compass"). Rendered on demand by headless Chrome, so it takes a few seconds.
// 404 until the student has a computed assessment result.
reportsRouter.get(
  "/students/:studentId/pdf",
  ...requireStaff,
  validate({ params: reportStudentParamsSchema }),
  counsellorOwnsStudentParam,
  asyncHandler(reportsController.downloadStudentReportPdf)
);

// The student accepts the finalized report — the counsellor's signal that the student has
// actually seen and confirmed it, so this is deliberately student-only, no staff bypass
// (unlike most self-service endpoints): accepting now also locks the counsellor chart from
// further edits (see updateCounsellorChart), so a staff member clicking this on their own
// preview must never be able to trigger it. 404 if no assessment result yet, 400 if the
// chart isn't finalized yet. Idempotent. Backed by the same CounsellorChart.acceptedAt as
// the counsellor-chart module's own /accept endpoint (see reports.service.ts).
reportsRouter.post(
  "/students/:studentId/accept",
  ...requireStudent,
  validate({ params: reportStudentParamsSchema }),
  ownStudentParam,
  asyncHandler(reportsController.acceptStudentReport)
);
