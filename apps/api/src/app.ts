import express, { type NextFunction, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import type Database from "better-sqlite3";
import { createAuthRouter } from "./auth/routes.js";
import { createChatRouter } from "./chat/routes.js";
import { createDocumentsRouter } from "./documents/routes.js";
import { IngestTracker } from "./ingest/index.js";
import {
  MockEmbeddingProvider,
  type EmbeddingProvider,
} from "./providers/embeddings.js";
import { MockLLMProvider, type LLMProvider } from "./providers/llm.js";
import { ProviderError } from "./providers/http.js";

export interface AppDeps {
  db: Database.Database;
  uploadDir: string;
  webOrigin?: string;
  isProd?: boolean;
  embeddingProvider?: EmbeddingProvider;
  llmProvider?: LLMProvider;
  ingestTracker?: IngestTracker;
  authRateLimitMax?: number;
  chatRateLimitMax?: number;
}

export function createApp({
  db,
  uploadDir,
  webOrigin = "http://localhost:3000",
  isProd = false,
  embeddingProvider = new MockEmbeddingProvider(),
  llmProvider = new MockLLMProvider(),
  ingestTracker = new IngestTracker(),
  authRateLimitMax = 100,
  chatRateLimitMax = 60,
}: AppDeps) {
  const app = express();
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, cb) => {
        // Allow same-origin / non-browser requests (no Origin) and the configured web origin.
        if (!origin || origin === webOrigin) {
          cb(null, true);
        } else {
          cb(null, false);
        }
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: authRateLimitMax,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many auth requests. Please wait a few minutes." },
  });

  const chatLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: chatRateLimitMax,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many chat requests. Please wait a few minutes." },
  });

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.use("/auth", createAuthRouter(db, uploadDir, isProd, authLimiter));
  app.use(
    "/documents",
    createDocumentsRouter(db, uploadDir, embeddingProvider, ingestTracker),
  );
  app.use("/chat", chatLimiter, createChatRouter(db, embeddingProvider, llmProvider));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ProviderError) {
      console.error("Upstream provider error:", err.message);
      res.status(err.status).json({ error: err.userMessage });
      return;
    }
    console.error("Unhandled API error:", err instanceof Error ? err.message : "unknown");
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
