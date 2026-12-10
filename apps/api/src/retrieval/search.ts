import type Database from "better-sqlite3";
import {
  deserializeFloat32Vector,
  type EmbeddingProvider,
} from "../providers/embeddings.js";

export const DEFAULT_TOP_K = 6;
export const DEFAULT_MIN_VECTOR_SCORE = 0.2;
const RRF_K = 60;

const QUERY_STOPWORDS = new Set([
  "a", "about", "an", "and", "are", "as", "at", "be", "by", "can", "did", "do", "does",
  "for", "from", "had", "has", "have", "how", "i", "in", "is", "it", "me", "my",
  "of", "on", "or", "please", "tell", "that", "the", "their", "them", "there",
  "these", "this", "to", "us", "was", "we", "were", "what", "when", "where",
  "which", "who", "why", "will", "with", "would", "you", "your",
]);

export interface SearchHit {
  chunkId: string;
  documentId: string;
  documentName: string;
  page: number | null;
  heading: string | null;
  text: string;
  vectorScore: number;
  ftsRank: number | null;
  rrfScore: number;
}

export interface SearchOptions {
  k?: number;
  minVectorScore?: number;
}

export function cosineSimilarity(
  a: readonly number[] | Float32Array,
  b: readonly number[] | Float32Array,
): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

/** Converts an arbitrary user question into a safe FTS5 OR query over quoted terms. */
export function buildFtsQuery(rawQuery: string): string | null {
  const tokens = rawQuery
    .match(/[A-Za-z0-9][A-Za-z0-9._-]*/g)
    ?.map((t) => t.replace(/"/g, ""))
    .filter(Boolean);

  if (!tokens || tokens.length === 0) return null;

  const contentTokens = tokens.filter(
    (t) => !QUERY_STOPWORDS.has(t.toLowerCase()),
  );
  const selected = contentTokens.length > 0 ? contentTokens : tokens;
  const unique = [...new Set(selected.map((t) => t.toLowerCase()))];

  return unique.map((t) => `"${t}"`).join(" OR ");
}

interface CandidateEmbeddingRow {
  chunk_id: string;
  document_id: string;
  document_name: string;
  page: number | null;
  heading: string | null;
  text: string;
  vector: Buffer;
}

interface FtsRow {
  chunk_id: string;
  document_id: string;
  document_name: string;
  page: number | null;
  heading: string | null;
  text: string;
  bm25_score: number;
}

/**
 * Hybrid retrieval (vector cosine + SQLite FTS5 fused via RRF), strictly scoped
 * by `user_id` and `status = 'ready'` in SQL. Returns `[]` when nothing clears the floor.
 */
export async function searchChunks(
  db: Database.Database,
  embeddingProvider: EmbeddingProvider,
  userId: string,
  query: string,
  options: SearchOptions = {},
): Promise<SearchHit[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const k = options.k ?? DEFAULT_TOP_K;
  const minVectorScore = options.minVectorScore ?? DEFAULT_MIN_VECTOR_SCORE;
  const candidateLimit = Math.max(k * 4, 24);

  // Filter strictly by user_id and status='ready' in SQL, never in JS after loading.
  const embeddingRows = db
    .prepare(
      `SELECT c.id AS chunk_id, c.document_id, d.name AS document_name,
              c.page, c.heading, c.text, e.vector
       FROM embeddings e
       JOIN chunks c ON c.id = e.chunk_id
       JOIN documents d ON d.id = c.document_id
       WHERE e.user_id = ?
         AND c.user_id = ?
         AND d.user_id = ?
         AND d.status = 'ready'`,
    )
    .all(userId, userId, userId) as CandidateEmbeddingRow[];

  if (embeddingRows.length === 0) return [];

  const [queryVector] = await embeddingProvider.embed([trimmed], "query");
  if (!queryVector) return [];

  const vectorScored = embeddingRows
    .map((row) => ({
      row,
      vectorScore: cosineSimilarity(
        queryVector,
        deserializeFloat32Vector(row.vector),
      ),
    }))
    .sort((a, b) => b.vectorScore - a.vectorScore);

  const ftsQuery = buildFtsQuery(trimmed);
  let ftsRows: FtsRow[] = [];
  if (ftsQuery) {
    ftsRows = db
      .prepare(
        `SELECT c.id AS chunk_id, c.document_id, d.name AS document_name,
                c.page, c.heading, c.text, bm25(chunks_fts) AS bm25_score
         FROM chunks_fts
         JOIN chunks c ON c.id = chunks_fts.chunk_id
         JOIN documents d ON d.id = c.document_id
         WHERE chunks_fts MATCH ?
           AND chunks_fts.user_id = ?
           AND c.user_id = ?
           AND d.user_id = ?
           AND d.status = 'ready'
         ORDER BY bm25_score ASC
         LIMIT ?`,
      )
      .all(ftsQuery, userId, userId, userId, candidateLimit) as FtsRow[];
  }

  const bestVectorScore = vectorScored[0]?.vectorScore ?? 0;
  // Short-circuit unrelated queries when both semantic similarity and keyword match miss.
  if (ftsRows.length === 0 && bestVectorScore < minVectorScore) {
    return [];
  }

  const merged = new Map<string, SearchHit>();
  const topVector = vectorScored.slice(0, candidateLimit);

  for (let i = 0; i < topVector.length; i++) {
    const item = topVector[i];
    // Skip negative/near-zero noise unless it was also matched by FTS5.
    if (item.vectorScore < minVectorScore && ftsRows.length === 0) continue;
    merged.set(item.row.chunk_id, {
      chunkId: item.row.chunk_id,
      documentId: item.row.document_id,
      documentName: item.row.document_name,
      page: item.row.page,
      heading: item.row.heading,
      text: item.row.text,
      vectorScore: item.vectorScore,
      ftsRank: null,
      rrfScore: 1 / (RRF_K + i + 1),
    });
  }

  const vectorScoreById = new Map(
    vectorScored.map((v) => [v.row.chunk_id, v.vectorScore]),
  );

  for (let i = 0; i < ftsRows.length; i++) {
    const row = ftsRows[i];
    const rrfBonus = 1 / (RRF_K + i + 1);
    const existing = merged.get(row.chunk_id);
    if (existing) {
      existing.ftsRank = i + 1;
      existing.rrfScore += rrfBonus;
    } else {
      merged.set(row.chunk_id, {
        chunkId: row.chunk_id,
        documentId: row.document_id,
        documentName: row.document_name,
        page: row.page,
        heading: row.heading,
        text: row.text,
        vectorScore: vectorScoreById.get(row.chunk_id) ?? 0,
        ftsRank: i + 1,
        rrfScore: rrfBonus,
      });
    }
  }

  return [...merged.values()]
    .sort((a, b) => b.rrfScore - a.rrfScore || b.vectorScore - a.vectorScore)
    .slice(0, k);
}
