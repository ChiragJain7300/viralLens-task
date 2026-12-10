import { Router, type RequestHandler } from "express";
import type Database from "better-sqlite3";
import { z } from "zod";
import {
  AuthError,
  deleteAccount,
  deleteSession,
  loginUser,
  signupUser,
} from "./service.js";
import {
  clearSessionCookie,
  requireUser,
  SESSION_COOKIE_NAME,
  setSessionCookie,
} from "./middleware.js";

const signupSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters"),
});

const loginSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address"),
  password: z
    .string()
    .min(1, "Password is required")
    .max(128, "Password must be at most 128 characters"),
});

export function createAuthRouter(
  db: Database.Database,
  uploadDir: string,
  isProd: boolean,
  authLimiter?: RequestHandler,
): Router {
  const router = Router();
  if (authLimiter) {
    router.use(authLimiter);
  }

  router.post("/signup", async (req, res) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid input" });
      return;
    }

    try {
      const { user, rawToken, expiresAt } = await signupUser(
        db,
        parsed.data.email,
        parsed.data.password,
      );
      setSessionCookie(res, rawToken, expiresAt, isProd);
      res.status(201).json({ user });
    } catch (err) {
      if (err instanceof AuthError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  router.post("/login", async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid input" });
      return;
    }

    try {
      const { user, rawToken, expiresAt } = await loginUser(
        db,
        parsed.data.email,
        parsed.data.password,
      );
      setSessionCookie(res, rawToken, expiresAt, isProd);
      res.status(200).json({ user });
    } catch (err) {
      if (err instanceof AuthError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  router.post("/logout", (req, res) => {
    const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
    if (typeof rawToken === "string" && rawToken.length > 0) {
      deleteSession(db, rawToken);
    }
    clearSessionCookie(res, isProd);
    res.status(200).json({ ok: true });
  });

  router.get("/me", requireUser(db), (req, res) => {
    res.status(200).json({ user: req.user });
  });

  router.delete("/account", requireUser(db), (req, res) => {
    deleteAccount(db, uploadDir, req.userId!);
    clearSessionCookie(res, isProd);
    res.status(200).json({ ok: true });
  });

  return router;
}
