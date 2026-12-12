# AI Notes

## AI Setup & Main Prompts

This project was built using the phased specification in [agent.md](./agent.md), enforcing strict phase-by-phase commits, test-first invariants, minimal dependencies, and zero secrets in git.

Main prompts / workflow rules used:
1. Reviewed the initial `AGENTS.md` plan against the take-home brief (`ViralLens_Take-Home__Chat_With_Your_Documents.pdf`), tightening PDF table extraction (`pdfjs-dist` coordinate clustering), hybrid search (`FTS5` + vector RRF), safe staging-first document replacement, multi-turn query condensation, and same-origin `/api/*` Next.js rewrites.
2. Executed Phases 0–9 sequentially, verifying `npm test`, `npm run build`, `npm run eval`, and live proxy/disk checks before each commit.
3. Used Gemini (`gemini-embedding-001` and `gemini-2.5-flash`) as the default provider behind `EmbeddingProvider` and `LLMProvider`, paired with deterministic offline mock implementations for fast CI/unit tests.
