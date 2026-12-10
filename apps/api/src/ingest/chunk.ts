import type { Block } from "./types.js";

export const TARGET_CHUNK_TOKENS = 800;
export const OVERLAP_TOKENS = 100;

export interface TextChunk {
  ord: number;
  page: number | null;
  heading: string | null;
  text: string;
  tokenCount: number;
}

export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.ceil(trimmed.length / 4);
}

function splitLargeText(
  text: string,
  targetTokens: number,
  overlapTokens: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const chunks: string[] = [];
  let start = 0;

  while (start < words.length) {
    let end = start;
    let charCount = 0;
    while (end < words.length) {
      const nextLen = words[end].length + (end > start ? 1 : 0);
      if (end > start && Math.ceil((charCount + nextLen) / 4) > targetTokens) {
        break;
      }
      charCount += nextLen;
      end++;
    }

    chunks.push(words.slice(start, end).join(" "));
    if (end >= words.length) break;

    // Step backward from `end` by ~overlapTokens worth of words, ensuring forward progress.
    let overlapChars = 0;
    let nextStart = end;
    while (nextStart > start + 1) {
      const wordLen = words[nextStart - 1].length + 1;
      if (Math.ceil((overlapChars + wordLen) / 4) > overlapTokens) break;
      overlapChars += wordLen;
      nextStart--;
    }
    start = nextStart > start ? nextStart : end;
  }

  return chunks;
}

/** Splits an oversized Markdown table by rows while repeating the header + separator on every chunk. */
function splitOversizedTable(
  tableText: string,
  targetTokens: number,
): string[] {
  const lines = tableText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length <= 2) return [tableText];

  const headerPrefix = `${lines[0]}\n${lines[1]}`;
  const prefixTokens = estimateTokens(headerPrefix);
  const bodyRows = lines.slice(2);

  const chunks: string[] = [];
  let currentRows: string[] = [];
  let currentTokens = prefixTokens;

  for (const row of bodyRows) {
    const rowTokens = estimateTokens(row);
    if (currentRows.length > 0 && currentTokens + rowTokens > targetTokens) {
      chunks.push(`${headerPrefix}\n${currentRows.join("\n")}`);
      currentRows = [row];
      currentTokens = prefixTokens + rowTokens;
    } else {
      currentRows.push(row);
      currentTokens += rowTokens;
    }
  }

  if (currentRows.length > 0) {
    chunks.push(`${headerPrefix}\n${currentRows.join("\n")}`);
  }

  return chunks;
}

function tailOverlapText(text: string, overlapTokens: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";

  let chars = 0;
  let idx = words.length;
  while (idx > 0) {
    const wLen = words[idx - 1].length + 1;
    if (Math.ceil((chars + wLen) / 4) > overlapTokens) break;
    chars += wLen;
    idx--;
  }
  return words.slice(idx).join(" ");
}

/**
 * Converts parsed blocks into overlapping chunks (~800 tokens, ~100 overlap)
 * while keeping tables intact whenever possible and preserving page + heading metadata.
 */
export function chunkBlocks(
  blocks: Block[],
  targetTokens = TARGET_CHUNK_TOKENS,
  overlapTokens = OVERLAP_TOKENS,
): TextChunk[] {
  const result: TextChunk[] = [];
  let currentHeading: string | null = null;
  let bufText = "";
  let bufPage: number | null = null;
  let bufHeading: string | null = null;

  const pushChunk = (text: string, page: number | null, heading: string | null) => {
    const clean = text.trim();
    if (!clean) return;
    result.push({
      ord: result.length,
      page,
      heading,
      text: clean,
      tokenCount: estimateTokens(clean),
    });
  };

  const flushBuffer = (carryOverlap: boolean) => {
    if (!bufText.trim()) {
      bufText = "";
      bufPage = null;
      bufHeading = null;
      return;
    }
    const clean = bufText.trim();
    pushChunk(clean, bufPage, bufHeading);
    if (carryOverlap) {
      const overlap = tailOverlapText(clean, overlapTokens);
      bufText = overlap;
      // Overlap inherits heading; page updates when the next block arrives if needed.
      bufHeading = currentHeading;
    } else {
      bufText = "";
      bufPage = null;
      bufHeading = null;
    }
  };

  for (const block of blocks) {
    if (block.kind === "heading") {
      flushBuffer(false);
      currentHeading = block.text.trim() || currentHeading;
      continue;
    }

    const blockPage = block.page ?? null;

    if (block.kind === "table") {
      // Never mix or split a table unless it exceeds targetTokens by itself.
      flushBuffer(false);
      if (estimateTokens(block.text) <= targetTokens) {
        pushChunk(block.text, blockPage, currentHeading);
      } else {
        for (const subTable of splitOversizedTable(block.text, targetTokens)) {
          pushChunk(subTable, blockPage, currentHeading);
        }
      }
      continue;
    }

    // Text block
    const blockTokens = estimateTokens(block.text);
    if (blockTokens > targetTokens) {
      flushBuffer(false);
      for (const piece of splitLargeText(block.text, targetTokens, overlapTokens)) {
        pushChunk(piece, blockPage, currentHeading);
      }
      continue;
    }

    const candidate = bufText ? `${bufText}\n\n${block.text}` : block.text;
    if (bufText && estimateTokens(candidate) > targetTokens) {
      flushBuffer(true);
      bufText = bufText ? `${bufText}\n\n${block.text}` : block.text;
      bufPage = bufPage ?? blockPage;
      bufHeading = currentHeading;
    } else {
      bufText = candidate;
      if (bufPage === null) bufPage = blockPage;
      if (bufHeading === null) bufHeading = currentHeading;
    }
  }

  flushBuffer(false);
  return result;
}
