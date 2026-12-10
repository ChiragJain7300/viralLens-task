import mammoth from "mammoth";
import { parse as parseCsvSync } from "csv-parse/sync";
import { parse as parseHtml, type HTMLElement, NodeType } from "node-html-parser";
import { parsePdf } from "./pdf.js";
import { formatMarkdownTable, type Block, type ParseResult } from "./types.js";

const CSV_ROW_LIMIT = 200;

function extractHtmlTable(tableEl: HTMLElement): string | null {
  const rowEls = tableEl.querySelectorAll("tr");
  if (rowEls.length === 0) return null;

  const rows = rowEls
    .map((tr) =>
      tr
        .querySelectorAll("th, td")
        .map((cell) => cell.textContent.replace(/\s+/g, " ").trim()),
    )
    .filter((cells) => cells.some((c) => c.length > 0));

  if (rows.length === 0) return null;
  const [header, ...body] = rows;
  return formatMarkdownTable(header, body);
}

function collectHtmlBlocks(node: HTMLElement, blocks: Block[]): void {
  for (const child of node.childNodes) {
    if (child.nodeType !== NodeType.ELEMENT_NODE) continue;
    const el = child as HTMLElement;
    const tag = el.tagName?.toLowerCase();

    if (/^h[1-6]$/.test(tag)) {
      const text = el.textContent.replace(/\s+/g, " ").trim();
      if (text) blocks.push({ text, kind: "heading" });
    } else if (tag === "table") {
      const md = extractHtmlTable(el);
      if (md) blocks.push({ text: md, kind: "table" });
    } else if (tag === "ul" || tag === "ol") {
      const items = el
        .querySelectorAll(":scope > li")
        .map((li, i) => {
          const text = li.textContent.replace(/\s+/g, " ").trim();
          return tag === "ol" ? `${i + 1}. ${text}` : `- ${text}`;
        })
        .filter((line) => line.length > 2);
      if (items.length > 0) blocks.push({ text: items.join("\n"), kind: "text" });
    } else if (tag === "div" || tag === "section" || tag === "article") {
      collectHtmlBlocks(el, blocks);
    } else {
      const text = el.textContent.replace(/\s+/g, " ").trim();
      if (text) blocks.push({ text, kind: "text" });
    }
  }
}

export async function parseDocx(buffer: Buffer): Promise<ParseResult> {
  // convertToHtml preserves DOCX tables accurately; convertToMarkdown flattens them.
  const result = await mammoth.convertToHtml({ buffer });
  const root = parseHtml(result.value);
  const blocks: Block[] = [];
  const warnings: string[] = [];

  collectHtmlBlocks(root, blocks);
  if (blocks.length === 0) {
    warnings.push("DOCX file contains no extractable text.");
  }
  return { blocks, warnings };
}

function isMarkdownTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.includes("|") && (trimmed.startsWith("|") || trimmed.endsWith("|"));
}

function isMarkdownSeparatorRow(line: string): boolean {
  return /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{0,}:?\s*$/.test(line.trim());
}

export function parseTextOrMarkdown(buffer: Buffer): ParseResult {
  const text = buffer.toString("utf8").replace(/^\uFEFF/, "");
  const lines = text.split(/\r?\n/);
  const blocks: Block[] = [];
  const warnings: string[] = [];

  let paraBuf: string[] = [];
  const flushPara = () => {
    const joined = paraBuf.join("\n").trim();
    if (joined) blocks.push({ text: joined, kind: "text" });
    paraBuf = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const headingMatch = line.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      flushPara();
      blocks.push({ text: headingMatch[1].trim(), kind: "heading" });
      i++;
      continue;
    }

    if (
      i + 1 < lines.length &&
      isMarkdownTableRow(line) &&
      isMarkdownSeparatorRow(lines[i + 1])
    ) {
      flushPara();
      const tableLines = [line.trim(), lines[i + 1].trim()];
      i += 2;
      while (i < lines.length && isMarkdownTableRow(lines[i])) {
        tableLines.push(lines[i].trim());
        i++;
      }
      blocks.push({ text: tableLines.join("\n"), kind: "table" });
      continue;
    }

    if (line.trim() === "") {
      flushPara();
    } else {
      paraBuf.push(line);
    }
    i++;
  }
  flushPara();

  if (blocks.length === 0) {
    warnings.push("Text file contains no content.");
  }
  return { blocks, warnings };
}

export function parseCsv(buffer: Buffer): ParseResult {
  const raw = buffer.toString("utf8");
  const rows = parseCsvSync(raw, {
    relax_column_count: true,
    skip_empty_lines: true,
    bom: true,
  }) as string[][];

  if (rows.length === 0) {
    return { blocks: [], warnings: ["CSV file is empty."] };
  }

  const headers = rows[0].map((h) => h.trim());
  const dataRows = rows.slice(1);
  const shownRows = dataRows.slice(0, CSV_ROW_LIMIT);
  const warnings: string[] = [];

  if (dataRows.length > CSV_ROW_LIMIT) {
    warnings.push(
      `CSV truncated to first ${CSV_ROW_LIMIT} of ${dataRows.length} data rows.`,
    );
  }

  const summary = [
    `CSV columns (${headers.length}): ${headers.join(", ")}`,
    `Total data rows: ${dataRows.length}${
      dataRows.length > CSV_ROW_LIMIT
        ? ` (showing first ${CSV_ROW_LIMIT})`
        : ""
    }`,
  ].join("\n");

  const blocks: Block[] = [{ text: summary, kind: "text" }];
  if (shownRows.length > 0) {
    blocks.push({
      text: formatMarkdownTable(headers, shownRows),
      kind: "table",
    });
  }

  return { blocks, warnings };
}

/** Pure parser entrypoint: extracts structured blocks and warnings without touching the DB. */
export async function parseDocument(
  ext: string,
  buffer: Buffer,
): Promise<ParseResult> {
  switch (ext.toLowerCase()) {
    case "pdf":
      return parsePdf(buffer);
    case "docx":
      return parseDocx(buffer);
    case "txt":
    case "md":
      return parseTextOrMarkdown(buffer);
    case "csv":
      return parseCsv(buffer);
    default:
      throw new Error(`Unsupported document extension: ${ext}`);
  }
}
