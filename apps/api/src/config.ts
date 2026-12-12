import path from "node:path";
import { existsSync } from "node:fs";
import dotenv from "dotenv";
import { z } from "zod";

// Both apps/api/src/config.ts and apps/api/dist/config.js sit 3 levels below repo root.
export const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

const rootEnvPath = path.join(REPO_ROOT, ".env");
if (existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

const configSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
    DATABASE_PATH: z.string().min(1).default("./data/app.db"),
    UPLOAD_DIR: z.string().min(1).default("./data/uploads"),
    SESSION_SECRET: z
      .string()
      .min(16, "SESSION_SECRET must be at least 16 characters"),
    EMBEDDING_PROVIDER: z.enum(["gemini", "openai", "mock"]).default("gemini"),
    LLM_PROVIDER: z.enum(["gemini", "anthropic", "mock"]).default("gemini"),
    GEMINI_API_KEY: z.string().trim().optional(),
    GEMINI_EMBEDDING_MODEL: z.string().min(1).default("gemini-embedding-001"),
    GEMINI_MODEL: z.string().min(1).default("gemini-2.5-flash"),
    OPENAI_API_KEY: z.string().trim().optional(),
    ANTHROPIC_API_KEY: z.string().trim().optional(),
    OPENAI_EMBEDDING_MODEL: z.string().min(1).default("text-embedding-3-small"),
    ANTHROPIC_MODEL: z.string().min(1).default("claude-sonnet-4-6"),
  })
  .superRefine((data, ctx) => {
    if (
      (data.EMBEDDING_PROVIDER === "gemini" || data.LLM_PROVIDER === "gemini") &&
      !data.GEMINI_API_KEY?.trim()
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["GEMINI_API_KEY"],
        message:
          "GEMINI_API_KEY is required when EMBEDDING_PROVIDER=gemini or LLM_PROVIDER=gemini",
      });
    }
    if (data.EMBEDDING_PROVIDER === "openai" && !data.OPENAI_API_KEY?.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["OPENAI_API_KEY"],
        message: "OPENAI_API_KEY is required when EMBEDDING_PROVIDER=openai",
      });
    }
    if (data.LLM_PROVIDER === "anthropic" && !data.ANTHROPIC_API_KEY?.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["ANTHROPIC_API_KEY"],
        message: "ANTHROPIC_API_KEY is required when LLM_PROVIDER=anthropic",
      });
    }
  });

export type AppConfig = z.infer<typeof configSchema>;

function resolveFromRoot(targetPath: string): string {
  return path.isAbsolute(targetPath)
    ? targetPath
    : path.resolve(REPO_ROOT, targetPath);
}

/** Parses and validates environment variables; throws immediately on missing or invalid keys. */
export function parseConfig(env: Record<string, string | undefined>): AppConfig {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  return {
    ...result.data,
    DATABASE_PATH: resolveFromRoot(result.data.DATABASE_PATH),
    UPLOAD_DIR: resolveFromRoot(result.data.UPLOAD_DIR),
  };
}

let cachedConfig: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (!cachedConfig) {
    cachedConfig = parseConfig(process.env);
  }
  return cachedConfig;
}
