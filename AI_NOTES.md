# AI Notes

## AI Setup & Main Prompts

This project was built using the phased specification in [agent.md](./agent.md), enforcing strict phase-by-phase commits, test-first invariants, minimal dependencies, and zero secrets in git.

Main prompts / workflow rules used:
1. Reviewed the initial `AGENTS.md` plan against the take-home brief (`ViralLens_Take-Home__Chat_With_Your_Documents.pdf`), tightening PDF table extraction (`pdfjs-dist` coordinate clustering), hybrid search (`FTS5` + vector RRF), safe staging-first document replacement, multi-turn query condensation, and same-origin `/api/*` Next.js rewrites.
2. Executed Phases 0–9 sequentially, verifying `npm test`, `npm run build`, `npm run eval`, and live proxy/disk checks before each commit.
3. Used Gemini (`gemini-embedding-001` and `gemini-2.5-flash`) as the default provider behind `EmbeddingProvider` and `LLMProvider`, paired with deterministic offline mock implementations for fast CI/unit tests.

## Places Where the AI Was Wrong (and How Each Was Caught)

1. **Phase 3 — `pdfjs-dist` cleanup API (`doc.destroy is not a function`)**
   - *What went wrong:* The initial PDF parser called `await doc.destroy()` on the `PDFDocumentProxy` returned by `pdfjs.getDocument(...).promise`.
   - *How it was caught:* Running the parser directly against `ViralLens_Take-Home__Chat_With_Your_Documents.pdf` threw `TypeError: doc.destroy is not a function` under `pdfjs-dist@6.5.438`.
   - *Fix:* Retained the `loadingTask` returned by `pdfjs.getDocument(...)` and called `await loadingTask.destroy()` in the `finally` block.

2. **Phase 3 — PDF multi-line wrapped table cells (`Stack` row)**
   - *What went wrong:* The initial line-adjacency table detector missed rows whose left-column label sat vertically centered across multiple wrapped right-column lines (causing wrapped table rows to break out of the table block).
   - *How it was caught:* Inspected the raw `(x, y, width, height)` text items on page 1 of `ViralLens_Take-Home__Chat_With_Your_Documents.pdf` and saw 3 single-segment continuation lines spanning between `Deadline` and `AI tools`.
   - *Fix:* Switched to vertical whitespace gutter detection (`findColumnBounds`) across candidate regions and merged short single-column continuation lines into the active logical row. Added a regression test directly against page 1 of the brief PDF.

3. **Phase 7 — Single-keyword FTS5 overlap in adversarial cross-user eval**
   - *What went wrong:* When User A asked `"What is the CEO annual bonus target and severance?"` (targeting User B's document), SQLite FTS5 matched User A's unrelated `vendor-sla.docx` on the single generic word `"target"`, and `MockLLMProvider` treated a 1-word overlap (`overlap > 0`) as a valid match, returning the table header instead of refusing.
   - *How it was caught:* The `adversarial-cross-user` case in `npm run eval` failed refusal correctness with `| Severity | Response Target | [1]`.
   - *Fix:* Updated `MockLLMProvider` to skip raw Markdown header lines when scoring answers, incorporate table header column names as context for data rows, weight digit-containing identifiers higher, and require multi-keyword overlap (`>= 2`) on multi-term questions so weak single-word collisions fall back to refusal.
