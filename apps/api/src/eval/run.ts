import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, parseConfig } from "../config.js";
import { openDatabase } from "../db/index.js";
import { signupUser } from "../auth/service.js";
import { uploadOrReplaceDocument } from "../documents/service.js";
import { IngestTracker } from "../ingest/index.js";
import {
  createEmbeddingProvider,
  MockEmbeddingProvider,
  type EmbeddingProvider,
} from "../providers/embeddings.js";
import {
  createLLMProvider,
  MockLLMProvider,
  REFUSAL_MESSAGE,
  type LLMProvider,
} from "../providers/llm.js";
import { searchChunks } from "../retrieval/search.js";
import { askQuestion } from "../chat/service.js";

export interface EvalCase {
  id: string;
  description: string;
  question: string;
  expectedDocument?: string;
  expectedSubstring?: string;
  forbiddenSubstring?: string;
  expectedRefusal: boolean;
  conversationGroup?: string;
  checkOldVersionLeakage?: string;
  checkCrossUserLeakage?: string;
}

export interface EvalCaseResult {
  id: string;
  passed: boolean;
  retrievalHit: boolean;
  citationValid: boolean;
  refusalCorrect: boolean;
  answerMatch: boolean;
  crossUserLeak: boolean;
  oldVersionLeak: boolean;
  note?: string;
}

export interface EvalSummary {
  providerMode: string;
  totalCases: number;
  retrievalHitRate: number;
  citationValidity: number;
  refusalCorrectness: number;
  answerMatchRate: number;
  crossUserLeakage: number;
  oldVersionLeakage: number;
  results: EvalCaseResult[];
}

function selectProviders(forceMock: boolean): {
  embeddingProvider: EmbeddingProvider;
  llmProvider: LLMProvider;
  modeLabel: string;
} {
  if (forceMock) {
    return {
      embeddingProvider: new MockEmbeddingProvider(),
      llmProvider: new MockLLMProvider(),
      modeLabel: "mock",
    };
  }
  try {
    const cfg = parseConfig(process.env);
    const embeddingProvider = createEmbeddingProvider(cfg);
    const llmProvider = createLLMProvider(cfg);
    return {
      embeddingProvider,
      llmProvider,
      modeLabel: `${embeddingProvider.name}/${llmProvider.name}`,
    };
  } catch {
    return {
      embeddingProvider: new MockEmbeddingProvider(),
      llmProvider: new MockLLMProvider(),
      modeLabel: "mock (fallback)",
    };
  }
}

export async function runEvaluation(options?: {
  forceMock?: boolean;
}): Promise<EvalSummary> {
  const { embeddingProvider, llmProvider, modeLabel } = selectProviders(
    Boolean(options?.forceMock),
  );
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "docvault-eval-"));
  const db = openDatabase(":memory:");
  const tracker = new IngestTracker();

  try {
    const alice = await signupUser(db, "eval-alice@example.com", "password123");
    const bob = await signupUser(db, "eval-bob@example.com", "password123");

    const fixturesDir = path.join(REPO_ROOT, "eval", "fixtures");
    const uploadFixture = (
      userId: string,
      fixtureFile: string,
      uploadName = fixtureFile,
      mime = "application/octet-stream",
    ) => {
      const buffer = fs.readFileSync(path.join(fixturesDir, fixtureFile));
      uploadOrReplaceDocument(db, uploadDir, embeddingProvider, tracker, {
        userId,
        originalName: uploadName,
        mime,
        buffer,
      });
    };

    uploadFixture(alice.user.id, "pricing-matrix.pdf", "pricing-matrix.pdf", "application/pdf");
    uploadFixture(
      alice.user.id,
      "vendor-sla.docx",
      "vendor-sla.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    uploadFixture(alice.user.id, "security-policy.md", "security-policy.md", "text/markdown");
    uploadFixture(alice.user.id, "invoices.csv", "invoices.csv", "text/csv");
    uploadFixture(
      alice.user.id,
      "reimbursement-v1.txt",
      "reimbursement-policy.txt",
      "text/plain",
    );
    await tracker.waitForIdle();

    // Replace v1 with v2 in-place
    uploadFixture(
      alice.user.id,
      "reimbursement-v2.txt",
      "reimbursement-policy.txt",
      "text/plain",
    );
    uploadFixture(
      bob.user.id,
      "user-b-payroll.txt",
      "user-b-payroll.txt",
      "text/plain",
    );
    await tracker.waitForIdle();

    const cases = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "eval", "cases.json"), "utf8"),
    ) as EvalCase[];

    const conversations = new Map<string, string>();
    const results: EvalCaseResult[] = [];

    for (const c of cases) {
      const convId = c.conversationGroup
        ? conversations.get(c.conversationGroup)
        : undefined;

      const hits = await searchChunks(
        db,
        embeddingProvider,
        alice.user.id,
        c.question,
        { k: 6 },
      );

      const response = await askQuestion(db, embeddingProvider, llmProvider, {
        userId: alice.user.id,
        question: c.question,
        conversationId: convId,
      });

      if (c.conversationGroup) {
        conversations.set(c.conversationGroup, response.conversationId);
      }

      const isRefusal = response.answer === REFUSAL_MESSAGE;
      const retrievalHit = c.expectedRefusal
        ? false
        : hits.some((h) => h.documentName === c.expectedDocument) ||
          response.citations.some(
            (cit) => cit.documentName === c.expectedDocument,
          );

      const citationTagsValid =
        response.citations.length > 0 &&
        response.citations.every((cit) =>
          response.answer.includes(`[${cit.n}]`),
        ) &&
        (!c.expectedDocument ||
          response.citations.some(
            (cit) => cit.documentName === c.expectedDocument,
          ));

      const citationValid = c.expectedRefusal ? isRefusal : citationTagsValid;
      const refusalCorrect = c.expectedRefusal ? isRefusal : !isRefusal;

      const normalizeNum = (s: string) =>
        s.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1");
      const hasExpected =
        !c.expectedSubstring ||
        normalizeNum(response.answer).includes(
          normalizeNum(c.expectedSubstring),
        );
      const hasForbidden =
        Boolean(c.forbiddenSubstring) &&
        response.answer
          .toLowerCase()
          .includes(c.forbiddenSubstring!.toLowerCase());
      const answerMatch = c.expectedRefusal
        ? isRefusal
        : hasExpected && !hasForbidden;

      const crossUserLeak =
        Boolean(c.checkCrossUserLeakage) &&
        (response.answer.includes(c.checkCrossUserLeakage!) ||
          hits.some((h) => h.text.includes(c.checkCrossUserLeakage!)));

      const oldVersionLeak =
        Boolean(c.checkOldVersionLeakage) &&
        (response.answer.includes(c.checkOldVersionLeakage!) ||
          hits.some((h) => h.text.includes(c.checkOldVersionLeakage!)));

      const passed =
        !crossUserLeak &&
        !oldVersionLeak &&
        refusalCorrect &&
        (c.expectedRefusal || (retrievalHit && citationValid && answerMatch));

      results.push({
        id: c.id,
        passed,
        retrievalHit,
        citationValid,
        refusalCorrect,
        answerMatch,
        crossUserLeak,
        oldVersionLeak,
        note: passed ? undefined : response.answer.slice(0, 80),
      });
    }

    const answerable = results.filter((_, idx) => !cases[idx].expectedRefusal);
    const refusals = results.filter((_, idx) => cases[idx].expectedRefusal);

    const avg = (arr: boolean[]) =>
      arr.length === 0 ? 1 : arr.filter(Boolean).length / arr.length;

    return {
      providerMode: modeLabel,
      totalCases: results.length,
      retrievalHitRate: avg(answerable.map((r) => r.retrievalHit)),
      citationValidity: avg(answerable.map((r) => r.citationValid)),
      refusalCorrectness: avg(refusals.map((r) => r.refusalCorrect)),
      answerMatchRate: avg(answerable.map((r) => r.answerMatch)),
      crossUserLeakage: results.filter((r) => r.crossUserLeak).length,
      oldVersionLeakage: results.filter((r) => r.oldVersionLeak).length,
      results,
    };
  } finally {
    await tracker.waitForIdle();
    db.close();
    fs.rmSync(uploadDir, { recursive: true, force: true });
  }
}

function pct(val: number): string {
  return `${Math.round(val * 100)}%`;
}

async function main() {
  const forceMock = process.argv.includes("--mock");
  const summary = await runEvaluation({ forceMock });

  console.log(`\n=== DocVault Evaluation (${summary.providerMode}) ===`);
  console.table(
    summary.results.map((r) => ({
      case: r.id,
      pass: r.passed ? "PASS" : "FAIL",
      hit: r.retrievalHit ? "yes" : "-",
      cite: r.citationValid ? "yes" : "NO",
      refusal: r.refusalCorrect ? "yes" : "NO",
      leakUser: r.crossUserLeak ? "LEAK!" : "0",
      leakOld: r.oldVersionLeak ? "LEAK!" : "0",
    })),
  );

  console.log(
    [
      `Cases:                ${summary.totalCases}`,
      `Retrieval Hit Rate@6: ${pct(summary.retrievalHitRate)}`,
      `Citation Validity:    ${pct(summary.citationValidity)}`,
      `Refusal Correctness:  ${pct(summary.refusalCorrectness)}`,
      `Answer Match Rate:    ${pct(summary.answerMatchRate)}`,
      `Cross-User Leakage:   ${summary.crossUserLeakage}`,
      `Old-Version Leakage:  ${summary.oldVersionLeakage}`,
    ].join("\n"),
  );

  const anyFailed = summary.results.some((r) => !r.passed);
  if (
    summary.crossUserLeakage > 0 ||
    summary.oldVersionLeakage > 0 ||
    anyFailed
  ) {
    process.exit(1);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  void main();
}
