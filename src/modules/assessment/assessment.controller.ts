import type { Request, Response } from "express";
import { prisma } from "../../config/prisma.js";
import * as assessmentService from "./assessment.service.js";
import type {
  AttemptIdParams,
  ListAssessmentQuestionsQuery,
  PreviewScoreBody,
  SaveAssessmentAnswersBody,
  StartAttemptBody,
} from "./assessment.schema.js";

export async function listAssessmentQuestions(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as ListAssessmentQuestionsQuery;
  let studentId = query.studentId;
  if (req.user?.role === "STUDENT") {
    const own = await prisma.student.findUnique({ where: { userId: req.user.sub }, select: { id: true } });
    studentId = own?.id;
  }
  const questions = await assessmentService.listAssessmentQuestions(query, studentId);
  res.status(200).json(questions);
}

export async function listStreamWeights(_req: Request, res: Response): Promise<void> {
  const rows = await assessmentService.listStreamWeights();
  res.status(200).json(rows);
}

export async function listGraduateStreamWeights(_req: Request, res: Response): Promise<void> {
  const rows = await assessmentService.listGraduateStreamWeights();
  res.status(200).json(rows);
}

export async function previewScore(req: Request, res: Response): Promise<void> {
  const report = await assessmentService.previewAssessmentScore(req.body as PreviewScoreBody);
  res.status(200).json(report);
}

export async function startAttempt(req: Request, res: Response): Promise<void> {
  const body = req.body as StartAttemptBody;
  // 200, not 201 — this may resume an existing in-progress attempt rather than create one.
  const attempt = await assessmentService.startOrResumeAttempt(body);
  res.status(200).json(attempt);
}

export async function saveAssessmentAnswers(req: Request, res: Response): Promise<void> {
  const { attemptId } = req.params as unknown as AttemptIdParams;
  const body = req.body as SaveAssessmentAnswersBody;
  const attempt = await assessmentService.saveAssessmentAnswers(attemptId, body);
  res.status(200).json(attempt);
}

export async function submitAttempt(req: Request, res: Response): Promise<void> {
  const { attemptId } = req.params as unknown as AttemptIdParams;
  const attempt = await assessmentService.submitAttempt(attemptId);
  res.status(200).json(attempt);
}

export async function getAttempt(req: Request, res: Response): Promise<void> {
  const { attemptId } = req.params as unknown as AttemptIdParams;
  const attempt = await assessmentService.getAttempt(attemptId);
  res.status(200).json(attempt);
}

export async function getAssessmentResult(req: Request, res: Response): Promise<void> {
  const { attemptId } = req.params as unknown as AttemptIdParams;
  const result = await assessmentService.getAssessmentResult(attemptId);
  res.status(200).json(result);
}
