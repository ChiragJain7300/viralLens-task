# DocVault — Chat With Your Documents

DocVault is a multi-user document Q&A application built from scratch in TypeScript with Next.js, Tailwind CSS, Express, and SQLite. Users sign up, upload their own PDF, DOCX, TXT, MD, or CSV files, and ask plain-language questions answered strictly from their own documents with collapsible source citations. When evidence is missing, the system refuses instead of guessing, isolates every query by `user_id` in SQL, replaces old document versions atomically, and permanently deletes files and vectors when removed.

## How to run locally

### Prerequisites
- Node.js 22+ (tested on Node 24) and npm 10+
- A `GEMINI_API_KEY` from Google AI Studio (or `EMBEDDING_PROVIDER=mock` / `LLM_PROVIDER=mock` for offline evaluation)

### Option 1: One-command local dev (`npm run dev`)
1. Copy `.env.example` to `.env` and set `SESSION_SECRET` (at least 16 random characters) and `GEMINI_API_KEY`:
   ```bash
   cp .env.example .env
   ```
2. Install dependencies and start both the Express API and Next.js web app:
   ```bash
   npm install && npm run dev
   ```
3. Open `http://localhost:3000`.
   - Next.js rewrites `/api/*` to the Express API (`http://127.0.0.1:4000`), keeping `httpOnly`, `sameSite=lax` session cookies same-origin.
   - If port `3000` is occupied locally, set `WEB_PORT=3005 npm run dev` (and update `WEB_ORIGIN=http://localhost:3005` in `.env`).

### Option 2: Single-container production run (`docker compose up`)
1. Fill `.env` from `.env.example` (`SESSION_SECRET`, `GEMINI_API_KEY`).
2. Build and start:
   ```bash
   docker compose up --build
   ```
3. Open `http://localhost:3000`. SQLite and uploaded files persist in `./data`.

### Useful commands
- `npm test` — runs all unit and integration tests (`vitest`)
- `npm run eval` — runs the 10-case RAG evaluation suite (add `-- --mock` to force offline mode)
- `npm run build` — compiles `apps/api` and builds `apps/web`

## How it works

```
Upload (PDF/DOCX/TXT/MD/CSV)
  │
  ▼
[Ingest]  Parse blocks (pdfjs-dist x/y tables, mammoth HTML->MD, csv-parse)
  │       └─► Chunk (~800 tok, 100 overlap; split huge tables by row w/ header)
  │       └─► Batch embed (64/req) -> Float32 BLOBs + SQLite FTS5 triggers
  │       └─► Same filename or Replace? Stage -> parse+embed -> atomic SQL swap -> unlink old file
  ▼
[Retrieve] Query -> optional follow-up condensation -> Embed + FTS5 query
  │       └─► SQL filter: WHERE user_id = ? AND status = 'ready'
  │       └─► Cosine similarity + BM25 fused via Reciprocal Rank Fusion (RRF)
  │       └─► Below conservative floor & 0 FTS hits -> fixed refusal (LLM skipped)
  ▼
[Answer]  Numbered <source> blocks + document manifest -> Grounded LLM prompt
          └─► Verify [n] bounds (1..k) -> zero valid citations -> fixed refusal
          └─► Persist conversation & messages -> return answer + collapsible citations
```

## Decisions and trade-offs

- **SQLite (`better-sqlite3`) vs Postgres + pgvector:** Chosen for zero-ops local setup and single-file ACID transactions (via `PRAGMA foreign_keys = ON` + `ON DELETE CASCADE`). Trade-off: single-writer concurrency and in-process memory loading don't scale to millions of chunks across servers without migrating to Postgres + pgvector.
- **Brute-force cosine + SQLite FTS5 hybrid search (RRF):** Pure dense vector search misses exact identifiers (`INV-2026-409`, `Clause 7.4`) on unseen technical documents, and pure cosine thresholds cause false refusals. Combining SQLite `FTS5` BM25 + TS Float32 cosine similarity via Reciprocal Rank Fusion keeps both exact-term and semantic recall high without external services.
- **Chunking (~800 tokens, ~100 overlap, table-preserving):** Small enough for focused citations, large enough to keep context coherent. Tables stay intact in one chunk unless oversized, in which case they split by row while repeating the Markdown header and separator row on every chunk.
- **Versioning rule (stage first, swap atomically):** Re-uploading a matching normalized filename (or clicking **Replace** on any row) parses and embeds the new upload *before* deleting old chunks, FTS rows, or embeddings inside a single SQLite transaction, and removes the old file on disk only after commit. If replacement parsing fails, working v1 chunks remain intact.
- **Two-stage refusal over aggressive pre-LLM cutoffs:** A low retrieval floor (`0.20` cosine when FTS5 also finds 0 matches) short-circuits obviously out-of-domain queries without calling the LLM, while strict prompt instructions plus post-generation citation verification catch borderline or uncited answers and fall back to `"I couldn't find that in your documents."`.
- **Gemini (`gemini-embedding-001` + `gemini-2.5-flash`) behind provider interfaces:** Single API key (`GEMINI_API_KEY`), fast, and low cost, with `OpenAIEmbeddingProvider`, `AnthropicLLMProvider`, and deterministic `MockEmbeddingProvider` / `MockLLMProvider` behind `EmbeddingProvider` and `LLMProvider`.
- **Same-origin Next.js `/api/*` rewrite proxy:** Avoids cross-origin CORS/cookie issues between Next.js and Express in both local development and single-container deployment.

## What I chose not to build (and why)

- **OCR for scanned PDFs:** Heavy native/WASM dependencies (`tesseract.js`) and slow latency; instead, pages with `< 20` extractable characters emit a visible warning on the document row (`may be scanned or need OCR`).
- **Whole-document map-reduce summarization:** Expensive multi-pass LLM calls don't fit a fast v1 Q&A loop; a lightweight document manifest handles `"what documents do I have"` queries, while broad synthesis is left for v2.
- **Document sharing / team workspaces:** The core user requirement is strict single-owner privacy (`user_id` scoping everywhere); multi-tenant ACLs add permission complexity without serving the v1 pain point.
- **Streaming responses, S3 object storage, cross-encoder reranking, and model fine-tuning:** S3 and cross-encoder reranking are straightforward behind the current storage and retrieval boundaries once scale requires them; synchronous JSON answers make post-generation citation validation deterministic.

## Biggest risks

1. **Table misreads on complex PDFs:** Borderless multi-column layouts, rotated text, or merged cells without clear vertical gutters can still misalign columns.
2. **Scanned / image-only PDFs:** Without OCR, image-based PDFs yield 0 chunks (surfaced via row warnings rather than silent failure).
3. **Prompt injection inside untrusted documents:** Documents written by third parties may contain adversarial instructions; mitigated with `<source>` data delimiters, system-prompt framing, and post-generation citation verification, though no LLM prompt guard is 100% immune.
4. **External provider data retention:** Sending chunks to hosted embedding/LLM APIs leaves local disk boundaries; sensitive deployments should use enterprise zero-retention agreements or self-hosted models.
5. **Parser edge cases & brute-force scaling:** Malformed DOCX/PDF streams can throw parser errors (caught per document with `status = 'failed'`), and loading per-user embeddings in JS slows down once a single user accumulates tens of thousands of chunks.

## Places Where the AI Was Wrong (and How I Caught It)

1. **Calling `doc.destroy()` on `pdfjs-dist` (`Phase 3`)**
   The AI wrote `await doc.destroy()` inside the `finally` block to clean up parsed PDFs. When I ran the parser against the take-home PDF itself (`ViralLens_Take-Home__Chat_With_Your_Documents.pdf`), it crashed immediately with `TypeError: doc.destroy is not a function` because `pdfjs-dist` v6 puts `destroy()` on the `loadingTask`, not on the resolved document object. I fixed it by keeping a reference to `loadingTask` and calling `await loadingTask.destroy()` instead.

2. **Breaking multi-line table rows in PDFs (`Phase 3`)**
   The first table detector only grouped lines that sat directly next to another multi-column line. That fell apart on the `Stack` row on page 1 of the brief PDF, where the word "Stack" is vertically centered next to a two-line cell on the right. Looking at the raw `(x, y)` coordinates showed three single-segment lines stacked between the `Deadline` and `AI tools` rows, so the detector split the table in half. I replaced that logic with vertical whitespace gutter detection (`findColumnBounds`) and merged short wrapped continuation lines back into the active row, then added a test directly on page 1 of the brief PDF.

3. **Returning a table header on a 1-word keyword collision (`Phase 7`)**
   In the cross-user eval case, User A asked about User B's `"CEO annual bonus target and severance"`. User A didn't have that document, so it should have refused. Instead, `npm run eval` failed with `| Severity | Response Target | [1]` because FTS5 matched the single word `"target"` inside User A's unrelated `vendor-sla.docx`, and `MockLLMProvider` treated any single-word overlap as enough to answer. I updated the mock scorer to ignore raw table header lines, use column headers only as context for data rows, weight numeric/ID tokens higher, and require at least two matching keywords on multi-word questions so weak single-word hits fall back to a refusal.

## Eval results

Run via `npm run eval` (10 fixture & adversarial cases across a PDF with tables, DOCX with tables, CSV, Markdown with prompt injection, v1→v2 replacement, multi-turn follow-up, cross-user isolation, and out-of-document refusal):

| Metric | Result (`mock/mock`) |
| --- | --- |
| Cases | 10 |
| Retrieval Hit Rate@6 | 100% |
| Citation Validity | 100% |
| Refusal Correctness | 100% |
| Answer Match Rate | 100% |
| Cross-User Leakage | 0 |
| Old-Version Leakage | 0 |

## AI setup

- Build blueprint, stack constraints, and phased acceptance criteria: [agent.md](./agent.md)
- Main prompts, workflow notes, and AI mistakes caught during development: [AI_NOTES.md](./AI_NOTES.md)
