import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { formatMarkdownTable, type Block, type ParseResult } from "./types.js";

interface TextSpan {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Segment {
  text: string;
  xStart: number;
  xEnd: number;
}

interface VisualLine {
  y: number;
  height: number;
  segments: Segment[];
}

const BULLET_ONLY_RE = /^(?:[●•◦▪▫‣⁃\-*]|\d+[.)])$/;

function buildVisualLines(items: TextSpan[]): VisualLine[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);

  const rowGroups: TextSpan[][] = [];
  for (const item of sorted) {
    const lastGroup = rowGroups[rowGroups.length - 1];
    if (!lastGroup) {
      rowGroups.push([item]);
      continue;
    }
    const avgY = lastGroup.reduce((s, t) => s + t.y, 0) / lastGroup.length;
    const tol = Math.max(3, item.height * 0.35);
    if (Math.abs(item.y - avgY) <= tol) {
      lastGroup.push(item);
    } else {
      rowGroups.push([item]);
    }
  }

  return rowGroups
    .map((group) => {
      group.sort((a, b) => a.x - b.x);
      const avgY = group.reduce((s, t) => s + t.y, 0) / group.length;
      const maxH = Math.max(...group.map((t) => t.height), 10);

      const segments: Segment[] = [];
      for (const span of group) {
        const text = span.str.replace(/\s+/g, " ").trim();
        if (!text) continue;
        const prev = segments[segments.length - 1];
        const gap = prev ? span.x - prev.xEnd : Infinity;
        const colGapThreshold = Math.max(12, maxH * 1.1);
        if (prev && gap < colGapThreshold) {
          const joiner = gap > Math.max(1.5, maxH * 0.12) ? " " : "";
          prev.text += joiner + text;
          prev.xEnd = Math.max(prev.xEnd, span.x + span.width);
        } else {
          segments.push({ text, xStart: span.x, xEnd: span.x + span.width });
        }
      }

      // Merge bullet glyphs with their text so bulleted lists don't trigger 2-column table detection.
      if (segments.length === 2 && BULLET_ONLY_RE.test(segments[0].text)) {
        const merged: Segment = {
          text: `${segments[0].text} ${segments[1].text}`,
          xStart: segments[0].xStart,
          xEnd: segments[1].xEnd,
        };
        return { y: avgY, height: maxH, segments: [merged] };
      }

      return { y: avgY, height: maxH, segments };
    })
    .filter((line) => line.segments.length > 0);
}

/** Finds vertical whitespace gutters across a table block's segments to split columns accurately. */
function findColumnBounds(lines: VisualLine[]): Array<[number, number]> {
  const segs = lines.flatMap((l) => l.segments);
  if (segs.length === 0) return [];
  const intervals = segs
    .map((s) => [s.xStart, s.xEnd] as [number, number])
    .sort((a, b) => a[0] - b[0]);

  const merged: Array<[number, number]> = [];
  for (const [start, end] of intervals) {
    const last = merged[merged.length - 1];
    // Require at least a 6pt vertical gutter so slightly overlapping padded text stays in separate columns.
    if (last && start <= last[1] + 6) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

function assignColumn(seg: Segment, colBounds: Array<[number, number]>): number {
  const center = (seg.xStart + seg.xEnd) / 2;
  for (let i = 0; i < colBounds.length; i++) {
    if (center >= colBounds[i][0] - 6 && center <= colBounds[i][1] + 6) {
      return i;
    }
  }
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < colBounds.length; i++) {
    const colMid = (colBounds[i][0] + colBounds[i][1]) / 2;
    const dist = Math.abs(center - colMid);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function renderTableRegion(lines: VisualLine[]): string | null {
  const colBounds = findColumnBounds(lines);
  if (colBounds.length < 2) return null;

  const logicalRows: string[][] = [];
  let prevY = lines[0].y;

  for (const line of lines) {
    const dy = prevY - line.y;
    prevY = line.y;

    const lineCells = new Map<number, string>();
    for (const seg of line.segments) {
      const col = assignColumn(seg, colBounds);
      const existing = lineCells.get(col);
      lineCells.set(col, existing ? `${existing} ${seg.text}` : seg.text);
    }

    const activeRow = logicalRows[logicalRows.length - 1];
    const isMultiColLine = lineCells.size >= 2;
    const col0AlreadyFilled = activeRow ? activeRow[0].length > 0 : false;
    const lineHasCol0 = lineCells.has(0);

    // Merge wrapped single-column sub-lines (including vertically centered labels) into the active row.
    const shouldMergeIntoActive =
      Boolean(activeRow) &&
      !isMultiColLine &&
      dy <= line.height * 1.65 &&
      !(col0AlreadyFilled && lineHasCol0);

    if (shouldMergeIntoActive && activeRow) {
      for (const [col, text] of lineCells.entries()) {
        activeRow[col] = activeRow[col] ? `${activeRow[col]} ${text}` : text;
      }
    } else {
      const row = Array.from({ length: colBounds.length }, () => "");
      for (const [col, text] of lineCells.entries()) {
        row[col] = text;
      }
      logicalRows.push(row);
    }
  }

  if (logicalRows.length < 2) return null;
  const [header, ...body] = logicalRows;
  return formatMarkdownTable(header, body);
}

function median(nums: number[]): number {
  if (nums.length === 0) return 11;
  const sorted = [...nums].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Groups multi-cell rows plus wrapped cell lines that stay inside column gutters. */
function findTableRegions(
  lines: VisualLine[],
  bodyHeight: number,
): Array<[number, number]> {
  const isHeading = (l: VisualLine) =>
    l.height >= bodyHeight * 1.25 && l.segments.map((s) => s.text).join(" ").length <= 160;

  const regions: Array<[number, number]> = [];
  let i = 0;

  while (i < lines.length) {
    if (lines[i].segments.length < 2 || isHeading(lines[i])) {
      i++;
      continue;
    }

    let end = i + 1;
    let multiCellCount = 1;
    let probe = i + 1;

    while (probe < lines.length && probe - end <= 8) {
      if (isHeading(lines[probe])) break;
      const candidateSlice = lines.slice(i, probe + 1);
      if (findColumnBounds(candidateSlice).length < 2) break;

      if (lines[probe].segments.length >= 2) {
        end = probe + 1;
        multiCellCount++;
      } else {
        // Include wrapped single-cell continuation lines between multi-cell rows, or right below the last row.
        const dy = lines[probe - 1].y - lines[probe].y;
        const hasNextMulti = lines
          .slice(probe + 1, Math.min(lines.length, probe + 5))
          .some((l) => !isHeading(l) && l.segments.length >= 2);
        if (hasNextMulti || dy <= lines[probe].height * 1.65) {
          end = probe + 1;
        } else {
          break;
        }
      }
      probe++;
    }

    if (multiCellCount >= 2) {
      regions.push([i, end]);
      i = end;
    } else {
      i++;
    }
  }

  return regions;
}

export async function parsePdf(buffer: Buffer): Promise<ParseResult> {
  const data = new Uint8Array(buffer);
  const loadingTask = pdfjs.getDocument({ data, verbosity: 0 });
  const doc = await loadingTask.promise;
  const blocks: Block[] = [];
  const warnings: string[] = [];

  try {
    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      const page = await doc.getPage(pageNum);
      const content = await page.getTextContent();

      const spans: TextSpan[] = [];
      for (const item of content.items) {
        if (!("str" in item)) continue;
        const text = item.str.trim();
        if (!text) continue;
        spans.push({
          str: item.str,
          x: item.transform[4],
          y: item.transform[5],
          width: item.width,
          height: Math.abs(item.height) || Math.abs(item.transform[0]) || 11,
        });
      }

      const charCount = spans.reduce(
        (sum, s) => sum + s.str.replace(/\s+/g, "").length,
        0,
      );
      if (charCount < 20) {
        warnings.push(
          `Page ${pageNum} has almost no extractable text (may be scanned or need OCR).`,
        );
        if (charCount === 0) continue;
      }

      const lines = buildVisualLines(spans);
      const bodyHeight = median(lines.map((l) => l.height));
      const tableRegions = findTableRegions(lines, bodyHeight);
      const regionByStart = new Map(tableRegions);

      let idx = 0;
      let textBuf: string[] = [];
      let prevTextY: number | null = null;
      let prevHeadingY: number | null = null;
      let prevHeadingHeight = 0;

      const flushText = () => {
        if (textBuf.length > 0) {
          blocks.push({ text: textBuf.join("\n"), page: pageNum, kind: "text" });
          textBuf = [];
        }
        prevTextY = null;
      };

      while (idx < lines.length) {
        const regionEnd = regionByStart.get(idx);
        if (regionEnd !== undefined) {
          const tableMd = renderTableRegion(lines.slice(idx, regionEnd));
          if (tableMd) {
            flushText();
            prevHeadingY = null;
            blocks.push({ text: tableMd, page: pageNum, kind: "table" });
            idx = regionEnd;
            continue;
          }
        }

        const line = lines[idx];
        const lineText = line.segments.map((s) => s.text).join(" ");
        if (line.height >= bodyHeight * 1.25 && lineText.length <= 160) {
          flushText();
          const lastBlock = blocks[blocks.length - 1];
          if (
            lastBlock?.kind === "heading" &&
            lastBlock.page === pageNum &&
            prevHeadingY !== null &&
            prevHeadingY - line.y <= Math.max(prevHeadingHeight, line.height) * 1.6
          ) {
            lastBlock.text = `${lastBlock.text} ${lineText}`;
          } else {
            blocks.push({ text: lineText, page: pageNum, kind: "heading" });
          }
          prevHeadingY = line.y;
          prevHeadingHeight = line.height;
        } else {
          prevHeadingY = null;
          if (prevTextY !== null && prevTextY - line.y > line.height * 1.8) {
            flushText();
          }
          textBuf.push(lineText);
          prevTextY = line.y;
        }
        idx++;
      }
      flushText();
    }
  } finally {
    await loadingTask.destroy();
  }

  return { blocks, warnings };
}
