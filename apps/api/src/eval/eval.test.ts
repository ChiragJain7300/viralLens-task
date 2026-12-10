import { describe, expect, it } from "vitest";
import { runEvaluation } from "./run.js";

describe("eval harness", () => {
  it("passes all retrieval, citation, refusal, versioning, and isolation checks with 0 leakage", async () => {
    const summary = await runEvaluation({ forceMock: true });

    expect(summary.totalCases).toBe(10);
    expect(summary.crossUserLeakage).toBe(0);
    expect(summary.oldVersionLeakage).toBe(0);
    expect(summary.retrievalHitRate).toBe(1);
    expect(summary.citationValidity).toBe(1);
    expect(summary.refusalCorrectness).toBe(1);
    expect(summary.answerMatchRate).toBe(1);
    expect(summary.results.every((r) => r.passed)).toBe(true);
  });
});
