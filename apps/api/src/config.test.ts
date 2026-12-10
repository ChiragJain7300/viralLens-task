import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig, REPO_ROOT } from "./config.js";

describe("parseConfig", () => {
  it("fails fast when SESSION_SECRET is missing", () => {
    expect(() =>
      parseConfig({
        EMBEDDING_PROVIDER: "mock",
        LLM_PROVIDER: "mock",
      }),
    ).toThrow(/SESSION_SECRET/);
  });

  it("fails fast when openai embedding provider lacks OPENAI_API_KEY", () => {
    expect(() =>
      parseConfig({
        SESSION_SECRET: "a-sufficiently-long-secret",
        EMBEDDING_PROVIDER: "openai",
        LLM_PROVIDER: "mock",
      }),
    ).toThrow(/OPENAI_API_KEY/);
  });

  it("fails fast when anthropic llm provider lacks ANTHROPIC_API_KEY", () => {
    expect(() =>
      parseConfig({
        SESSION_SECRET: "a-sufficiently-long-secret",
        EMBEDDING_PROVIDER: "mock",
        LLM_PROVIDER: "anthropic",
      }),
    ).toThrow(/ANTHROPIC_API_KEY/);
  });

  it("resolves relative storage paths from repo root", () => {
    const cfg = parseConfig({
      SESSION_SECRET: "a-sufficiently-long-secret",
      EMBEDDING_PROVIDER: "mock",
      LLM_PROVIDER: "mock",
      DATABASE_PATH: "./data/test.db",
      UPLOAD_DIR: "./data/test-uploads",
    });

    expect(cfg.PORT).toBe(4000);
    expect(cfg.DATABASE_PATH).toBe(path.join(REPO_ROOT, "data/test.db"));
    expect(cfg.UPLOAD_DIR).toBe(path.join(REPO_ROOT, "data/test-uploads"));
  });
});
