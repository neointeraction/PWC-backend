import { Router } from "express";
import { asyncHandler } from "../../common/utils/asyncHandler.js";
import { validate } from "../../common/middlewares/validate.js";
import { authenticate, requireRole } from "../../common/middlewares/auth.js";
import * as askUsController from "./ask-us.controller.js";
import { askUsBodySchema } from "./ask-us.schema.js";

export const askUsRouter = Router();

// "Ask Us" is offered to students and counsellors (the UI's sidebar card). The reply goes
// to the asker's own login email.
askUsRouter.post(
  "/",
  authenticate,
  requireRole("STUDENT", "COUNSELLOR"),
  validate({ body: askUsBodySchema }),
  asyncHandler(askUsController.submitQuestion)
);
