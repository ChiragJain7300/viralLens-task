import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { openDatabase } from "../db/index.js";
import { signupUser } from "../auth/service.js";
import { uploadOrReplaceDocument } from "../documents/service.js";
import { IngestTracker } from "../ingest/index.js";
import {
  MockEmbeddingProvider,
  type EmbeddingProvider,
} from "../providers/embeddings.js";
import { buildFtsQuery, searchChunks } from "./search.js";

describe("hybrid retrieval (vector + FTS5)", () => {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "docvault-ret-test-"));
  const db = openDatabase(":memory:");
  const tracker = new IngestTracker();
  const embedder = new MockEmbeddingProvider();

  afterAll(async () => {
    await tracker.waitForIdle();
    db.close();
    fs.rmSync(uploadDir, { recursive: true, force: true });
  });

  it("never returns user B's chunks when searching as user A, even if B is a much stronger match", async () => {
    const a = await signupUser(db, "ret-a@example.com", "password123");
    const b = await signupUser(db, "ret-b@example.com", "password123");

    uploadOrReplaceDocument(db, uploadDir, embedder, tracker, {
      userId: a.user.id,
      originalName: "a-notes.txt",
      mime: "text/plain",
      buffer: Buffer.from("Project Orion launch budget is $50,000 for Q1.", "utf8"),
    });

    uploadOrReplaceDocument(db, uploadDir, embedder, tracker, {
      userId: b.user.id,
      originalName: "b-secret.txt",
      mime: "text/plain",
      buffer: Buffer.from(
        "Executive compensation bonus pool is $9,000,000 and CEO severance is 24 months.",
        "utf8",
      ),
    });

    await tracker.waitForIdle();

    // Exact match in B's corpus, zero match in A's corpus -> must return [] for A
    const hitsForA = await searchChunks(
      db,
      embedder,
      a.user.id,
      "What is the CEO severance and executive compensation bonus pool?",
    );
    expect(hitsForA).toEqual([]);

    // Works for B
    const hitsForB = await searchChunks(
      db,
      embedder,
      b.user.id,
      "What is the CEO severance?",
    );
    expect(hitsForB.length).toBeGreaterThan(0);
    expect(hitsForB[0].documentName).toBe("b-secret.txt");
    expect(hitsForB[0].text).toContain("24 months");
  });

  it("never returns old-version chunks after a document is replaced", async () => {
    const u = await signupUser(db, "ret-ver@example.com", "password123");

    uploadOrReplaceDocument(db, uploadDir, embedder, tracker, {
      userId: u.user.id,
      originalName: "vendor-sla.md",
      mime: "text/markdown",
      buffer: Buffer.from("# SLA\n\nResponse time for P1 incidents is 4 hours.", "utf8"),
    });
    await tracker.waitForIdle();

    uploadOrReplaceDocument(db, uploadDir, embedder, tracker, {
      userId: u.user.id,
      originalName: "vendor-sla.md",
      mime: "text/markdown",
      buffer: Buffer.from("# SLA\n\nResponse time for P1 incidents is 30 minutes.", "utf8"),
    });
    await tracker.waitForIdle();

    const hits = await searchChunks(
      db,
      embedder,
      u.user.id,
      "What is the P1 incident response time?",
    );
    expect(hits).toHaveLength(1);
    expect(hits[0].text).toContain("30 minutes");
    expect(hits[0].text).not.toContain("4 hours");

    const oldQueryHits = await searchChunks(
      db,
      embedder,
      u.user.id,
      "4 hours",
    );
    for (const h of oldQueryHits) {
      expect(h.text).not.toContain("4 hours");
    }
  });

  it("rescues exact identifier and clause-number queries via FTS5 even when vector similarity is low", async () => {
    const orthogonalEmbedder: EmbeddingProvider = {
      name: "orthogonal-test",
      async embed(texts, taskType) {
        // Query vector is orthogonal to doc vectors so cosine similarity is 0.
        return texts.map(() =>
          taskType === "query" ? [0, 1, 0, 0] : [1, 0, 0, 0],
        );
      },
    };

    const u = await signupUser(db, "ret-fts@example.com", "password123");
    uploadOrReplaceDocument(db, uploadDir, orthogonalEmbedder, tracker, {
      userId: u.user.id,
      originalName: "invoices.txt",
      mime: "text/plain",
      buffer: Buffer.from(
        "Clause 4.2 governs late fees. Invoice INV-2024-88 is due on May 15.",
        "utf8",
      ),
    });
    await tracker.waitForIdle();

    const hits = await searchChunks(
      db,
      orthogonalEmbedder,
      u.user.id,
      "When is INV-2024-88 due under Clause 4.2?",
    );
    expect(hits).toHaveLength(1);
    expect(hits[0].ftsRank).toBe(1);
    expect(hits[0].text).toContain("INV-2024-88");
  });

  it("sanitizes punctuation and FTS operators safely in buildFtsQuery", () => {
    const q = buildFtsQuery('What about "Clause 4.2" & INV-2024-88 (NOT draft)?');
    expect(q).toBe('"clause" OR "4.2" OR "inv-2024-88" OR "not" OR "draft"');
  });

  it("excludes non-ready documents from retrieval", async () => {
    const u = await signupUser(db, "ret-status@example.com", "password123");
    const { document } = uploadOrReplaceDocument(db, uploadDir, embedder, tracker, {
      userId: u.user.id,
      originalName: "pending.txt",
      mime: "text/plain",
      buffer: Buffer.from("Pending secret keyword zephyr.", "utf8"),
    });
    await tracker.waitForIdle();

    db.prepare("UPDATE documents SET status = 'processing' WHERE id = ?").run(
      document.id,
    );

    const hits = await searchChunks(db, embedder, u.user.id, "zephyr");
    expect(hits).toEqual([]);
  });
});
