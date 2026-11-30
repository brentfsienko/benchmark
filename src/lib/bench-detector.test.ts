import { describe, expect, it } from "vitest";
import { BENCH_MIN_SCORE, benchVerdict } from "./bench-detector";

describe("benchVerdict", () => {
  it("passes when the detector sees a bench confidently enough", () => {
    expect(benchVerdict([{ class: "person", score: 0.9 }, { class: "bench", score: BENCH_MIN_SCORE }])).toEqual({
      isBench: true,
      reason: "we spotted a bench in your photo"
    });
  });

  it("fails a faint bench and names the most likely thing instead", () => {
    const verdict = benchVerdict([
      { class: "bench", score: BENCH_MIN_SCORE - 0.05 },
      { class: "chair", score: 0.62 },
      { class: "couch", score: 0.81 }
    ]);
    expect(verdict).toEqual({ isBench: false, reason: "we couldn't spot a bench. this looks more like a couch" });
  });

  it("doesn't name people or low-confidence guesses", () => {
    expect(benchVerdict([{ class: "person", score: 0.99 }, { class: "dog", score: 0.3 }])).toEqual({
      isBench: false,
      reason: "we couldn't spot a bench in this photo"
    });
    expect(benchVerdict([]).isBench).toBe(false);
  });
});
