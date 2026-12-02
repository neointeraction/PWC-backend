import { Router } from "express";
import { asyncHandler } from "../../common/utils/asyncHandler.js";
import { validate } from "../../common/middlewares/validate.js";
import { requireStudent } from "../../common/middlewares/auth.js";
import * as portfolioController from "./portfolio.controller.js";
import {
  createPortfolioItemSchema,
  portfolioItemParamsSchema,
  updatePortfolioItemSchema,
  wishListBodySchema,
} from "./portfolio.schema.js";

// Mounted at /api/v1/students/me/portfolio, BEFORE the students router, so "me" is never
// parsed as a student id. Student-only and always the caller's own portfolio (resolved
// from the token) — no id param to tamper with, so no separate ownership guard.
export const portfolioRouter = Router();

portfolioRouter.get("/", ...requireStudent, asyncHandler(portfolioController.getPortfolio));

portfolioRouter.post(
  "/items",
  ...requireStudent,
  validate({ body: createPortfolioItemSchema }),
  asyncHandler(portfolioController.createItem)
);

portfolioRouter.patch(
  "/items/:itemId",
  ...requireStudent,
  validate({ params: portfolioItemParamsSchema, body: updatePortfolioItemSchema }),
  asyncHandler(portfolioController.updateItem)
);

portfolioRouter.delete(
  "/items/:itemId",
  ...requireStudent,
  validate({ params: portfolioItemParamsSchema }),
  asyncHandler(portfolioController.deleteItem)
);

portfolioRouter.put(
  "/wish-list",
  ...requireStudent,
  validate({ body: wishListBodySchema }),
  asyncHandler(portfolioController.setWishList)
);
