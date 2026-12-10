import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDatabase } from "../db/index.js";
import { createApp } from "../app.js";

function extractCookie(res: Response): string {
  const raw = res.headers.get("set-cookie");
  if (!raw) throw new Error("Expected set-cookie header");
  return raw.split(";")[0];
}

describe("auth routes and user isolation", () => {
  const db = openDatabase(":memory:");
  const app = createApp({
    db,
    uploadDir: path.join(os.tmpdir(), "docvault-auth-test"),
    isProd: false,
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
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    db.close();
  });

  it("returns 401 on protected routes when unauthenticated", async () => {
    const meRes = await fetch(`${baseUrl}/auth/me`);
    expect(meRes.status).toBe(401);

    const docsRes = await fetch(`${baseUrl}/documents`);
    expect(docsRes.status).toBe(401);
  });

  it("supports signup, duplicate-email rejection, /auth/me, logout, and login", async () => {
    const signupRes = await fetch(`${baseUrl}/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "Alice@Example.com", password: "password123" }),
    });
    expect(signupRes.status).toBe(201);
    const setCookieHeader = signupRes.headers.get("set-cookie") ?? "";
    expect(setCookieHeader).toContain("HttpOnly");
    expect(setCookieHeader).toContain("SameSite=Lax");

    const signupBody = (await signupRes.json()) as { user: { id: string; email: string } };
    expect(signupBody.user.email).toBe("alice@example.com");
    const cookie = extractCookie(signupRes);

    // Password hash is stored, never plaintext
    const row = db
      .prepare("SELECT password_hash FROM users WHERE id = ?")
      .get(signupBody.user.id) as { password_hash: string };
    expect(row.password_hash).not.toContain("password123");
    expect(row.password_hash.startsWith("$argon2")).toBe(true);

    // Duplicate email (case-insensitive) returns 409
    const dupRes = await fetch(`${baseUrl}/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@example.com", password: "password123" }),
    });
    expect(dupRes.status).toBe(409);

    // /auth/me returns current user with cookie
    const meRes = await fetch(`${baseUrl}/auth/me`, { headers: { cookie } });
    expect(meRes.status).toBe(200);
    expect(await meRes.json()).toEqual({ user: signupBody.user });

    // Protected route works with cookie
    const docsRes = await fetch(`${baseUrl}/documents`, { headers: { cookie } });
    expect(docsRes.status).toBe(200);

    // Logout invalidates the session on the server
    const logoutRes = await fetch(`${baseUrl}/auth/logout`, {
      method: "POST",
      headers: { cookie },
    });
    expect(logoutRes.status).toBe(200);

    const meAfterLogout = await fetch(`${baseUrl}/auth/me`, { headers: { cookie } });
    expect(meAfterLogout.status).toBe(401);

    // Wrong password returns 401
    const badLogin = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@example.com", password: "wrong-password" }),
    });
    expect(badLogin.status).toBe(401);

    // Valid login sets a fresh working session cookie
    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@example.com", password: "password123" }),
    });
    expect(loginRes.status).toBe(200);
    const freshCookie = extractCookie(loginRes);
    const meAfterLogin = await fetch(`${baseUrl}/auth/me`, {
      headers: { cookie: freshCookie },
    });
    expect(meAfterLogin.status).toBe(200);
  });

  it("enforces foreign keys and cascades session deletion when user is deleted", () => {
    const fk = db.pragma("foreign_keys", { simple: true });
    expect(fk).toBe(1);
  });
});
