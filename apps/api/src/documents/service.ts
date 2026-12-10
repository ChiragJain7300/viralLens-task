import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import type { EmbeddingProvider } from "../providers/embeddings.js";
import {
  IngestTracker,
  runInitialIngest,
  runReplaceIngest,
} from "../ingest/index.js";

export const ALLOWED_EXTENSIONS = new Set(["pdf", "docx", "txt", "md", "csv"]);
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

export interface DocumentRecord {
  id: string;
  userId: string;
  name: string;
  ext: string;
  mime: string;
  size: number;
  sha256: string;
  status: string;
  chunkCount: number;
  warnings: string[];
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export class DocumentValidationError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "DocumentValidationError";
  }
}

export function sanitizeFilename(rawName: string): string {
  const base = path
    .basename(rawName)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  return base || "document";
}

export function normalizeFilename(name: string): string {
  return name.trim().toLowerCase();
}

export function extractAllowedExtension(filename: string): string {
  const ext = path.extname(filename).slice(1).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new DocumentValidationError(
      400,
      "Unsupported file type. Allowed formats: pdf, docx, txt, md, csv.",
    );
  }
  return ext;
}

export function documentDirPath(
  uploadDir: string,
  userId: string,
  docId: string,
): string {
  return path.join(uploadDir, userId, docId);
}

export function documentFilePath(
  uploadDir: string,
  userId: string,
  docId: string,
  ext: string,
): string {
  return path.join(documentDirPath(uploadDir, userId, docId), `original.${ext}`);
}

interface DocumentRow {
  id: string;
  user_id: string;
  name: string;
  ext: string;
  mime: string;
  size: number;
  sha256: string;
  status: string;
  chunk_count: number;
  warnings: string;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

function parseWarnings(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function mapRow(row: DocumentRow): DocumentRecord {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    ext: row.ext,
    mime: row.mime,
    size: row.size,
    sha256: row.sha256,
    status: row.status,
    chunkCount: row.chunk_count,
    warnings: parseWarnings(row.warnings),
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SELECT_DOC_COLS = `id, user_id, name, ext, mime, size, sha256, status, chunk_count, warnings, error_message, created_at, updated_at`;

export function uploadOrReplaceDocument(
  db: Database.Database,
  uploadDir: string,
  embeddingProvider: EmbeddingProvider,
  tracker: IngestTracker,
  input: {
    userId: string;
    originalName: string;
    mime: string;
    buffer: Buffer;
    targetDocId?: string;
  },
): { document: DocumentRecord; replaced: boolean } {
  const name = sanitizeFilename(input.originalName);
  const normalizedName = normalizeFilename(name);
  const ext = extractAllowedExtension(name);
  if (input.buffer.length === 0) {
    throw new DocumentValidationError(400, "Uploaded file is empty.");
  }

  const sha256 = crypto.createHash("sha256").update(input.buffer).digest("hex");
  const mime = input.mime || "application/octet-stream";

  const existing = input.targetDocId
    ? (db
        .prepare(
          `SELECT ${SELECT_DOC_COLS} FROM documents WHERE id = ? AND user_id = ?`,
        )
        .get(input.targetDocId, input.userId) as DocumentRow | undefined)
    : (db
        .prepare(
          `SELECT ${SELECT_DOC_COLS} FROM documents WHERE user_id = ? AND normalized_name = ?`,
        )
        .get(input.userId, normalizedName) as DocumentRow | undefined);

  if (input.targetDocId && !existing) {
    throw new DocumentValidationError(404, "Document not found.");
  }

  if (existing) {
    const docDir = documentDirPath(uploadDir, input.userId, existing.id);
    fs.mkdirSync(docDir, { recursive: true });
    const stagingPath = path.join(
      docDir,
      `staging-${crypto.randomUUID()}.${ext}`,
    );
    fs.writeFileSync(stagingPath, input.buffer);

    const finalPath = documentFilePath(uploadDir, input.userId, existing.id, ext);
    const oldFilePath = documentFilePath(
      uploadDir,
      input.userId,
      existing.id,
      existing.ext,
    );

    const queuedAt = new Date().toISOString();
    db.prepare(
      "UPDATE documents SET status = 'queued', error_message = NULL, updated_at = ? WHERE id = ? AND user_id = ?",
    ).run(queuedAt, existing.id, input.userId);

    const task = new Promise<void>((resolve) => {
      setImmediate(() => {
        void runReplaceIngest(
          db,
          {
            docId: existing.id,
            userId: input.userId,
            stagingPath,
            finalPath,
            oldFilePath,
            name,
            normalizedName,
            ext,
            mime,
            size: input.buffer.length,
            sha256,
          },
          embeddingProvider,
        ).finally(resolve);
      });
    });
    tracker.track(task);

    const current = getDocument(db, input.userId, existing.id)!;
    return { document: current, replaced: true };
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const docDir = documentDirPath(uploadDir, input.userId, id);
  const filePath = documentFilePath(uploadDir, input.userId, id, ext);

  fs.mkdirSync(docDir, { recursive: true });
  try {
    fs.writeFileSync(filePath, input.buffer);
    db.prepare(
      `INSERT INTO documents (id, user_id, name, normalized_name, ext, mime, size, sha256, status, chunk_count, warnings, error_message, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '[]', NULL, ?, ?)`,
    ).run(
      id,
      input.userId,
      name,
      normalizedName,
      ext,
      mime,
      input.buffer.length,
      sha256,
      "queued",
      now,
      now,
    );
  } catch (err) {
    fs.rmSync(docDir, { recursive: true, force: true });
    throw err;
  }

  const task = new Promise<void>((resolve) => {
    setImmediate(() => {
      void runInitialIngest(
        db,
        { docId: id, userId: input.userId, filePath, ext },
        embeddingProvider,
      ).finally(resolve);
    });
  });
  tracker.track(task);

  return {
    document: getDocument(db, input.userId, id)!,
    replaced: false,
  };
}

export function listDocuments(
  db: Database.Database,
  userId: string,
): DocumentRecord[] {
  const rows = db
    .prepare(
      `SELECT ${SELECT_DOC_COLS}
       FROM documents
       WHERE user_id = ?
       ORDER BY updated_at DESC, created_at DESC`,
    )
    .all(userId) as DocumentRow[];
  return rows.map(mapRow);
}

export function getDocument(
  db: Database.Database,
  userId: string,
  docId: string,
): DocumentRecord | null {
  const row = db
    .prepare(
      `SELECT ${SELECT_DOC_COLS}
       FROM documents
       WHERE id = ? AND user_id = ?`,
    )
    .get(docId, userId) as DocumentRow | undefined;
  return row ? mapRow(row) : null;
}

export function deleteDocument(
  db: Database.Database,
  uploadDir: string,
  userId: string,
  docId: string,
): boolean {
  // Scope DELETE in SQL by user_id; ON DELETE CASCADE clears chunks, FTS5 rows, and embeddings.
  const result = db
    .prepare("DELETE FROM documents WHERE id = ? AND user_id = ?")
    .run(docId, userId);

  if (result.changes === 0) {
    return false;
  }

  fs.rmSync(documentDirPath(uploadDir, userId, docId), {
    recursive: true,
    force: true,
  });
  return true;
}
