# Chat With Your Documents

A private, citation-grounded document Q&A app built from scratch with Next.js, Tailwind CSS, Express, SQLite, and hybrid retrieval.

## Status

Phase 0 scaffold in progress. See [agent.md](./agent.md) for the full phase plan.

## Quickstart (Local)

1. Copy `.env.example` to `.env` and fill in values (`SESSION_SECRET`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start both the web app and API:
   ```bash
   npm run dev
   ```
   - Web: `http://localhost:3000`
   - API health check (via proxy): `http://localhost:3000/api/health` (or direct `http://localhost:4000/health`)

## Eval Results

Run locally via `npm run eval` (10 fixture & adversarial cases across PDF table, DOCX table, CSV, Markdown with prompt injection, v1/v2 replacement, multi-turn follow-up, cross-user isolation, and out-of-document refusal):

| Metric | Result (`mock/mock`) |
| --- | --- |
| Cases | 10 |
| Retrieval Hit Rate@6 | 100% |
| Citation Validity | 100% |
| Refusal Correctness | 100% |
| Answer Match Rate | 100% |
| Cross-User Leakage | 0 |
| Old-Version Leakage | 0 |

## Decisions (WIP)

- **Monorepo**: npm workspaces (`apps/web`, `apps/api`) with one `npm run dev` command.
- **Same-origin API proxy**: Next.js `rewrites` proxy `/api/*` to Express so `httpOnly`, `sameSite=lax` session cookies remain same-origin without cross-site cookie flags.
- **SQLite + in-process hybrid search**: Chosen over Postgres/pgvector or a hosted vector DB for zero-ops local setup; easy to swap later.
- **Env validation**: `apps/api/src/config.ts` validates environment variables with `zod` on startup and fails fast on missing keys.
