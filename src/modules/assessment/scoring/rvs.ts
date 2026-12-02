// Response Validity Score (RVS) — internal-consistency check across the 10 mirror
// pairs (RIASEC + Big Five + Cognitive; not Aptitude). Reported as "EIM — Engagement
// Integrity Measure".
//
// Each mirror pair is an opposite-construct pair, so a consistent responder rates the
// two items FAR apart and a contradictory one rates them SIMILARLY. gap = |rawA - rawB|
// on the raw punched 1-5 responses (never the reverse-converted value — Construct PDF
// note). Gap -> severity -> per-pair penalty.
//
// Final score, exactly as the Construct PDF states it:
//   1. Each pair scores 100 + its penalty (100 / 95 mild / 90 strong).
//   2. Base Score = the average of the pair scores.
//   3. Final Score = Base Score − Contradiction Deduction, where the deduction is set by
//      the NUMBER of contradicting (mild or strong) pairs: 0 → 0, 1-2 → 5, 3-4 → 25,
//      5-7 → 45, 8-10 → 65.
// (An earlier version used 100 − Σ penalties and skipped the count deduction, which let
// random answering average ~64 and rarely fall below 60.)

import { MIRROR_PAIRS, RVS_BANDS, type MirrorPair } from "./config.js";
import { gradeByFloor, round2 } from "./grading.js";
import type { AnsweredQuestion } from "./types.js";

const MILD_PENALTY = -5;
const STRONG_PENALTY = -10;

// Construct PDF "Contradiction Numbers → Penalty" table; `min` = fewest contradictions.
const CONTRADICTION_DEDUCTIONS: readonly { min: number; deduction: number }[] = [
  { min: 8, deduction: 65 },
  { min: 5, deduction: 45 },
  { min: 3, deduction: 25 },
  { min: 1, deduction: 5 },
  { min: 0, deduction: 0 },
];

export function contradictionDeduction(contradictions: number): number {
  return CONTRADICTION_DEDUCTIONS.find((b) => contradictions >= b.min)!.deduction;
}

export type PairSeverity = "good" | "acceptable" | "mild" | "strong";

export interface MirrorPairResult {
  code: string; // "MP1".."MP10"
  a: string; // question code
  b: string;
  responseA: number;
  responseB: number;
  gap: number; // 0-4
  severity: PairSeverity;
  penalty: number; // 0 | -5 | -10
}

export interface RvsResult {
  score: number; // 0-100
  level: string;
  meaning: string;
  totalPenalty: number; // Σ per-pair penalties (0 / -5 / -10 each)
  baseScore: number; // average of the per-pair scores (100 + penalty)
  contradictionDeduction: number; // from the contradiction-count table
  contradictionCount: number; // pairs with a mild or strong contradiction
  mildCount: number;
  strongCount: number;
  evaluatedPairs: number; // pairs both of whose responses were valid 1-5
  pairs: MirrorPairResult[];
}

function toLikert(response: number | string | null): number | null {
  const n = typeof response === "number" ? response : Number(response);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
}

function classify(gap: number): { severity: PairSeverity; penalty: number } {
  if (gap >= 3) return { severity: "good", penalty: 0 };
  if (gap === 2) return { severity: "acceptable", penalty: 0 };
  if (gap === 1) return { severity: "mild", penalty: MILD_PENALTY };
  return { severity: "strong", penalty: STRONG_PENALTY };
}

export function computeRvs(
  answers: AnsweredQuestion[],
  mirrorPairs: readonly MirrorPair[] = MIRROR_PAIRS
): RvsResult {
  const responseByCode = new Map(answers.map((a) => [a.questionCode, toLikert(a.response)]));

  const pairs: MirrorPairResult[] = [];
  let totalPenalty = 0;
  let mildCount = 0;
  let strongCount = 0;

  for (const mp of mirrorPairs) {
    const responseA = responseByCode.get(mp.a);
    const responseB = responseByCode.get(mp.b);
    // Post-submit every question is answered, but skip defensively if a raw value is
    // missing/invalid so one bad row can't NaN the whole score.
    if (responseA == null || responseB == null) continue;

    const gap = Math.abs(responseA - responseB);
    const { severity, penalty } = classify(gap);
    if (severity === "mild") mildCount += 1;
    if (severity === "strong") strongCount += 1;
    totalPenalty += penalty;
    pairs.push({ code: mp.code, a: mp.a, b: mp.b, responseA, responseB, gap, severity, penalty });
  }

  const baseScore = pairs.length > 0 ? round2(100 + totalPenalty / pairs.length) : 100;
  const contradictionCount = mildCount + strongCount;
  const deduction = contradictionDeduction(contradictionCount);
  const score = round2(Math.max(0, Math.min(100, baseScore - deduction)));
  const { level, meaning } = gradeByFloor(score, RVS_BANDS);

  return {
    score,
    level,
    meaning,
    totalPenalty,
    baseScore,
    contradictionDeduction: deduction,
    contradictionCount,
    mildCount,
    strongCount,
    evaluatedPairs: pairs.length,
    pairs,
  };
}
