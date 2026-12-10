import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDatabase } from "../db/index.js";
import { createApp } from "../app.js";
import { IngestTracker } from "../ingest/index.js";
import { deserializeFloat32Vector } from "../providers/embeddings.js";
import { documentFilePath } from "./service.js";

async function signupAndGetCookie(
  baseUrl: string,
  email: string,
): Promise<{ userId: string; cookie: string }> {
  const res = await fetch(`${baseUrl}/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "password123" }),
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { user: { id: string } };
  const cookie = res.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Missing session cookie");
  return { userId: body.user.id, cookie };
}

function buildUploadForm(
  filename: string,
  content: Uint8Array | string,
  mime = "application/pdf",
) {
  const form = new FormData();
  const blob = new Blob([content], { type: mime });
  form.append("file", blob, filename);
  return form;
}

describe("documents upload, ingest, versioning, delete, and isolation", () => {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "docvault-docs-test-"));
  const db = openDatabase(":memory:");
  const ingestTracker = new IngestTracker();
  const app = createApp({ db, uploadDir, ingestTracker, isProd: false });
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

  it("ingests a document to ready with chunks, FTS5, and Float32 embeddings, then deletes everything", async () => {
    const alice = await signupAndGetCookie(baseUrl, "alice-docs@example.com");

    const uploadRes = await fetch(`${baseUrl}/documents`, {
      method: "POST",
      headers: { cookie: alice.cookie },
      body: buildUploadForm(
        "handbook.md",
        "# Vacation Policy\n\nEmployees receive 20 paid vacation days per year.",
        "text/markdown",
      ),
    });
    expect(uploadRes.status).toBe(201);
    const { document } = (await uploadRes.json()) as {
      document: { id: string; userId: string; name: string; ext: string; status: string };
    };
    expect(document.status).toBe("queued");

    await ingestTracker.waitForIdle();

    const getRes = await fetch(`${baseUrl}/documents/${document.id}`, {
      headers: { cookie: alice.cookie },
    });
    expect(getRes.status).toBe(200);
    const readyBody = (await getRes.json()) as {
      document: { status: string; chunkCount: number };
    };
    expect(readyBody.document.status).toBe("ready");
    expect(readyBody.document.chunkCount).toBe(1);

    const embRow = db
      .prepare("SELECT dims, vector FROM embeddings WHERE user_id = ?")
      .get(alice.userId) as { dims: number; vector: Buffer };
    expect(embRow.dims).toBe(128);
    expect(deserializeFloat32Vector(embRow.vector).length).toBe(128);

    const ftsRows = db
      .prepare("SELECT text FROM chunks_fts WHERE chunks_fts MATCH ? AND user_id = ?")
      .all("vacation", alice.userId) as Array<{ text: string }>;
    expect(ftsRows).toHaveLength(1);

    const expectedPath = documentFilePath(uploadDir, alice.userId, document.id, "md");
    expect(fs.existsSync(expectedPath)).toBe(true);

    const delRes = await fetch(`${baseUrl}/documents/${document.id}`, {
      method: "DELETE",
      headers: { cookie: alice.cookie },
    });
    expect(delRes.status).toBe(200);
    expect(fs.existsSync(expectedPath)).toBe(false);

    // Chunks, FTS5 entries, and embeddings are all gone after delete
    expect(
      db.prepare("SELECT COUNT(*) as n FROM chunks WHERE document_id = ?").get(document.id),
    ).toEqual({ n: 0 });
    expect(
      db.prepare("SELECT COUNT(*) as n FROM embeddings WHERE user_id = ?").get(alice.userId),
    ).toEqual({ n: 0 });
    expect(
      db.prepare("SELECT COUNT(*) as n FROM chunks_fts WHERE document_id = ?").get(document.id),
    ).toEqual({ n: 0 });
  });

  it("replaces old chunks, FTS entries, embeddings, and file on re-upload of same filename", async () => {
    const user = await signupAndGetCookie(baseUrl, "versioned@example.com");

    const v1Res = await fetch(`${baseUrl}/documents`, {
      method: "POST",
      headers: { cookie: user.cookie },
      body: buildUploadForm(
        "Policy.txt",
        "Legacy reimbursement cap is $50 per day.",
        "text/plain",
      ),
    });
    expect(v1Res.status).toBe(201);
    await ingestTracker.waitForIdle();

    const v2Res = await fetch(`${baseUrl}/documents`, {
      method: "POST",
      headers: { cookie: user.cookie },
      body: buildUploadForm(
        "policy.txt",
        "Updated reimbursement cap is $125 per day.",
        "text/plain",
      ),
    });
    expect(v2Res.status).toBe(200);
    const v2Body = (await v2Res.json()) as {
      replaced: boolean;
      document: { id: string };
    };
    expect(v2Body.replaced).toBe(true);
    await ingestTracker.waitForIdle();

    const listRes = await fetch(`${baseUrl}/documents`, {
      headers: { cookie: user.cookie },
    });
    const listBody = (await listRes.json()) as {
      documents: Array<{ id: string; status: string; chunkCount: number }>;
    };
    expect(listBody.documents).toHaveLength(1);
    expect(listBody.documents[0].status).toBe("ready");

    // Old content must never appear in chunks or FTS5
    const oldFts = db
      .prepare("SELECT text FROM chunks_fts WHERE chunks_fts MATCH ? AND user_id = ?")
      .all("Legacy", user.userId);
    expect(oldFts).toEqual([]);

    const newFts = db
      .prepare("SELECT text FROM chunks_fts WHERE chunks_fts MATCH ? AND user_id = ?")
      .all("125", user.userId) as Array<{ text: string }>;
    expect(newFts).toHaveLength(1);
    expect(newFts[0].text).toContain("$125");
  });

  it("sets status=failed with errorMessage on corrupted file parse, while preserving working v1 on failed replace", async () => {
    const user = await signupAndGetCookie(baseUrl, "errors@example.com");

    // Corrupted PDF fails initial ingest
    const badRes = await fetch(`${baseUrl}/documents`, {
      method: "POST",
      headers: { cookie: user.cookie },
      body: buildUploadForm("broken.pdf", "not actually a pdf"),
    });
    expect(badRes.status).toBe(201);
    const badDoc = ((await badRes.json()) as { document: { id: string } }).document;
    await ingestTracker.waitForIdle();

    const failedDoc = (
      (await (
        await fetch(`${baseUrl}/documents/${badDoc.id}`, {
          headers: { cookie: user.cookie },
        })
      ).json()) as { document: { status: string; errorMessage: string | null } }
    ).document;
    expect(failedDoc.status).toBe("failed");
    expect(failedDoc.errorMessage).toBeTruthy();

    // Working v1 survives a corrupted replacement upload
    const okRes = await fetch(`${baseUrl}/documents`, {
      method: "POST",
      headers: { cookie: user.cookie },
      body: buildUploadForm("good.txt", "Valid v1 content remains searchable.", "text/plain"),
    });
    const okDoc = ((await okRes.json()) as { document: { id: string } }).document;
    await ingestTracker.waitForIdle();

    const badReplaceRes = await fetch(`${baseUrl}/documents/${okDoc.id}/replace`, {
      method: "POST",
      headers: { cookie: user.cookie },
      body: buildUploadForm("corrupt.pdf", "not a pdf"),
    });
    expect(badReplaceRes.status).toBe(200);
    await ingestTracker.waitForIdle();

    const afterBadReplace = (
      (await (
        await fetch(`${baseUrl}/documents/${okDoc.id}`, {
          headers: { cookie: user.cookie },
        })
      ).json()) as { document: { status: string; errorMessage: string | null; chunkCount: number } }
    ).document;
    expect(afterBadReplace.status).toBe("ready");
    expect(afterBadReplace.chunkCount).toBe(1);
    expect(afterBadReplace.errorMessage).toMatch(/Version replacement failed/i);
  });

  it("isolates documents across users (User B gets 404 on User A's doc)", async () => {
    const alice = await signupAndGetCookie(baseUrl, "alice-iso@example.com");
    const bob = await signupAndGetCookie(baseUrl, "bob-iso@example.com");

    const uploadRes = await fetch(`${baseUrl}/documents`, {
      method: "POST",
      headers: { cookie: alice.cookie },
      body: buildUploadForm("secret.txt", "confidential salary info", "text/plain"),
    });
    expect(uploadRes.status).toBe(201);
    const { document } = (await uploadRes.json()) as { document: { id: string } };
    await ingestTracker.waitForIdle();

    const bobList = await fetch(`${baseUrl}/documents`, { headers: { cookie: bob.cookie } });
    const bobListBody = (await bobList.json()) as { documents: unknown[] };
    expect(bobListBody.documents).toEqual([]);

    expect(
      (await fetch(`${baseUrl}/documents/${document.id}`, { headers: { cookie: bob.cookie } }))
        .status,
    ).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/documents/${document.id}`, {
          method: "DELETE",
          headers: { cookie: bob.cookie },
        })
      ).status,
    ).toBe(404);

    const filePath = documentFilePath(uploadDir, alice.userId, document.id, "txt");
    expect(fs.existsSync(filePath)).toBe(true);
  });

  it("rejects unsupported file types, empty files, and oversize (>25 MB) files", async () => {
    const user = await signupAndGetCookie(baseUrl, "limits@example.com");

    const badTypeRes = await fetch(`${baseUrl}/documents`, {
      method: "POST",
      headers: { cookie: user.cookie },
      body: buildUploadForm("malware.exe", "MZ...", "application/octet-stream"),
    });
    expect(badTypeRes.status).toBe(400);

    const emptyRes = await fetch(`${baseUrl}/documents`, {
      method: "POST",
      headers: { cookie: user.cookie },
      body: buildUploadForm("empty.md", "", "text/markdown"),
    });
    expect(emptyRes.status).toBe(400);

    const oversize = new Uint8Array(25 * 1024 * 1024 + 1);
    const oversizeRes = await fetch(`${baseUrl}/documents`, {
      method: "POST",
      headers: { cookie: user.cookie },
      body: buildUploadForm("huge.pdf", oversize, "application/pdf"),
    });
    expect(oversizeRes.status).toBe(413);
  });
});
