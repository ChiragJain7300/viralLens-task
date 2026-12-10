import express, { type NextFunction, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import type Database from "better-sqlite3";
import { createAuthRouter } from "./auth/routes.js";
import { createDocumentsRouter } from "./documents/routes.js";

export interface AppDeps {
  db: Database.Database;
  uploadDir: string;
  isProd?: boolean;
}

export function createApp({ db, uploadDir, isProd = false }: AppDeps) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.use("/auth", createAuthRouter(db, isProd));
  app.use("/documents", createDocumentsRouter(db, uploadDir));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error("Unhandled API error:", err instanceof Error ? err.message : "unknown");
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
