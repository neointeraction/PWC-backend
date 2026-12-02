import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express, type RequestHandler } from "express";
import helmetImport from "helmet";
import { env } from "./config/env.js";

// helmet@8 is a callable middleware factory at runtime, but its `exports` map has no
// `types` condition, so under NodeNext + pnpm its default export can resolve to the
// (non-callable) module namespace on some machines (notably Vercel's build), causing
// `tsc` error TS2349 "has no call signatures". Coerce to the callable signature — this
// only affects the compile-time type; runtime behaviour is unchanged.
const helmet = helmetImport as unknown as (options?: Readonly<Record<string, unknown>>) => RequestHandler;
import { errorHandler, notFoundHandler } from "./common/middlewares/errorHandler.js";
import { blockViewOnlyWrites } from "./common/middlewares/auth.js";
import { rejectNullBytes } from "./common/middlewares/rejectNullBytes.js";
import { healthRouter } from "./modules/health/health.routes.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { studentsRouter } from "./modules/students/students.routes.js";
import { counsellorsRouter } from "./modules/counsellors/counsellors.routes.js";
import { adminsRouter } from "./modules/admins/admins.routes.js";
import { projectsRouter } from "./modules/projects/projects.routes.js";
import { reportsRouter } from "./modules/reports/reports.routes.js";
import { cohortsRouter } from "./modules/cohorts/cohorts.routes.js";
import { languagesRouter } from "./modules/languages/languages.routes.js";
import { formsRouter } from "./modules/forms/forms.routes.js";
import { assessmentRouter } from "./modules/assessment/assessment.routes.js";
import { careerLibraryRouter } from "./modules/career-library/career-library.routes.js";
import { careerTaxonomyRouter } from "./modules/career-taxonomy/career-taxonomy.routes.js";
import { counsellorChartRouter } from "./modules/counsellor-chart/counsellor-chart.routes.js";
import { feedbackRouter } from "./modules/feedback/feedback.routes.js";
import { sessionsRouter } from "./modules/sessions/sessions.routes.js";
import { emailRouter } from "./modules/email/email.routes.js";
import { docsRouter } from "./modules/docs/docs.routes.js";
import { scriBandGuidanceRouter } from "./modules/scri-band-guidance/scri-band-guidance.routes.js";
import { careerNewsRouter } from "./modules/career-news/career-news.routes.js";
import { askUsRouter } from "./modules/ask-us/ask-us.routes.js";
import { portfolioRouter } from "./modules/portfolio/portfolio.routes.js";
import { formatResponseDates } from "./common/middlewares/formatDates.js";

export function createApp(): Express {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
    })
  );
  // Project wizard posts the whole student roster + counsellor slots in one body; the 100kb default rejects ~400+ students.
  app.use(express.json({ limit: "10mb" }));
  app.use(rejectNullBytes);
  app.use(cookieParser());

  // Render user-facing date/time fields in a generic display format ("01 Aug 2026",
  // "01 Aug 2026 14:30" IST) across all responses. See formatDates.ts for the field list.
  app.use(formatResponseDates());

  app.use("/health", healthRouter);
  app.use("/api/v1/auth", authRouter);

  // View-only enforcement: from here down, a VIEW_ONLY_ADMIN token is rejected on any
  // write (non-GET). Mounted after /auth so login/refresh/logout/change-password still work.
  app.use(blockViewOnlyWrites);

  // Before studentsRouter so "/students/me/portfolio" isn't swallowed by "/students/:id".
  app.use("/api/v1/students/me/portfolio", portfolioRouter);
  app.use("/api/v1/students", studentsRouter);
  app.use("/api/v1/counsellors", counsellorsRouter);
  app.use("/api/v1/admins", adminsRouter);
  app.use("/api/v1/projects", projectsRouter);
  app.use("/api/v1/forms", formsRouter);
  app.use("/api/v1/assessment", assessmentRouter);
  app.use("/api/v1/career-library", careerLibraryRouter);
  app.use("/api/v1/career-taxonomy", careerTaxonomyRouter);
  app.use("/api/v1/counsellor-chart", counsellorChartRouter);
  app.use("/api/v1/feedback", feedbackRouter);
  app.use("/api/v1/reports", reportsRouter);
  app.use("/api/v1/cohorts", cohortsRouter);
  app.use("/api/v1/languages", languagesRouter);
  app.use("/api/v1/sessions", sessionsRouter);
  app.use("/api/v1/scri-band-guidance", scriBandGuidanceRouter);
  app.use("/api/v1/career-news", careerNewsRouter);
  app.use("/api/v1/ask-us", askUsRouter);
  app.use("/api/v1/email", emailRouter);
  app.use("/docs", docsRouter);

  // Dev/QA scoring-preview harness (same-origin, so it can call the API without CORS).
  // A single static page served only outside production — see public/assessment-tester.html.
  // ENABLE_ASSESSMENT_TESTER force-enables it on a production deploy for one-off testing,
  // without flipping NODE_ENV (which would also change other production-gated behavior).
  if (env.NODE_ENV !== "production" || env.ENABLE_ASSESSMENT_TESTER) {
    const testerPath = fileURLToPath(new URL("../public/assessment-tester.html", import.meta.url));
    app.get("/dev/assessment", (_req, res) => {
      // The tester is a single self-contained page (inline script/style); drop helmet's
      // default CSP for just this dev route so the inline code runs.
      res.removeHeader("Content-Security-Policy");
      res.sendFile(testerPath);
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
