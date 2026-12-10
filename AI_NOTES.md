# AI Notes

Log of AI setup, main prompts, and places where the AI was wrong and how each was caught.

- **Setup**: Build workflow and guardrails are defined in [agent.md](./agent.md).
- **Catch 1 (Phase 3 — `pdfjs-dist` cleanup API)**: Initially called `await doc.destroy()` after extracting PDF pages, which threw `TypeError: doc.destroy is not a function` when tested against `ViralLens_Take-Home__Chat_With_Your_Documents.pdf` under `pdfjs-dist@6`. Fixed by holding the `loadingTask` returned by `pdfjs.getDocument(...)` and calling `await loadingTask.destroy()` in `finally`.
- **Catch 2 (Phase 3 — PDF multi-line wrapped table cells)**: A naive single-gap check missed multi-line wrapped table cells where the label sits vertically centered between wrapped right-column lines (like the `Stack` row in the brief PDF). Caught by inspecting the raw `(x, y)` coordinates of page 1 and switching to vertical whitespace gutter detection (`findColumnBounds`) plus sub-line merging.

