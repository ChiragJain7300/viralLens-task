import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import argon2 from "argon2";
import type Database from "better-sqlite3";

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export interface AuthUser {
  id: string;
  email: string;
  createdAt: string;
}

export class AuthError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function hashSessionToken(rawToken: string): string {
  // Store only the SHA-256 digest in SQLite so a DB backup cannot replay active session cookies.
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function createSessionRecord(
  db: Database.Database,
  userId: string,
): { rawToken: string; expiresAt: string } {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const sessionId = hashSessionToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  db.prepare(
    "INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
  ).run(sessionId, userId, expiresAt, now.toISOString());

  return { rawToken, expiresAt };
}

export async function signupUser(
  db: Database.Database,
  email: string,
  password: string,
): Promise<{ user: AuthUser; rawToken: string; expiresAt: string }> {
  const normalized = normalizeEmail(email);
  const passwordHash = await argon2.hash(password);
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  try {
    db.prepare(
      "INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)",
    ).run(id, normalized, passwordHash, createdAt);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("UNIQUE constraint failed")) {
      throw new AuthError(409, "An account with this email already exists");
    }
    throw err;
  }

  const { rawToken, expiresAt } = createSessionRecord(db, id);
  return { user: { id, email: normalized, createdAt }, rawToken, expiresAt };
}

export async function loginUser(
  db: Database.Database,
  email: string,
  password: string,
): Promise<{ user: AuthUser; rawToken: string; expiresAt: string }> {
  const normalized = normalizeEmail(email);
  const row = db
    .prepare(
      "SELECT id, email, password_hash, created_at FROM users WHERE email = ?",
    )
    .get(normalized) as
    | { id: string; email: string; password_hash: string; created_at: string }
    | undefined;

  if (!row) {
    throw new AuthError(401, "Invalid email or password");
  }

  const valid = await argon2.verify(row.password_hash, password);
  if (!valid) {
    throw new AuthError(401, "Invalid email or password");
  }

  const { rawToken, expiresAt } = createSessionRecord(db, row.id);
  return {
    user: { id: row.id, email: row.email, createdAt: row.created_at },
    rawToken,
    expiresAt,
  };
}

export function getUserBySessionToken(
  db: Database.Database,
  rawToken: string,
): AuthUser | null {
  const sessionId = hashSessionToken(rawToken);
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.created_at, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = ?`,
    )
    .get(sessionId) as
    | { id: string; email: string; created_at: string; expires_at: string }
    | undefined;

  if (!row) return null;

  if (Date.parse(row.expires_at) <= Date.now()) {
    db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
    return null;
  }

  return { id: row.id, email: row.email, createdAt: row.created_at };
}

export function deleteSession(db: Database.Database, rawToken: string): void {
  const sessionId = hashSessionToken(rawToken);
  db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
}

/**
 * Permanently deletes a user and all associated DB rows (sessions, documents,
 * chunks, FTS5 entries, embeddings, conversations, messages via ON DELETE CASCADE)
 * plus their upload directory on disk.
 */
export function deleteAccount(
  db: Database.Database,
  uploadDir: string,
  userId: string,
): boolean {
  const result = db.prepare("DELETE FROM users WHERE id = ?").run(userId);
  if (result.changes === 0) return false;

  fs.rmSync(path.join(uploadDir, userId), {
    recursive: true,
    force: true,
  });
  return true;
}
