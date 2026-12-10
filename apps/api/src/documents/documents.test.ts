import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDatabase } from "../db/index.js";
import { createApp } from "../app.js";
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

function buildUploadForm(filename: string, content: Uint8Array | string, mime = "application/pdf") {
  const form = new FormData();
  const blob = new Blob([content], { type: mime });
  form.append("file", blob, filename);
  return form;
}

describe("documents upload, list, delete, and isolation", () => {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "docvault-docs-test-"));
  const db = openDatabase(":memory:");
  const app = createApp({ db, uploadDir, isProd: false });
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
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    db.close();
    fs.rmSync(uploadDir, { recursive: true, force: true });
  });

  it("uploads a PDF, lists it, deletes it, and removes the file from disk", async () => {
    const alice = await signupAndGetCookie(baseUrl, "alice-docs@example.com");

    const uploadRes = await fetch(`${baseUrl}/documents`, {
      method: "POST",
      headers: { cookie: alice.cookie },
      body: buildUploadForm("contract.pdf", "%PDF-1.4\nhello world"),
    });
    expect(uploadRes.status).toBe(201);
    const { document } = (await uploadRes.json()) as {
      document: { id: string; userId: string; name: string; ext: string; status: string };
    };
    expect(document.name).toBe("contract.pdf");
    expect(document.ext).toBe("pdf");
    expect(document.status).toBe("uploaded");

    const expectedPath = documentFilePath(uploadDir, alice.userId, document.id, "pdf");
    expect(fs.existsSync(expectedPath)).toBe(true);

    const listRes = await fetch(`${baseUrl}/documents`, {
      headers: { cookie: alice.cookie },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { documents: Array<{ id: string }> };
    expect(listBody.documents.map((d) => d.id)).toEqual([document.id]);

    const delRes = await fetch(`${baseUrl}/documents/${document.id}`, {
      method: "DELETE",
      headers: { cookie: alice.cookie },
    });
    expect(delRes.status).toBe(200);
    expect(fs.existsSync(expectedPath)).toBe(false);

    const listAfter = await fetch(`${baseUrl}/documents`, {
      headers: { cookie: alice.cookie },
    });
    const listAfterBody = (await listAfter.json()) as { documents: unknown[] };
    expect(listAfterBody.documents).toEqual([]);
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

    // Bob's list does not contain Alice's document
    const bobList = await fetch(`${baseUrl}/documents`, { headers: { cookie: bob.cookie } });
    const bobListBody = (await bobList.json()) as { documents: unknown[] };
    expect(bobListBody.documents).toEqual([]);

    // Bob cannot GET or DELETE Alice's document (404, no existence leak)
    const bobGet = await fetch(`${baseUrl}/documents/${document.id}`, {
      headers: { cookie: bob.cookie },
    });
    expect(bobGet.status).toBe(404);

    const bobDelete = await fetch(`${baseUrl}/documents/${document.id}`, {
      method: "DELETE",
      headers: { cookie: bob.cookie },
    });
    expect(bobDelete.status).toBe(404);

    // Alice's file is untouched on disk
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
    const badTypeBody = (await badTypeRes.json()) as { error: string };
    expect(badTypeBody.error).toMatch(/Unsupported file type/i);

    const emptyRes = await fetch(`${baseUrl}/documents`, {
      method: "POST",
      headers: { cookie: user.cookie },
      body: buildUploadForm("empty.md", "", "text/markdown"),
    });
    expect(emptyRes.status).toBe(400);
    const emptyBody = (await emptyRes.json()) as { error: string };
    expect(emptyBody.error).toMatch(/empty/i);

    const oversize = new Uint8Array(25 * 1024 * 1024 + 1);
    const oversizeRes = await fetch(`${baseUrl}/documents`, {
      method: "POST",
      headers: { cookie: user.cookie },
      body: buildUploadForm("huge.pdf", oversize, "application/pdf"),
    });
    expect(oversizeRes.status).toBe(413);
    const oversizeBody = (await oversizeRes.json()) as { error: string };
    expect(oversizeBody.error).toMatch(/25 MB/i);
  });
});
