import { Router } from "express";
import { asyncHandler } from "../../common/utils/asyncHandler.js";
import { validate } from "../../common/middlewares/validate.js";
import { requireAuth, requireSuperAdmin } from "../../common/middlewares/auth.js";
import * as careerNewsController from "./career-news.controller.js";
import { careerNewsIdParamsSchema, createCareerNewsSchema } from "./career-news.schema.js";

export const careerNewsRouter = Router();

// Career Library dashboard news feed: every logged-in user reads; only the Super Admin
// posts/deletes (same split as the UI's "Add News" / delete buttons).
careerNewsRouter.get("/", ...requireAuth, asyncHandler(careerNewsController.listCareerNews));

careerNewsRouter.post(
  "/",
  ...requireSuperAdmin,
  validate({ body: createCareerNewsSchema }),
  asyncHandler(careerNewsController.createCareerNews)
);

careerNewsRouter.delete(
  "/:id",
  ...requireSuperAdmin,
  validate({ params: careerNewsIdParamsSchema }),
  asyncHandler(careerNewsController.deleteCareerNews)
);
