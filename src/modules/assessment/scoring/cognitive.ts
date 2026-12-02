import { COGNITIVE_TRAITS, REVERSE_KEYED_CODES, TIEBREAK_ORDER } from "./config.js";
import { scoreLikertLayer } from "./likert.js";
import { rankTraits } from "./ranking.js";
import type { AnsweredQuestion, TraitKey, TraitScore } from "./types.js";

export interface CognitiveResult {
  scores: TraitScore[];
  ranking: TraitKey[];
}

// Cognitive & Decision Style: 3 traits (4 for Class 11 & 12), 3 questions each. The Construct PDF defines
// no profile flags for this layer, only scoring, grading and the tie-break.
export function scoreCognitive(
  answers: AnsweredQuestion[],
  reverseKeyed: ReadonlySet<string> = REVERSE_KEYED_CODES,
  traits: TraitKey[] = COGNITIVE_TRAITS
): CognitiveResult {
  const scores = scoreLikertLayer("COGNITIVE", traits, answers, reverseKeyed);
  const ranking = rankTraits(
    scores.map((s) => ({ trait: s.trait, score: s.score, tieBreak1: -s.neutralCount })),
    TIEBREAK_ORDER.COGNITIVE
  );
  return { scores, ranking };
}
