import { Router } from "express";
import { asyncHandler } from "../../common/utils/asyncHandler.js";
import { validate } from "../../common/middlewares/validate.js";
import { requireStaff, requireAdmin, requireStudentOrStaff } from "../../common/middlewares/auth.js";
import { ownCounsellorBody, ownSessionParam, ownStudentParam } from "../../common/middlewares/ownership.js";
import * as sessionsController from "./sessions.controller.js";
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
  slotIdParamsSchema,
  setNotesBodySchema,
  studentIdParamsSchema,
} from "./sessions.schema.js";

export const sessionsRouter = Router();

// Slot inventory. The bulk import is the one-time upload at project creation; add/delete
// maintain it afterward (e.g. a counsellor assigned to the project later needs availability).
sessionsRouter.post("/slots/import", ...requireAdmin, validate({ body: importSlotsBodySchema }), asyncHandler(sessionsController.importSlots));
// Add = admin for any counsellor, or a counsellor for their own availability ("Update My
// Availability") on a project they're assigned to (addSlots checks the assignment).
sessionsRouter.post("/slots", ...requireStaff, validate({ body: addSlotsBodySchema }), ownCounsellorBody, asyncHandler(sessionsController.addSlots));
sessionsRouter.get("/slots", ...requireStaff, validate({ query: listSlotsQuerySchema }), asyncHandler(sessionsController.listSlots));
sessionsRouter.delete("/slots/:id", ...requireAdmin, validate({ params: slotIdParamsSchema }), asyncHandler(sessionsController.deleteSlot));

// Booking (Student self-service, or staff on their behalf)
sessionsRouter.get(
  "/students/:studentId/booking-options",
  ...requireStudentOrStaff,
  validate({ params: studentIdParamsSchema, query: bookingOptionsQuerySchema }),
  ownStudentParam,
  asyncHandler(sessionsController.getBookingOptions)
);
sessionsRouter.post(
  "/students/:studentId/book",
  ...requireStudentOrStaff,
  validate({ params: studentIdParamsSchema, body: bookSessionsBodySchema }),
  ownStudentParam,
  asyncHandler(sessionsController.bookSessions)
);
sessionsRouter.get(
  "/students/:studentId",
  ...requireStudentOrStaff,
  validate({ params: studentIdParamsSchema }),
  ownStudentParam,
  asyncHandler(sessionsController.getStudentSessions)
);

// Dashboard (Counsellor / Admin)
sessionsRouter.get(
  "/counsellors/:counsellorId",
  ...requireStaff,
  validate({ params: counsellorIdParamsSchema, query: counsellorSessionsQuerySchema }),
  asyncHandler(sessionsController.getCounsellorSessions)
);
sessionsRouter.get(
  "/counsellors/:counsellorId/my-students",
  ...requireStaff,
  validate({ params: counsellorIdParamsSchema, query: counsellorMyStudentsQuerySchema }),
  asyncHandler(sessionsController.getCounsellorMyStudents)
);

// Manual creation = admin, or a counsellor assigning a student into one of their own open
// slots (see createSessionManually's counsellor restrictions); oversight list = staff;
// detail = staff, or the session's own student
sessionsRouter.post("/", ...requireStaff, validate({ body: createSessionBodySchema }), ownCounsellorBody, asyncHandler(sessionsController.createSession));
sessionsRouter.get("/", ...requireStaff, validate({ query: listSessionsQuerySchema }), asyncHandler(sessionsController.listSessions));
sessionsRouter.get(
  "/:id",
  ...requireStudentOrStaff,
  validate({ params: sessionIdParamsSchema }),
  ownSessionParam,
  asyncHandler(sessionsController.getSession)
);

// Join / complete / notes. Join is student- or staff-initiated; the rest are
// counsellor/admin actions. No per-session meeting-link route — a session's link is
// always its assigned counsellor's (Counsellor.meetingLink), returned by /join.
sessionsRouter.post(
  "/:id/join",
  ...requireStudentOrStaff,
  validate({ params: sessionIdParamsSchema, body: joinSessionBodySchema }),
  ownSessionParam,
  asyncHandler(sessionsController.joinSession)
);
sessionsRouter.post(
  "/:id/complete",
  ...requireStaff,
  validate({ params: sessionIdParamsSchema }),
  asyncHandler(sessionsController.completeSession)
);
sessionsRouter.patch(
  "/:id/notes",
  ...requireStaff,
  validate({ params: sessionIdParamsSchema, body: setNotesBodySchema }),
  asyncHandler(sessionsController.setNotes)
);

// Reschedule / cancel — student self-service or staff
sessionsRouter.post(
  "/:id/reschedule",
  ...requireStudentOrStaff,
  validate({ params: sessionIdParamsSchema, body: rescheduleSessionBodySchema }),
  ownSessionParam,
  asyncHandler(sessionsController.rescheduleSession)
);
sessionsRouter.post(
  "/:id/cancel",
  ...requireStudentOrStaff,
  validate({ params: sessionIdParamsSchema, body: cancelSessionBodySchema }),
  ownSessionParam,
  asyncHandler(sessionsController.cancelSession)
);

// Restart (Option B) — cancel both sessions and clear the way to rebook via the normal
// booking-options/book flow, before Session 1 has started.
sessionsRouter.post(
  "/students/:studentId/restart",
  ...requireStudentOrStaff,
  validate({ params: studentIdParamsSchema }),
  ownStudentParam,
  asyncHandler(sessionsController.restartStudentSessions)
);

// Detach (admin) — cancel both sessions and roll the student back to booking, even after
// Session 1 has started/completed, so they can be reassigned to a different counsellor.
sessionsRouter.post(
  "/students/:studentId/detach",
  ...requireAdmin,
  validate({ params: studentIdParamsSchema }),
  asyncHandler(sessionsController.detachStudentFromCounsellor)
);

// No-show tracking — a counsellor marks either party from their session screen; the
// reschedule prompt after a student no-show is Admin-only ("once Admin permits").
sessionsRouter.post(
  "/:id/no-show",
  ...requireStaff,
  validate({ params: sessionIdParamsSchema, body: markNoShowBodySchema }),
  asyncHandler(sessionsController.markNoShow)
);
sessionsRouter.post(
  "/:id/no-show/reschedule-prompt",
  ...requireAdmin,
  validate({ params: sessionIdParamsSchema }),
  asyncHandler(sessionsController.sendNoShowReschedulePrompt)
);

// Day-of reminder (manual trigger — no scheduler exists yet)
sessionsRouter.post(
  "/:id/send-day-reminder",
  ...requireStaff,
  validate({ params: sessionIdParamsSchema, body: sendDayReminderBodySchema }),
  asyncHandler(sessionsController.sendDayReminder)
);
