import type { FormType } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { NotFoundError } from "../errors/AppError.js";
import { isSeniorClass } from "../constants/streams.js";

// A student's cohort follows their class (`Student.className`, free text): Class 11/12 →
// CLASS_11_12, everything else (9, 10, or unrecognised) → CLASS_9_10. Cohort-scoped
// content (pre-counselling forms, assessment bank, …) is looked up by this code.
export const COHORT_9_10 = "CLASS_9_10";
export const COHORT_11_12 = "CLASS_11_12";

// Feedback forms are shared across cohorts: Class 11/12 students answer the same
// CLASS_9_10 feedback templates.
export const FEEDBACK_COHORT = COHORT_9_10;

export function cohortForClassName(className: string | null | undefined): string {
  return isSeniorClass(className) ? COHORT_11_12 : COHORT_9_10;
}

export async function resolveStudentCohort(studentId: string): Promise<string> {
  const student = await prisma.student.findUnique({ where: { id: studentId }, select: { className: true } });
  if (!student) throw new NotFoundError("Student not found");
  return cohortForClassName(student.className);
}

// The cohort whose *form template* applies: feedback forms always use the shared cohort.
export function formCohort(formType: FormType, studentCohort: string): string {
  return formType === "FEEDBACK_STUDENT" || formType === "FEEDBACK_PARENT" ? FEEDBACK_COHORT : studentCohort;
}

// Class 11 & 12 has one assessment bank per stream (wording and the aptitude set differ by
// stream), stored under bank codes "CLASS_11_12_SCIENCE" / "_COMMERCE" / "_HUMANITIES".
export function assessmentBankCode(studentCohort: string, stream: string | null | undefined): string {
  return studentCohort === COHORT_11_12 && stream ? `${COHORT_11_12}_${stream}` : studentCohort;
}

// The question bank (stored in AssessmentQuestion.cohort / AssessmentAttempt.cohort) that
// applies to a student: their class's bank — stream-specific for 11/12 — falling back to
// CLASS_9_10 while that bank hasn't been seeded (the 9–10 bank is stream-tagged for 11/12).
export async function resolveStudentAssessmentCohort(studentId: string): Promise<string> {
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    select: { className: true, stream: true },
  });
  if (!student) throw new NotFoundError("Student not found");
  const bank = assessmentBankCode(cohortForClassName(student.className), student.stream);
  if (bank === COHORT_9_10) return bank;
  const count = await prisma.assessmentQuestion.count({ where: { cohort: bank } });
  return count > 0 ? bank : COHORT_9_10;
}
