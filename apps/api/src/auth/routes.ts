import { Router } from "express";
import type Database from "better-sqlite3";
import { z } from "zod";
import {
  AuthError,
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

export function createAuthRouter(db: Database.Database, isProd: boolean): Router {
  const router = Router();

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

  return router;
}
