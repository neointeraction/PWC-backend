import type { Request, Response } from "express";
import { prisma } from "../../config/prisma.js";
import * as formsService from "./forms.service.js";
import type {
  FormStudentParams,
  FormTypeParams,
  GetFormTemplateQuery,
  SaveFormAnswersBody,
  StudentFormStatusParams,
} from "./forms.schema.js";

export async function getFormStatus(req: Request, res: Response): Promise<void> {
  const { studentId } = req.params as unknown as StudentFormStatusParams;
  const status = await formsService.getFormStatus(studentId);
  res.status(200).json(status);
}

export async function getFormTemplate(req: Request, res: Response): Promise<void> {
  const { formType } = req.params as unknown as FormTypeParams;
  const query = req.query as unknown as GetFormTemplateQuery;
  // Prefill carries the student's own profile data, so only attach it for that student
  // or staff — this route has no per-student ownership guard (parent forms are public).
  let prefillFor: string | undefined;
  const user = req.user;
  if (query.studentId && user) {
    if (user.role !== "STUDENT") {
      prefillFor = query.studentId;
    } else {
      const owner = await prisma.student.findUnique({ where: { id: query.studentId }, select: { userId: true } });
      if (owner?.userId === user.sub) prefillFor = query.studentId;
    }
  }
  const template = await formsService.getFormTemplate(formType, query, prefillFor);
  res.status(200).json(template);
}

export async function saveFormDraft(req: Request, res: Response): Promise<void> {
  const { formType, studentId } = req.params as unknown as FormStudentParams;
  const body = req.body as SaveFormAnswersBody;
  const submission = await formsService.saveFormAnswers(formType, studentId, body, {
    finalize: false,
  });
  res.status(200).json(submission);
}

export async function submitForm(req: Request, res: Response): Promise<void> {
  const { formType, studentId } = req.params as unknown as FormStudentParams;
  const body = req.body as SaveFormAnswersBody;
  const submission = await formsService.saveFormAnswers(formType, studentId, body, {
    finalize: true,
  });
  res.status(200).json(submission);
}

export async function getFormSubmission(req: Request, res: Response): Promise<void> {
  const { formType, studentId } = req.params as unknown as FormStudentParams;
  const query = req.query as unknown as GetFormTemplateQuery;
  const submission = await formsService.getFormSubmission(
    formType,
    studentId,
    query.cohort,
    query.version
  );
  res.status(200).json(submission);
}
