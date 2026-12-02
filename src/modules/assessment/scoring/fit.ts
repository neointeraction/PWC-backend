// Shared weighted Fit-Score helper (Construct PDF: Fit = Σ traitScore × weight).
// Weights are percentages; `weightSum` normalizes the result to 0-100 so rows whose
// weights don't total 100 aren't under-scored. That's the 25 Defence / Merchant Navy /
// Entrepreneurship domain rows: in the workbook they total 100, but 5-15 of it is on
// "Decision Confidence", which the assessment doesn't measure, so the measured weights
// sum to 85-95. Class 9-10 folds that weight into Emotional Stability before scoring
// (DECISION_CONFIDENCE_PROXY_BY_COHORT); for any other cohort the unmeasured share is
// spread proportionally over the rest.

import { round2 } from "./grading.js";
import type { TraitKey } from "./types.js";

export type TraitScoreMap = Record<TraitKey, number>;

export function weightedFit(
  weights: Partial<Record<TraitKey, number>>,
  profile: TraitScoreMap,
  weightSum = 100
): number {
  let total = 0;
  for (const [trait, weight] of Object.entries(weights)) {
    if (weight == null) continue;
    total += (profile[trait as TraitKey] ?? 0) * weight;
  }
  // total is Σ(score × weightPct); divide by the actual weight total to normalize.
  const denom = weightSum > 0 ? weightSum : 100;
  return round2(total / denom);
}
