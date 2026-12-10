import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";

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
  created_at: string;
  updated_at: string;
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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createDocument(
  db: Database.Database,
  uploadDir: string,
  input: {
    userId: string;
    originalName: string;
    mime: string;
    buffer: Buffer;
  },
): DocumentRecord {
  const name = sanitizeFilename(input.originalName);
  const ext = extractAllowedExtension(name);
  if (input.buffer.length === 0) {
    throw new DocumentValidationError(400, "Uploaded file is empty.");
  }

  const id = crypto.randomUUID();
  const sha256 = crypto.createHash("sha256").update(input.buffer).digest("hex");
  const now = new Date().toISOString();
  const docDir = documentDirPath(uploadDir, input.userId, id);
  const filePath = documentFilePath(uploadDir, input.userId, id, ext);

  fs.mkdirSync(docDir, { recursive: true });
  try {
    fs.writeFileSync(filePath, input.buffer);
    db.prepare(
      `INSERT INTO documents (id, user_id, name, ext, mime, size, sha256, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.userId,
      name,
      ext,
      input.mime || "application/octet-stream",
      input.buffer.length,
      sha256,
      "uploaded",
      now,
      now,
    );
  } catch (err) {
    // Avoid leaving orphaned files on disk if the SQLite insert fails.
    fs.rmSync(docDir, { recursive: true, force: true });
    throw err;
  }

  return {
    id,
    userId: input.userId,
    name,
    ext,
    mime: input.mime || "application/octet-stream",
    size: input.buffer.length,
    sha256,
    status: "uploaded",
    createdAt: now,
    updatedAt: now,
  };
}

export function listDocuments(
  db: Database.Database,
  userId: string,
): DocumentRecord[] {
  const rows = db
    .prepare(
      `SELECT id, user_id, name, ext, mime, size, sha256, status, created_at, updated_at
       FROM documents
       WHERE user_id = ?
       ORDER BY created_at DESC`,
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
      `SELECT id, user_id, name, ext, mime, size, sha256, status, created_at, updated_at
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
  // Scope DELETE in SQL by user_id so cross-user IDs behave identically to missing IDs.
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
