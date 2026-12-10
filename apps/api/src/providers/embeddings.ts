import crypto from "node:crypto";
import type { AppConfig } from "../config.js";

export type EmbedTaskType = "document" | "query";

export interface EmbeddingProvider {
  readonly name: string;
  embed(texts: string[], taskType?: EmbedTaskType): Promise<number[][]>;
}

const EMBED_BATCH_SIZE = 64;

function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (const v of vec) sumSq += v * v;
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

const MOCK_STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "do", "does", "for", "from",
  "how", "i", "in", "is", "it", "my", "of", "on", "or", "that", "the", "this",
  "to", "was", "what", "when", "where", "which", "who", "with", "you", "your",
]);

/**
 * Deterministic hashed token/trigram embedding for offline tests and mock dev mode.
 * Produces real lexical similarity between overlapping texts without network calls.
 */
export class MockEmbeddingProvider implements EmbeddingProvider {
  readonly name = "mock";
  constructor(private readonly dims = 128) {}

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => {
      const vec = new Array<number>(this.dims).fill(0);
      const rawTokens = text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter(Boolean);
      const filtered = rawTokens.filter((t) => !MOCK_STOPWORDS.has(t));
      const tokens = filtered.length > 0 ? filtered : rawTokens;

      const features: string[] = [];
      for (const tok of tokens) {
        features.push(`w:${tok}`);
        for (let i = 0; i <= tok.length - 3; i++) {
          features.push(`g:${tok.slice(i, i + 3)}`);
        }
      }
      if (features.length === 0) features.push("empty");

      for (const feat of features) {
        const digest = crypto.createHash("sha256").update(feat).digest();
        const bucket = digest.readUInt16BE(0) % this.dims;
        const sign = (digest[2] & 1) === 0 ? 1 : -1;
        vec[bucket] += sign;
      }
      return l2Normalize(vec);
    });
  }
}

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  readonly name = "gemini";
  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async embed(
    texts: string[],
    taskType: EmbedTaskType = "document",
  ): Promise<number[][]> {
    if (texts.length === 0) return [];
    const results: number[][] = [];
    const geminiTask =
      taskType === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT";

    for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
      const batch = texts.slice(i, i + EMBED_BATCH_SIZE);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:batchEmbedContents`;

      const res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": this.apiKey,
        },
        body: JSON.stringify({
          requests: batch.map((text) => ({
            model: `models/${this.model}`,
            content: { parts: [{ text }] },
            taskType: geminiTask,
          })),
        }),
      });

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(
          `Gemini embedding error (${res.status}): ${body.slice(0, 200)}`,
        );
      }

      const data = (await res.json()) as {
        embeddings?: Array<{ values?: number[] }>;
      };
      if (!data.embeddings || data.embeddings.length !== batch.length) {
        throw new Error("Unexpected Gemini embedding response shape");
      }
      for (const item of data.embeddings) {
        if (!item.values?.length) {
          throw new Error("Empty embedding vector returned by Gemini");
        }
        results.push(item.values);
      }
    }

    return results;
  }
}

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly name = "openai";
  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const results: number[][] = [];

    for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
      const batch = texts.slice(i, i + EMBED_BATCH_SIZE);
      const res = await fetch("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({ model: this.model, input: batch }),
      });

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(
          `OpenAI embedding error (${res.status}): ${body.slice(0, 200)}`,
        );
      }

      const data = (await res.json()) as {
        data?: Array<{ index: number; embedding: number[] }>;
      };
      if (!data.data || data.data.length !== batch.length) {
        throw new Error("Unexpected OpenAI embedding response shape");
      }
      const sorted = [...data.data].sort((a, b) => a.index - b.index);
      for (const item of sorted) {
        results.push(item.embedding);
      }
    }

    return results;
  }
}

export function createEmbeddingProvider(config: AppConfig): EmbeddingProvider {
  if (config.EMBEDDING_PROVIDER === "mock") {
    return new MockEmbeddingProvider();
  }
  if (config.EMBEDDING_PROVIDER === "openai") {
    return new OpenAIEmbeddingProvider(
      config.OPENAI_API_KEY!,
      config.OPENAI_EMBEDDING_MODEL,
    );
  }
  return new GeminiEmbeddingProvider(
    config.GEMINI_API_KEY!,
    config.GEMINI_EMBEDDING_MODEL,
  );
}

export function serializeFloat32Vector(vec: number[]): Buffer {
  const f32 = new Float32Array(vec);
  return Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
}

export function deserializeFloat32Vector(buf: Buffer): Float32Array {
  return new Float32Array(
    buf.buffer,
    buf.byteOffset,
    buf.byteLength / Float32Array.BYTES_PER_ELEMENT,
  );
}
