import { describe, expect, it } from "vitest";
import {
  bank11to12,
  class11to12AssessmentBanks,
  STREAMS_11_12,
} from "../prisma/seed-data/assessment/class11to12.js";
import { scoreAssessment } from "../src/modules/assessment/scoring/index.js";
import { scoringKeysFor } from "../src/modules/assessment/scoring/config.js";
import type { AnsweredQuestion, Layer, TraitKey } from "../src/modules/assessment/scoring/types.js";
import { computeOri } from "../src/modules/assessment/scoring/ori.js";
import { assessmentBankCode } from "../src/common/utils/studentCohort.js";

function answersFor(stream: (typeof STREAMS_11_12)[number], likert: (code: string) => number, correct: boolean) {
  return class11to12AssessmentBanks[stream].map(
    (q): AnsweredQuestion => ({
      questionCode: q.questionCode,
      section: q.section as Layer,
      trait: q.trait as TraitKey,
      traitCode: q.traitCode ?? null,
      difficulty: q.difficulty ?? null,
      weight: q.weight ?? 1,
      correctOption: q.correctOption ?? null,
      format: q.format,
      order: q.order,
      response: q.format === "MCQ_SINGLE" ? (correct ? q.correctOption! : "E") : likert(q.questionCode),
    })
  );
}

describe("Class 11 & 12 assessment banks", () => {
  it.each(STREAMS_11_12)("%s has the 87-question structure", (stream) => {
    const bank = class11to12AssessmentBanks[stream];
    expect(bank).toHaveLength(87);
    const count = (section: string) => bank.filter((q) => q.section === section).length;
    expect([count("RIASEC"), count("BIG_FIVE"), count("APTITUDE"), count("COGNITIVE")]).toEqual([30, 25, 20, 12]);
    expect(new Set(bank.map((q) => q.fieldKey)).size).toBe(87);
    expect(new Set(bank.map((q) => q.displayOrder)).size).toBe(87);
    for (const q of bank.filter((q) => q.section === "APTITUDE")) {
      expect(q.options).toHaveLength(5);
      expect(["A", "B", "C", "D"]).toContain(q.correctOption);
    }
  });

  it("maps a stream to its own bank code", () => {
    expect(bank11to12("COMMERCE")).toBe("CLASS_11_12_COMMERCE");
    expect(assessmentBankCode("CLASS_11_12", "SCIENCE")).toBe("CLASS_11_12_SCIENCE");
    expect(assessmentBankCode("CLASS_9_10", null)).toBe("CLASS_9_10");
  });

  it("every mirror-pair and reverse-keyed code exists in the bank", () => {
    const keys = scoringKeysFor("CLASS_11_12_SCIENCE");
    const codes = new Set(class11to12AssessmentBanks.SCIENCE.map((q) => q.questionCode));
    expect(keys.mirrorPairs).toHaveLength(20);
    expect(keys.reverseKeyed.size).toBe(20);
    for (const p of keys.mirrorPairs) {
      expect(codes.has(p.a) && codes.has(p.b)).toBe(true);
    }
    expect([...keys.reverseKeyed].every((c) => codes.has(c))).toBe(true);
  });

  it.each(STREAMS_11_12)("%s: scores with 4 cognitive traits and 20 RVS pairs", (stream) => {
    const bank = bank11to12(stream);
    const report = scoreAssessment({
      answers: answersFor(stream, () => 3, true),
      startedAt: new Date(0),
      submittedAt: new Date(37 * 60_000),
      cohort: bank,
    });
    expect(report.cognitive.scores.map((s) => s.trait)).toContain("DECISION_CONFIDENCE");
    expect(report.reliability.rvs.evaluatedPairs).toBe(20);
    expect(report.aptitude.scores.every((s) => s.score === 100)).toBe(true);
  });

  it("reverse-keys RIASEC items for 11–12 but not for 9–10", () => {
    // All-5 answers: the reverse-keyed RIASEC item (Q4, Realistic) scores 1 for 11–12.
    const answers = answersFor("SCIENCE", () => 5, true);
    const args = { answers, startedAt: new Date(0), submittedAt: new Date(30 * 60_000) };
    const realistic = (cohort: string) =>
      scoreAssessment({ ...args, cohort }).riasec.scores.find((s) => s.trait === "REALISTIC")!.score;
    expect(realistic("CLASS_11_12_SCIENCE")).toBe(84); // (4×5 + 1) / 25
    expect(realistic("CLASS_9_10")).toBe(100);
  });

  it("uses the Class 11-12 ORI completion-time benchmark", () => {
    const keys = scoringKeysFor("CLASS_11_12_COMMERCE");
    const at = (min: number) => computeOri(new Date(0), new Date(min * 60_000), keys.oriBands).level;
    expect(at(38)).toBe("High Reliability"); // 33–43 ideal
    expect(at(30)).toBe("Moderate Reliability"); // 27–32 slightly fast
    expect(at(32.5)).toBe("Moderate Reliability"); // fractional minutes never fall between bands
    expect(at(24)).toBe("Low Reliability");
    expect(at(10)).toBe("Very Low Reliability");
    expect(at(70)).toBe("Very Low Reliability");
  });

  it("grades stream/graduation fit with the Aligned bands and reports the current sub-stream", () => {
    const report = scoreAssessment({
      answers: answersFor("SCIENCE", () => 4, true),
      startedAt: new Date(0),
      submittedAt: new Date(38 * 60_000),
      cohort: "CLASS_11_12_SCIENCE",
      currentSubStream: "PCM (Physics, Chemistry, Maths)",
    });
    const levels = new Set(["Aligned", "Fairly Aligned", "Worth Exploring", "Needs Deeper Conversation"]);
    expect(report.streamFit.ranked.every((s) => levels.has(s.level))).toBe(true);
    expect(report.streamFit.current?.subStream).toBe("PCM (Physics, Chemistry, Maths)");
    expect(report.streamFit.current?.parentExplanation).toBeTruthy();
  });
});
