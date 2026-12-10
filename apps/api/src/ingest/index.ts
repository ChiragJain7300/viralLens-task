import crypto from "node:crypto";
import fs from "node:fs";
import type Database from "better-sqlite3";
import { parseDocument } from "./parse.js";
import { chunkBlocks } from "./chunk.js";
import {
  serializeFloat32Vector,
  type EmbeddingProvider,
} from "../providers/embeddings.js";

export interface IngestTarget {
  docId: string;
  userId: string;
  filePath: string;
  ext: string;
}

export interface ReplaceIngestTarget {
  docId: string;
  userId: string;
  stagingPath: string;
  finalPath: string;
  oldFilePath: string;
  name: string;
  normalizedName: string;
  ext: string;
  mime: string;
  size: number;
  sha256: string;
}

/** Tracks in-flight background ingests so tests and shutdown hooks can await completion cleanly. */
export class IngestTracker {
  private readonly pending = new Set<Promise<void>>();

  track(task: Promise<void>): void {
    this.pending.add(task);
    void task.finally(() => {
      this.pending.delete(task);
    });
  }

  async waitForIdle(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.all([...this.pending]);
    }
  }
}

async function prepareChunksAndVectors(
  filePath: string,
  ext: string,
  embeddingProvider: EmbeddingProvider,
) {
  const buffer = fs.readFileSync(filePath);
  const parsed = await parseDocument(ext, buffer);
  const chunks = chunkBlocks(parsed.blocks);
  const vectors =
    chunks.length > 0
      ? await embeddingProvider.embed(
          chunks.map((c) => c.text),
          "document",
        )
      : [];

  if (vectors.length !== chunks.length) {
    throw new Error(
      `Embedding count mismatch (${vectors.length} vs ${chunks.length})`,
    );
  }
  return { chunks, vectors, warnings: parsed.warnings };
}

function insertChunksAndVectors(
  db: Database.Database,
  docId: string,
  userId: string,
  chunks: ReturnType<typeof chunkBlocks>,
  vectors: number[][],
): void {
  const insertChunk = db.prepare(
    `INSERT INTO chunks (id, document_id, user_id, ord, page, heading, text, token_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertEmbedding = db.prepare(
    `INSERT INTO embeddings (chunk_id, user_id, dims, vector)
     VALUES (?, ?, ?, ?)`,
  );

  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    const chunkId = crypto.randomUUID();
    insertChunk.run(
      chunkId,
      docId,
      userId,
      c.ord,
      c.page,
      c.heading,
      c.text,
      c.tokenCount,
    );
    insertEmbedding.run(
      chunkId,
      userId,
      vectors[i].length,
      serializeFloat32Vector(vectors[i]),
    );
  }
}

export async function runInitialIngest(
  db: Database.Database,
  target: IngestTarget,
  embeddingProvider: EmbeddingProvider,
): Promise<void> {
  const start = Date.now();
  try {
    db.prepare(
      "UPDATE documents SET status = 'processing', updated_at = ? WHERE id = ? AND user_id = ?",
    ).run(new Date().toISOString(), target.docId, target.userId);

    const { chunks, vectors, warnings } = await prepareChunksAndVectors(
      target.filePath,
      target.ext,
      embeddingProvider,
    );

    const now = new Date().toISOString();
    const commit = db.transaction(() => {
      const exists = db
        .prepare("SELECT 1 FROM documents WHERE id = ? AND user_id = ?")
        .get(target.docId, target.userId);
      if (!exists) return;

      db.prepare("DELETE FROM chunks WHERE document_id = ? AND user_id = ?").run(
        target.docId,
        target.userId,
      );
      insertChunksAndVectors(db, target.docId, target.userId, chunks, vectors);
      db.prepare(
        `UPDATE documents
         SET status = 'ready', chunk_count = ?, warnings = ?, error_message = NULL, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      ).run(
        chunks.length,
        JSON.stringify(warnings),
        now,
        target.docId,
        target.userId,
      );
    });
    commit();
    console.info(
      `Ingest ready doc=${target.docId} chunks=${chunks.length} ms=${Date.now() - start}`,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Ingest failed";
    console.error(`Ingest failed doc=${target.docId} ms=${Date.now() - start}`);
    db.prepare(
      `UPDATE documents
       SET status = 'failed', error_message = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(message, new Date().toISOString(), target.docId, target.userId);
  }
}

/**
 * Replaces an existing document version safely: parses and embeds the staged upload first,
 * swaps chunks/FTS/embeddings/metadata in one SQLite transaction, and cleans up old disk files only after commit.
 */
export async function runReplaceIngest(
  db: Database.Database,
  target: ReplaceIngestTarget,
  embeddingProvider: EmbeddingProvider,
): Promise<void> {
  const start = Date.now();
  const prevRow = db
    .prepare(
      "SELECT status, chunk_count FROM documents WHERE id = ? AND user_id = ?",
    )
    .get(target.docId, target.userId) as
    | { status: string; chunk_count: number }
    | undefined;

  if (!prevRow) {
    fs.rmSync(target.stagingPath, { force: true });
    return;
  }

  try {
    db.prepare(
      "UPDATE documents SET status = 'processing', error_message = NULL, updated_at = ? WHERE id = ? AND user_id = ?",
    ).run(new Date().toISOString(), target.docId, target.userId);

    const { chunks, vectors, warnings } = await prepareChunksAndVectors(
      target.stagingPath,
      target.ext,
      embeddingProvider,
    );

    const now = new Date().toISOString();
    let committed = false;

    const swap = db.transaction(() => {
      const exists = db
        .prepare("SELECT 1 FROM documents WHERE id = ? AND user_id = ?")
        .get(target.docId, target.userId);
      if (!exists) return;

      db.prepare("DELETE FROM chunks WHERE document_id = ? AND user_id = ?").run(
        target.docId,
        target.userId,
      );
      insertChunksAndVectors(db, target.docId, target.userId, chunks, vectors);
      db.prepare(
        `UPDATE documents
         SET name = ?, normalized_name = ?, ext = ?, mime = ?, size = ?, sha256 = ?,
             status = 'ready', chunk_count = ?, warnings = ?, error_message = NULL, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      ).run(
        target.name,
        target.normalizedName,
        target.ext,
        target.mime,
        target.size,
        target.sha256,
        chunks.length,
        JSON.stringify(warnings),
        now,
        target.docId,
        target.userId,
      );
      committed = true;
    });
    swap();

    if (committed) {
      if (target.oldFilePath !== target.finalPath) {
        fs.rmSync(target.oldFilePath, { force: true });
      }
      fs.renameSync(target.stagingPath, target.finalPath);
      console.info(
        `Replace ready doc=${target.docId} chunks=${chunks.length} ms=${Date.now() - start}`,
      );
    } else {
      fs.rmSync(target.stagingPath, { force: true });
    }
  } catch (err) {
    fs.rmSync(target.stagingPath, { force: true });
    const message = err instanceof Error ? err.message : "Replacement ingest failed";
    console.error(`Replace failed doc=${target.docId} ms=${Date.now() - start}`);

    // Preserve working v1 chunks if the document already had a ready index.
    const restoreStatus = prevRow.chunk_count > 0 ? "ready" : "failed";
    db.prepare(
      `UPDATE documents
       SET status = ?, error_message = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(
      restoreStatus,
      `Version replacement failed: ${message}`,
      new Date().toISOString(),
      target.docId,
      target.userId,
    );
  }
}
