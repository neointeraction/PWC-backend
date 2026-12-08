import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { BadRequestError, ConflictError, NotFoundError } from "../../common/errors/AppError.js";
import { advanceWorkflowStatus, assertWorkflowStageAtLeast } from "../../common/workflow/workflowStatus.js";
import { assertStudentProjectWindowOpen } from "../../common/utils/projectWindow.js";
import { isSeniorClass, subStreamLabel } from "../../common/constants/streams.js";
import { scoreAssessment } from "./scoring/index.js";
import { aiResilienceRank, type DomainUnit, type RepresentativeCareer } from "./scoring/careerFit.js";
import { scoringKeysFor } from "./scoring/config.js";
import { resolveStudentAssessmentCohort } from "../../common/utils/studentCohort.js";
import type { AnsweredQuestion, Difficulty, Layer, TraitKey } from "./scoring/types.js";

// Every question code that participates in a mirror pair — the only answers a counsellor
// may amend from the Counsellor Chart.
function mirrorPairQuestionCodes(cohort: string): Set<string> {
  return new Set(scoringKeysFor(cohort).mirrorPairs.flatMap((p) => [p.a, p.b]));
}
import type {
  ListAssessmentQuestionsQuery,
  PreviewScoreBody,
  SaveAssessmentAnswersBody,
  StartAttemptBody,
} from "./assessment.schema.js";

// `correctOption` is deliberately excluded from every response — it's the answer key
// for scored aptitude questions and must never be exposed to whoever is taking the
// assessment (student-facing or otherwise).
const assessmentQuestionSelect = {
  id: true,
  cohort: true,
  section: true,
  order: true,
  displayOrder: true,
  questionCode: true,
  fieldKey: true,
  questionText: true,
  format: true,
  options: true,
  trait: true,
  traitCode: true,
  difficulty: true,
  weight: true,
} as const;


// Class 11/12 students get only the questions tagged for their stream/sub-stream (plus all
// untagged ones). A question applies when both tag arrays are empty, when `subStreams`
// contains the student's sub-stream, or — if it has no sub-stream tags — when `streams`
// contains their stream. Class 9/10 students are not filtered. A custom sub-stream (typed
// under "Others", matching no tag) falls back to the untagged + stream-level questions; the
// bank itself is picked by stream alone (resolveStudentAssessmentCohort).
type StreamScope = { className: string; stream: string | null; subStream: string | null };

export function questionScopeWhere(
  cohort: string,
  student: StreamScope | null
): Prisma.AssessmentQuestionWhereInput {
  if (!student || !isSeniorClass(student.className) || !student.subStream) return { cohort };
  return {
    cohort,
    OR: [
      { streams: { isEmpty: true }, subStreams: { isEmpty: true } },
      { subStreams: { has: student.subStream } },
      ...(student.stream ? [{ subStreams: { isEmpty: true }, streams: { has: student.stream } }] : []),
    ],
  };
}

async function questionsForStudentCount(studentId: string, cohort: string) {
  return (await questionsForStudent(studentId, cohort, true)).length;
}

// Loads the question set for a student's attempt. `strict` (serving/saving/submitting)
// refuses a Class 11/12 student with no sub-stream on file (409); the lenient mode used
// when re-scoring an already-submitted attempt never blocks a counsellor edit.
async function questionsForStudent(studentId: string, cohort: string, strict: boolean) {
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    select: { className: true, stream: true, subStream: true },
  });
  if (strict && student && isSeniorClass(student.className) && !student.subStream) {
    throw new ConflictError("Profile stream not set");
  }
  return prisma.assessmentQuestion.findMany({ where: questionScopeWhere(cohort, student) });
}

// `studentId` (resolved by the controller: a student's own id, or staff-supplied) scopes a
// Class 11/12 student's bank to their sub-stream; without it the whole cohort bank is returned.
export async function listAssessmentQuestions(query: ListAssessmentQuestionsQuery, studentId?: string) {
  let cohort = query.cohort;
  if (!cohort) {
    if (!studentId) throw new BadRequestError("Provide either cohort or studentId");
    cohort = await resolveStudentAssessmentCohort(studentId);
  }
  let scope: Prisma.AssessmentQuestionWhereInput = { cohort };
  if (studentId) {
    const student = await prisma.student.findUnique({
      where: { id: studentId },
      select: { className: true, stream: true, subStream: true },
    });
    if (!student) throw new NotFoundError("Student not found");
    if (isSeniorClass(student.className) && !student.subStream) {
      throw new ConflictError("Profile stream not set");
    }
    scope = questionScopeWhere(cohort, student);
  }
  return prisma.assessmentQuestion.findMany({
    where: {
      ...scope,
      section: query.section,
    },
    // Student-facing: return in the questionnaire's interleaved presentation order.
    orderBy: { displayOrder: "asc" },
    select: assessmentQuestionSelect,
  });
}

// Read-only lookups backing the Counsellor Chart's Career Direction "Add Row" dropdowns
// (Stream Fit / Graduation Fit). `weights` is internal scoring config and never exposed.
export async function listStreamWeights() {
  return prisma.streamWeight.findMany({
    orderBy: [{ mainStream: "asc" }, { subStream: "asc" }],
    select: {
      id: true,
      mainStream: true,
      subStream: true,
      coreSubjects: true,
      electiveSubjects: true,
      explanation: true,
    },
  });
}

export async function listGraduateStreamWeights() {
  return prisma.graduateStreamWeight.findMany({
    orderBy: [{ mainStream: "asc" }, { subStream: "asc" }],
    select: {
      id: true,
      clusterHead: true,
      mainStream: true,
      subStream: true,
      specialisations: true,
      eligibility: true,
      keyExams: true,
      explanation: true,
    },
  });
}

// Dev/QA-only: score a set of ad-hoc answers with no student, attempt, or persistence —
// purely to inspect what the scoring engine produces for a given answer pattern. Answers
// are keyed by `fieldKey`; anything unanswered is scored as neutral/incorrect.
export async function previewAssessmentScore(input: PreviewScoreBody) {
  const questions = await prisma.assessmentQuestion.findMany({ where: { cohort: input.cohort } });
  if (questions.length === 0) {
    throw new NotFoundError(`No assessment question bank found for cohort "${input.cohort}"`);
  }

  const responseByFieldKey = new Map(input.answers.map((a) => [a.fieldKey, a.response ?? null]));
  const timeByFieldKey = new Map(input.answers.map((a) => [a.fieldKey, a.timeTakenMs ?? null]));
  const normalized: AnsweredQuestion[] = questions.map((q) => {
    // Forgiving for a preview tool: an unanswered Likert item defaults to the neutral
    // middle value (the engine rejects a null Likert), and an unanswered aptitude item
    // stays null (scored as incorrect).
    const provided = responseByFieldKey.get(q.fieldKey);
    const raw = provided == null ? (q.format === "MCQ_SINGLE" ? null : "3") : provided;
    return {
      questionCode: q.questionCode,
      section: q.section as Layer,
      trait: q.trait as TraitKey,
      traitCode: q.traitCode,
      difficulty: (q.difficulty as Difficulty | null) ?? null,
      weight: q.weight,
      correctOption: q.correctOption,
      format: q.format,
      order: q.order,
      response: normalizeResponse(raw),
      timeTakenMs: timeByFieldKey.get(q.fieldKey) ?? null,
    };
  });

  const startedAt = new Date();
  const submittedAt = new Date(startedAt.getTime() + (input.durationMinutes ?? 30) * 60_000);
  return buildReport(normalized, startedAt, submittedAt, input.cohort);
}

// Starts a new attempt, or returns the existing in-progress one for this
// student+cohort so re-opening the assessment resumes rather than restarting.
export async function startOrResumeAttempt(input: StartAttemptBody) {
  // No login on this flow — reject once the student's project has ended/closed. Also
  // 404s an unknown student.
  await assertStudentProjectWindowOpen(input.studentId);
  const cohort = input.cohort ?? (await resolveStudentAssessmentCohort(input.studentId));
  await assertWorkflowStageAtLeast(
    prisma,
    input.studentId,
    "PRE_COUNSELLING_FORMS_SUBMITTED",
    "The assessment opens once the student and parent pre-counselling forms are submitted"
  );

  // Class 11/12: the bank depends on the sub-stream, so don't serve anything without one.
  await questionsForStudentCount(input.studentId, cohort);

  const alreadySubmitted = await prisma.assessmentAttempt.findFirst({
    where: { studentId: input.studentId, cohort: cohort, status: "SUBMITTED" },
  });
  if (alreadySubmitted) {
    throw new ConflictError("Assessment already submitted for this cohort");
  }

  const inProgress = await prisma.assessmentAttempt.findFirst({
    where: { studentId: input.studentId, cohort: cohort, status: "IN_PROGRESS" },
  });
  if (inProgress) {
    return getAttempt(inProgress.id);
  }

  const questionCount = await questionsForStudentCount(input.studentId, cohort);
  if (questionCount === 0) {
    throw new NotFoundError(`No assessment question bank found for cohort "${cohort}"`);
  }

  const attempt = await prisma.assessmentAttempt.create({
    data: { studentId: input.studentId, cohort: cohort },
  });

  await advanceWorkflowStatus(prisma, input.studentId, "ASSESSMENT_PENDING");

  return getAttempt(attempt.id);
}

export async function saveAssessmentAnswers(attemptId: string, input: SaveAssessmentAnswersBody) {
  const attempt = await prisma.assessmentAttempt.findUnique({ where: { id: attemptId } });
  if (!attempt) {
    throw new NotFoundError("Assessment attempt not found");
  }
  if (attempt.status === "SUBMITTED") {
    throw new ConflictError("This attempt has already been submitted and is locked");
  }
  await assertStudentProjectWindowOpen(attempt.studentId);

  const questions = await questionsForStudent(attempt.studentId, attempt.cohort, true);
  const questionsByFieldKey = new Map(questions.map((q) => [q.fieldKey, q]));

  for (const a of input.answers) {
    if (!questionsByFieldKey.has(a.fieldKey)) {
      throw new BadRequestError(`Unknown question fieldKey "${a.fieldKey}" for this cohort`);
    }
  }

  await prisma.$transaction(
    input.answers.map((a) => {
      const question = questionsByFieldKey.get(a.fieldKey)!;
      // Omitted `timeTakenMs` leaves an existing value alone (a partial re-save must not
      // wipe timing already captured); an explicit null clears it.
      const timing = a.timeTakenMs === undefined ? {} : { timeTakenMs: a.timeTakenMs };
      return prisma.assessmentAnswer.upsert({
        where: { attemptId_questionId: { attemptId, questionId: question.id } },
        update: { selectedOption: a.selectedOption as never, ...timing },
        create: {
          attemptId,
          questionId: question.id,
          selectedOption: a.selectedOption as never,
          timeTakenMs: a.timeTakenMs ?? null,
        },
      });
    })
  );

  return getAttempt(attemptId);
}

export async function submitAttempt(attemptId: string) {
  const attempt = await prisma.assessmentAttempt.findUnique({
    where: { id: attemptId },
    include: { answers: true },
  });
  if (!attempt) {
    throw new NotFoundError("Assessment attempt not found");
  }
  if (attempt.status === "SUBMITTED") {
    throw new ConflictError("This attempt has already been submitted and is locked");
  }
  await assertStudentProjectWindowOpen(attempt.studentId);
  await assertWorkflowStageAtLeast(
    prisma,
    attempt.studentId,
    "PRE_COUNSELLING_FORMS_SUBMITTED",
    "The assessment can't be submitted until the pre-counselling forms are submitted"
  );

  const questions = await questionsForStudent(attempt.studentId, attempt.cohort, true);
  const answeredQuestionIds = new Set(attempt.answers.map((a) => a.questionId));
  const missing = questions.filter((q) => !answeredQuestionIds.has(q.id));
  if (missing.length > 0) {
    throw new BadRequestError("Missing answers for one or more questions", {
      missingFieldKeys: missing.map((q) => q.fieldKey),
      missingCount: missing.length,
    });
  }

  const submittedAt = new Date();

  // Score before touching persistent state: if the scoring engine throws, nothing
  // below has run yet, so the attempt is left untouched (still IN_PROGRESS, safe to
  // retry) instead of being marked SUBMITTED with no AssessmentResult to show for it.
  const report = await computeReport(
    questions,
    attempt.answers,
    attempt.startedAt,
    submittedAt,
    attempt.cohort,
    attempt.studentId
  );

  await prisma.$transaction(async (tx) => {
    await tx.assessmentAttempt.update({
      where: { id: attemptId },
      data: { status: "SUBMITTED", submittedAt },
    });
    await advanceWorkflowStatus(tx, attempt.studentId, "ASSESSMENT_COMPLETED");
    // Sessions may already have been booked by an admin before the assessment was done —
    // catch the stage up so later session completions can advance it.
    const bookedSessions = await tx.session.count({
      where: { studentId: attempt.studentId, status: { not: "CANCELLED" } },
    });
    if (bookedSessions > 0) await advanceWorkflowStatus(tx, attempt.studentId, "SESSION_SCHEDULED");
    await persistResult(tx, attemptId, report);
  });

  return getAttempt(attemptId);
}

// Normalizes an answer's stored value to the raw scalar the scoring engine expects
// (a 1-5 number for Likert, "A".."E" for aptitude). Tolerates a `{ value }` wrapper.
function normalizeResponse(selectedOption: unknown): number | string | null {
  if (selectedOption == null) return null;
  if (typeof selectedOption === "object" && "value" in selectedOption) {
    const v = (selectedOption as { value: unknown }).value;
    return typeof v === "number" || typeof v === "string" ? v : null;
  }
  return typeof selectedOption === "number" || typeof selectedOption === "string"
    ? selectedOption
    : null;
}

type AttemptQuestion = Awaited<ReturnType<typeof prisma.assessmentQuestion.findMany>>[number];
type AttemptAnswer = {
  questionId: string;
  selectedOption: unknown;
  counsellorOverrideOption: unknown;
  timeTakenMs: number | null;
};

// Runs the scoring engine over normalized answers and fills in each top-6 domain's
// representative career from the library (highest AI-resilience role, tie-broken by
// job-role name). Shared by the real submit flow and the dev score-preview endpoint.
async function buildReport(
  normalized: AnsweredQuestion[],
  startedAt: Date,
  submittedAt: Date,
  cohort: string,
  studentId?: string
) {
  // Class 11 & 12: the student's current sub-stream, for the current-stream alignment.
  const currentSubStream = studentId
    ? subStreamLabel(
        (await prisma.student.findUnique({ where: { id: studentId }, select: { subStream: true } }))?.subStream
      )
    : null;

  // Career Fit needs the career library: distinct (cluster, industry, domain) tuples
  // plus, per (industry, domain), the roles available and their AI-resilience.
  const { domainUnits, careersByKey } = await loadCareerLibraryForFit();

  const report = scoreAssessment({
    answers: normalized,
    startedAt,
    submittedAt,
    domainUnits: domainUnits.length > 0 ? domainUnits : undefined,
    cohort,
    currentSubStream,
  });

  if (report.careerFit) {
    for (const domainFit of report.careerFit.top6Domains) {
      const roles = careersByKey.get(`${domainFit.industry}||${domainFit.domain}`) ?? [];
      const best = roles
        .slice()
        .sort(
          (a, b) =>
            aiResilienceRank(b.aiResilienceGrade) - aiResilienceRank(a.aiResilienceGrade) ||
            a.jobRole.localeCompare(b.jobRole)
        )[0];
      domainFit.representativeCareer = best ?? null;
    }

    const streamRequirementsByCluster = await loadStreamRequirementsByCluster(
      report.careerFit.top3Industries.map((i) => i.cluster)
    );
    for (const industry of report.careerFit.top3Industries) {
      industry.streamRequirement = streamRequirementsByCluster.get(industry.cluster) ?? "";
    }
  }

  return report;
}

async function computeReport(
  questions: AttemptQuestion[],
  answers: AttemptAnswer[],
  startedAt: Date,
  submittedAt: Date,
  cohort: string,
  studentId?: string
) {
  const answerByQuestionId = new Map(answers.map((a) => [a.questionId, a]));

  const normalized: AnsweredQuestion[] = questions.map((q) => {
    const answer = answerByQuestionId.get(q.id);
    return {
      questionCode: q.questionCode,
      section: q.section as Layer,
      trait: q.trait as TraitKey,
      traitCode: q.traitCode,
      difficulty: (q.difficulty as Difficulty | null) ?? null,
      weight: q.weight,
      correctOption: q.correctOption,
      format: q.format,
      order: q.order,
      // A counsellor's mirror-pair amendment overrides the student's answer; the
      // original selectedOption is preserved on the row for audit.
      response: normalizeResponse(answer?.counsellorOverrideOption ?? answer?.selectedOption),
      timeTakenMs: answer?.timeTakenMs ?? null,
    };
  });

  return buildReport(normalized, startedAt, submittedAt, cohort, studentId);
}

async function persistResult(
  db: Prisma.TransactionClient | typeof prisma,
  attemptId: string,
  report: Awaited<ReturnType<typeof buildReport>>
): Promise<void> {
  await db.assessmentResult.upsert({
    where: { attemptId },
    update: {
      traitScores: report.traitScores,
      report: report as never,
      recommendedStreams: report.streamFit.top3.map((s) => s.subStream),
      dominantCareerStyle: report.dominantCareerStyle.style,
      dominantPersonalityStyle: report.dominantPersonalityStyle.style,
      engineVersion: "v1",
    },
    create: {
      attemptId,
      traitScores: report.traitScores,
      report: report as never,
      recommendedStreams: report.streamFit.top3.map((s) => s.subStream),
      dominantCareerStyle: report.dominantCareerStyle.style,
      dominantPersonalityStyle: report.dominantPersonalityStyle.style,
      engineVersion: "v1",
    },
  });
}

// Re-runs the full scoring engine for a submitted attempt (used after a counsellor
// amends an answer). Uses each answer's override when present.
async function recomputeAssessmentResult(attemptId: string) {
  const attempt = await prisma.assessmentAttempt.findUnique({
    where: { id: attemptId },
    include: { answers: true },
  });
  if (!attempt) {
    throw new NotFoundError("Assessment attempt not found");
  }
  const questions = await questionsForStudent(attempt.studentId, attempt.cohort, false);
  const report = await computeReport(
    questions,
    attempt.answers,
    attempt.startedAt,
    attempt.submittedAt ?? new Date(),
    attempt.cohort,
    attempt.studentId
  );
  await persistResult(prisma, attemptId, report);
  return prisma.assessmentResult.findUnique({ where: { attemptId } });
}

async function getSubmittedAttemptForStudent(studentId: string) {
  const attempt = await prisma.assessmentAttempt.findFirst({
    where: { studentId, status: "SUBMITTED" },
    orderBy: { submittedAt: "desc" },
  });
  if (!attempt) {
    throw new NotFoundError("No submitted assessment found for this student");
  }
  return attempt;
}

async function findAmendableAnswer(attemptId: string, cohort: string, questionCode: string) {
  if (!mirrorPairQuestionCodes(cohort).has(questionCode)) {
    throw new BadRequestError(
      `Question "${questionCode}" is not a mirror-pair question and cannot be amended`
    );
  }
  const question = await prisma.assessmentQuestion.findFirst({ where: { cohort, questionCode } });
  if (!question) {
    throw new NotFoundError(`Question "${questionCode}" not found for this cohort`);
  }
  return question;
}

// Applies a counsellor's mirror-pair amendment (Counsellor Chart): overrides the
// student's answer, preserves the original, and re-scores the whole attempt.
export async function applyMirrorPairAmendment(
  studentId: string,
  questionCode: string,
  amendedOption: number,
  counsellorId?: string
) {
  const attempt = await getSubmittedAttemptForStudent(studentId);
  const question = await findAmendableAnswer(attempt.id, attempt.cohort, questionCode);

  await prisma.assessmentAnswer.update({
    where: { attemptId_questionId: { attemptId: attempt.id, questionId: question.id } },
    data: {
      counsellorOverrideOption: amendedOption as never,
      overriddenByCounsellorId: counsellorId ?? null,
      overriddenAt: new Date(),
    },
  });

  return recomputeAssessmentResult(attempt.id);
}

// Reverts a mirror-pair amendment back to the student's original answer, then re-scores.
export async function revertMirrorPairAmendment(studentId: string, questionCode: string) {
  const attempt = await getSubmittedAttemptForStudent(studentId);
  const question = await findAmendableAnswer(attempt.id, attempt.cohort, questionCode);

  await prisma.assessmentAnswer.update({
    where: { attemptId_questionId: { attemptId: attempt.id, questionId: question.id } },
    data: { counsellorOverrideOption: Prisma.DbNull, overriddenByCounsellorId: null, overriddenAt: null },
  });

  return recomputeAssessmentResult(attempt.id);
}

// Loads the career library once and derives (a) the DomainUnit list Career Fit ranks
// over and (b) an index of full career rows per (industry, domain) for representative-
// career resolution.
async function loadCareerLibraryForFit(): Promise<{
  domainUnits: DomainUnit[];
  careersByKey: Map<string, RepresentativeCareer[]>;
}> {
  const rows = await prisma.careerLibraryEntry.findMany({
    where: { status: "ACTIVE" },
    select: {
      // cluster/industry/domain are normalized — read them through the domain relation and
      // flatten back to strings so the ranking logic below is unchanged.
      domain: {
        select: {
          name: true,
          industry: { select: { name: true, cluster: { select: { name: true } } } },
        },
      },
      jobRole: true,
      aiResilienceGrade: true,
      aiResilienceComment: true,
      oneLineDescription: true,
      topCompanies: true,
      salaryIndiaRangeText: true,
      salaryGlobalRangeText: true,
    },
  });
  const entries = rows.map((r) => ({
    cluster: r.domain.industry.cluster.name,
    industry: r.domain.industry.name,
    domain: r.domain.name,
    jobRole: r.jobRole,
    aiResilienceGrade: r.aiResilienceGrade,
    aiResilienceComment: r.aiResilienceComment,
    oneLineDescription: r.oneLineDescription,
    topCompanies: r.topCompanies,
    salaryIndiaRangeText: r.salaryIndiaRangeText,
    salaryGlobalRangeText: r.salaryGlobalRangeText,
  }));

  const careersByKey = new Map<string, RepresentativeCareer[]>();
  const bestRankByDomain = new Map<string, DomainUnit>();

  for (const e of entries) {
    const key = `${e.industry}||${e.domain}`;
    const career: RepresentativeCareer = {
      jobRole: e.jobRole,
      cluster: e.cluster,
      industry: e.industry,
      domain: e.domain,
      aiResilienceGrade: e.aiResilienceGrade,
      aiResilienceComment: e.aiResilienceComment,
      oneLineDescription: e.oneLineDescription,
      topCompanies: e.topCompanies,
      salaryIndiaRangeText: e.salaryIndiaRangeText,
      salaryGlobalRangeText: e.salaryGlobalRangeText,
    };
    const list = careersByKey.get(key) ?? [];
    list.push(career);
    careersByKey.set(key, list);

    const rank = aiResilienceRank(e.aiResilienceGrade);
    const existing = bestRankByDomain.get(key);
    if (!existing || rank > existing.bestAiResilienceRank) {
      bestRankByDomain.set(key, {
        cluster: e.cluster,
        industry: e.industry,
        domain: e.domain,
        bestAiResilienceRank: rank,
      });
    }
  }

  return { domainUnits: [...bestRankByDomain.values()], careersByKey };
}

// Career Fit's top3Industries only carries cluster/industry names (not ids), so
// stream-requirement resolution re-looks-up clusters by name — same tradeoff as
// entrance-exams-colleges.ts, which does the equivalent for industries. Courses are curated
// per job role now (CareerCourse.careerEntryId, not cluster-level — see the model comment),
// so this aggregates over every job role whose domain rolls up to the cluster, unioning their
// course lists' stream requirements.
async function loadStreamRequirementsByCluster(clusterNames: string[]): Promise<Map<string, string>> {
  if (clusterNames.length === 0) return new Map();
  const entries = await prisma.careerLibraryEntry.findMany({
    where: { domain: { industry: { cluster: { name: { in: [...new Set(clusterNames)] }, deletedAt: null } } } },
    select: {
      domain: { select: { industry: { select: { cluster: { select: { name: true } } } } } },
      courseLinks: {
        where: { course: { status: "ACTIVE" } },
        select: { course: { select: { stream12thRequirements: true } } },
      },
    },
  });

  const byCluster = new Map<string, Set<string>>();
  for (const entry of entries) {
    const clusterName = entry.domain.industry.cluster.name;
    const requirements = byCluster.get(clusterName) ?? new Set<string>();
    for (const link of entry.courseLinks) {
      if (link.course.stream12thRequirements) requirements.add(link.course.stream12thRequirements);
    }
    byCluster.set(clusterName, requirements);
  }

  const result = new Map<string, string>();
  for (const [name, requirements] of byCluster) result.set(name, [...requirements].join("; "));
  return result;
}

export async function getAssessmentResult(attemptId: string) {
  const attempt = await prisma.assessmentAttempt.findUnique({ where: { id: attemptId } });
  if (!attempt) {
    throw new NotFoundError("Assessment attempt not found");
  }
  const result = await prisma.assessmentResult.findUnique({ where: { attemptId } });
  if (!result) {
    throw new NotFoundError(
      attempt.status === "SUBMITTED"
        ? "Result not available for this attempt"
        : "Attempt has not been submitted yet"
    );
  }
  return result;
}

export async function getAttempt(attemptId: string) {
  const attempt = await prisma.assessmentAttempt.findUnique({
    where: { id: attemptId },
    include: {
      answers: {
        include: { question: { select: assessmentQuestionSelect } },
        orderBy: { question: { displayOrder: "asc" } },
      },
    },
  });
  if (!attempt) {
    throw new NotFoundError("Assessment attempt not found");
  }
  return attempt;
}
