import express, { type NextFunction, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import type Database from "better-sqlite3";
import { createAuthRouter } from "./auth/routes.js";
import { requireUser } from "./auth/middleware.js";

export interface AppDeps {
  db: Database.Database;
  isProd?: boolean;
}

export function createApp({ db, isProd = false }: AppDeps) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.use("/auth", createAuthRouter(db, isProd));

  // Temporary Phase 1 protected stub; replaced by the documents router in Phase 2.
  app.get("/documents", requireUser(db), (_req, res) => {
    res.json({ documents: [] });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error("Unhandled API error:", err instanceof Error ? err.message : "unknown");
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
