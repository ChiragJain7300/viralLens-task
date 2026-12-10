import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDatabase } from "./db/index.js";
import { createApp } from "./app.js";
import { IngestTracker } from "./ingest/index.js";
import { REFUSAL_MESSAGE } from "./providers/llm.js";

describe("Phase 8 security headers, CORS, rate limits, and full account deletion", () => {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "docvault-polish-test-"));
  const db = openDatabase(":memory:");
  const ingestTracker = new IngestTracker();
  const app = createApp({
    db,
    uploadDir,
    webOrigin: "http://localhost:3000",
    ingestTracker,
    authRateLimitMax: 25,
    chatRateLimitMax: 25,
  });

  let server: ReturnType<typeof app.listen>;
  let baseUrl: string;

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await ingestTracker.waitForIdle();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    db.close();
    fs.rmSync(uploadDir, { recursive: true, force: true });
  });

  it("sets helmet headers and enforces CORS origin allowlist", async () => {
    const allowed = await fetch(`${baseUrl}/health`, {
      headers: { origin: "http://localhost:3000" },
    });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("x-content-type-options")).toBe("nosniff");
    expect(allowed.headers.get("access-control-allow-origin")).toBe(
      "http://localhost:3000",
    );

    const blocked = await fetch(`${baseUrl}/health`, {
      headers: { origin: "https://evil.example" },
    });
    expect(blocked.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("walks full user journey and leaves zero rows or files after account deletion", async () => {
    const signup = await fetch(`${baseUrl}/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "walkthrough@example.com",
        password: "password123",
      }),
    });
    expect(signup.status).toBe(201);
    const { user } = (await signup.json()) as { user: { id: string } };
    const cookie = signup.headers.get("set-cookie")!.split(";")[0];

    const upload = async (name: string, content: string) => {
      const form = new FormData();
      form.append("file", new Blob([content], { type: "text/plain" }), name);
      const res = await fetch(`${baseUrl}/documents`, {
        method: "POST",
        headers: { cookie },
        body: form,
      });
      return res.json() as Promise<{ document: { id: string } }>;
    };

    // Upload 3 docs
    const doc1 = await upload("benefits.txt", "Dental coverage includes $2000 annually.");
    const doc2 = await upload("travel.txt", "Hotel reimbursement limit is $150 per night.");
    const doc3 = await upload("onboarding.txt", "Laptop stipend is $1500.");
    await ingestTracker.waitForIdle();

    // Replace one
    await upload("travel.txt", "Hotel reimbursement limit is $220 per night.");
    await ingestTracker.waitForIdle();

    // Ask 5 questions
    const questions = [
      "What is the dental coverage?",
      "What is the hotel reimbursement limit?",
      "What is the laptop stipend?",
      "What documents do I have?",
      "What is the surface temperature of Neptune?",
    ];
    let convId: string | undefined;
    const answers: string[] = [];
    for (const q of questions) {
      const res = await fetch(`${baseUrl}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ question: q, conversationId: convId }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { conversationId: string; answer: string };
      convId = body.conversationId;
      answers.push(body.answer);
    }

    expect(answers[0]).toContain("$2000");
    expect(answers[1]).toContain("$220");
    expect(answers[1]).not.toContain("$150");
    expect(answers[2]).toContain("$1500");
    expect(answers[4]).toBe(REFUSAL_MESSAGE);

    // Delete one document
    const delDoc = await fetch(`${baseUrl}/documents/${doc3.document.id}`, {
      method: "DELETE",
      headers: { cookie },
    });
    expect(delDoc.status).toBe(200);
    expect(fs.existsSync(path.join(uploadDir, user.id, doc1.document.id))).toBe(true);
    expect(fs.existsSync(path.join(uploadDir, user.id, doc2.document.id))).toBe(true);
    expect(fs.existsSync(path.join(uploadDir, user.id, doc3.document.id))).toBe(false);

    // Delete account
    const delAcct = await fetch(`${baseUrl}/auth/account`, {
      method: "DELETE",
      headers: { cookie },
    });
    expect(delAcct.status).toBe(200);

    // Session cookie no longer works
    expect((await fetch(`${baseUrl}/auth/me`, { headers: { cookie } })).status).toBe(401);

    // Nothing lingers on disk or in any SQLite table for this user
    expect(fs.existsSync(path.join(uploadDir, user.id))).toBe(false);
    for (const table of [
      "users",
      "sessions",
      "documents",
      "chunks",
      "chunks_fts",
      "embeddings",
      "conversations",
      "messages",
    ]) {
      const col = table === "users" ? "id" : "user_id";
      const row = db
        .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${col} = ?`)
        .get(user.id) as { n: number };
      expect(row.n, `Expected 0 rows in ${table}`).toBe(0);
    }
  });

  it("rate limits excessive requests on /auth and /chat with 429", async () => {
    const strictDb = openDatabase(":memory:");
    const strictApp = createApp({
      db: strictDb,
      uploadDir,
      authRateLimitMax: 2,
      chatRateLimitMax: 2,
    });
    const strictServer = await new Promise<ReturnType<typeof strictApp.listen>>(
      (resolve) => {
        const s = strictApp.listen(0, "127.0.0.1", () => resolve(s));
      },
    );
    const port = (strictServer.address() as AddressInfo).port;
    const url = `http://127.0.0.1:${port}`;

    try {
      const r1 = await fetch(`${url}/auth/signup`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "rl@example.com", password: "password123" }),
      });
      expect(r1.status).toBe(201);
      const cookie = r1.headers.get("set-cookie")!.split(";")[0];

      // 2nd auth call succeeds (or 401), 3rd exceeds authRateLimitMax=2 -> 429
      await fetch(`${url}/auth/me`, { headers: { cookie } });
      const r3 = await fetch(`${url}/auth/me`, { headers: { cookie } });
      expect(r3.status).toBe(429);

      // Chat limit = 2 -> 3rd chat call returns 429
      await fetch(`${url}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ question: "hi" }),
      });
      await fetch(`${url}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ question: "hi again" }),
      });
      const c3 = await fetch(`${url}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ question: "third" }),
      });
      expect(c3.status).toBe(429);
    } finally {
      await new Promise<void>((resolve, reject) => {
        strictServer.close((err) => (err ? reject(err) : resolve()));
      });
      strictDb.close();
    }
  });
});
