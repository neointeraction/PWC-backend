// Stream Fit (Class 11 & 12): every sub-stream defines a weighted top-5 of the 18
// traits (weights sum to 100). Fit Score = Σ(traitScore × weight/100). The report
// shows the top 3 sub-streams overall by Fit Score. (Construct PDF "Stream
// Recommendation Engine".)

import { FIT_BANDS, FIT_QUALIFYING_MIN } from "./config.js";
import type { GradeBand } from "./types.js";
import { scoringData } from "./data/store.js";
import { bandByFloor, round2 } from "./grading.js";
import type { TraitKey } from "./types.js";

export interface StreamFit {
  mainStream: string;
  subStream: string;
  coreSubjects: string | null;
  electiveSubjects: string | null;
  explanation: string | null;
  careerFeasibility: string | null;
  fitScore: number; // 0-100
  level: string;
  meaning: string;
  parentExplanation?: string | null;
  weights: Partial<Record<TraitKey, number>>;
}

export type TraitScoreMap = Record<TraitKey, number>;

function fitScore(weights: Partial<Record<TraitKey, number>>, profile: TraitScoreMap): number {
  let total = 0;
  for (const [trait, weight] of Object.entries(weights)) {
    if (weight == null) continue;
    total += (profile[trait as TraitKey] ?? 0) * (weight / 100);
  }
  return round2(total);
}

export interface StreamFitResult {
  ranked: StreamFit[]; // all sub-streams, highest fit first
  top3: StreamFit[]; // best qualifying (>= FIT_QUALIFYING_MIN) sub-streams, up to 3
  // Class 11 & 12: how well the student's own current sub-stream fits (null when unknown).
  current?: StreamFit | null;
}

export function scoreStreamFit(
  profile: TraitScoreMap,
  bands: GradeBand[] = FIT_BANDS,
  currentSubStreamLabel?: string | null
): StreamFitResult {
  const ranked = scoringData.streamWeights
    .map((s): StreamFit => {
      const score = fitScore(s.weights, profile);
      const { level, meaning, parentExplanation } = bandByFloor(score, bands);
      return {
        mainStream: s.mainStream,
        subStream: s.subStream,
        coreSubjects: s.coreSubjects,
        electiveSubjects: s.electiveSubjects,
        explanation: s.explanation,
        careerFeasibility: s.careerFeasibility,
        fitScore: score,
        level,
        meaning,
        parentExplanation: parentExplanation ?? null,
        weights: s.weights,
      };
    })
    .sort((a, b) => b.fitScore - a.fitScore);

  // Only recommend sub-streams meeting the required Fit Score — fewer than 3 if that's
  // all that qualifies (Construct PDF: weak-fit options "would not have been considered").
  const top3 = ranked.filter((s) => s.fitScore >= FIT_QUALIFYING_MIN).slice(0, 3);
  const wanted = currentSubStreamLabel?.trim().toLowerCase();
  const current = wanted ? (ranked.find((s) => s.subStream.trim().toLowerCase() === wanted) ?? null) : null;
  return { ranked, top3, current };
}
