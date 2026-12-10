"use client";

import { Fragment, type ReactNode } from "react";

export interface CitationItem {
  n: number;
  documentId: string;
  documentName: string;
  page: number | null;
  heading: string | null;
  excerpt: string;
}

interface FormattedAnswerProps {
  content: string;
  citations: CitationItem[];
  animate?: boolean;
  onSelectCitation?: (n: number) => void;
}

type Block =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "paragraph"; text: string }
  | { type: "blockquote"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "code"; lang: string; code: string }
  | { type: "table"; headers: string[]; rows: string[][] };

function isTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.includes("|") && (trimmed.startsWith("|") || trimmed.endsWith("|"));
}

function isTableSeparator(line: string): boolean {
  return /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{0,}:?\s*$/.test(line.trim());
}

function splitTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  // Keep escaped pipes (\|) inside cell text rather than splitting columns.
  return trimmed
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replace(/\\\|/g, "|").trim());
}

function parseMarkdownBlocks(markdown: string): Block[] {
  const lines = markdown.split(/\r?\n/);
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    const fenceMatch = line.trim().match(/^```(\S*)/);
    if (fenceMatch) {
      const lang = fenceMatch[1] ?? "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: "code", lang, code: codeLines.join("\n") });
      continue;
    }

    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3;
      blocks.push({ type: "heading", level, text: headingMatch[2].trim() });
      i++;
      continue;
    }

    if (
      i + 1 < lines.length &&
      isTableRow(line) &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableCells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && isTableRow(lines[i])) {
        rows.push(splitTableCells(lines[i]));
        i++;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    if (line.trim().startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ type: "blockquote", text: quoteLines.join("\n") });
      continue;
    }

    const ulMatch = line.match(/^\s*[-*•]\s+(.+)$/);
    if (ulMatch) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*[-*•]\s+(.+)$/);
        if (!m) break;
        items.push(m[1].trim());
        i++;
      }
      blocks.push({ type: "list", ordered: false, items });
      continue;
    }

    const olMatch = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (olMatch) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*\d+[.)]\s+(.+)$/);
        if (!m) break;
        items.push(m[1].trim());
        i++;
      }
      blocks.push({ type: "list", ordered: true, items });
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("```") &&
      !/^#{1,3}\s+/.test(lines[i]) &&
      !lines[i].trim().startsWith(">") &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !(
        i + 1 < lines.length &&
        isTableRow(lines[i]) &&
        isTableSeparator(lines[i + 1])
      )
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: "paragraph", text: paraLines.join("\n") });
    }
  }

  return blocks;
}

function renderInline(
  text: string,
  validCitations: Set<number>,
  onSelectCitation?: (n: number) => void,
): ReactNode[] {
  const tokenRegex =
    /(`[^`]+`|\*\*[^\s*](?:[^*]*[^\s*])?\*\*|\*[^\s*](?:[^*]*[^\s*])?\*|\[(\d+)\])/g;
  const nodes: ReactNode[] = [];
  let lastIdx = 0;
  let key = 0;

  for (const match of text.matchAll(tokenRegex)) {
    const start = match.index ?? 0;
    if (start > lastIdx) {
      nodes.push(text.slice(lastIdx, start));
    }

    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={key++}
          className="rounded bg-stone-200/80 px-1.5 py-0.5 font-mono text-[0.85em] text-stone-900"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={key++} className="font-semibold text-stone-950">
          {renderInline(token.slice(2, -2), validCitations, onSelectCitation)}
        </strong>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={key++} className="italic">
          {renderInline(token.slice(1, -1), validCitations, onSelectCitation)}
        </em>,
      );
    } else if (match[2]) {
      const n = Number.parseInt(match[2], 10);
      if (validCitations.has(n)) {
        nodes.push(
          <button
            key={key++}
            type="button"
            onClick={() => onSelectCitation?.(n)}
            title={`Jump to source [${n}]`}
            className="mx-0.5 inline-flex items-center rounded-md border border-stone-300 bg-white px-1.5 py-0.5 align-baseline text-[11px] font-semibold text-stone-800 shadow-2xs transition-colors hover:border-stone-500 hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-stone-900"
          >
            [{n}]
          </button>,
        );
      } else {
        nodes.push(token);
      }
    }

    lastIdx = start + token.length;
  }

  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }

  return nodes;
}

export function FormattedAnswer({
  content,
  citations,
  animate = false,
  onSelectCitation,
}: FormattedAnswerProps) {
  const blocks = parseMarkdownBlocks(content);
  const validCitations = new Set(citations.map((c) => c.n));

  if (blocks.length === 0) {
    return <p className="whitespace-pre-wrap leading-relaxed">{content}</p>;
  }

  return (
    <div className="space-y-3 text-sm leading-relaxed text-stone-900">
      {blocks.map((block, idx) => {
        const animClass = animate ? "animate-answer-block" : "";
        const animStyle = animate
          ? { animationDelay: `${Math.min(idx * 55, 275)}ms` }
          : undefined;

        if (block.type === "heading") {
          const sizeClass =
            block.level === 1
              ? "text-base font-semibold text-stone-950"
              : block.level === 2
                ? "text-[15px] font-semibold text-stone-950"
                : "text-sm font-semibold text-stone-900";
          return (
            <p key={idx} className={`${sizeClass} ${animClass}`} style={animStyle}>
              {renderInline(block.text, validCitations, onSelectCitation)}
            </p>
          );
        }

        if (block.type === "code") {
          return (
            <pre
              key={idx}
              style={animStyle}
              className={`overflow-x-auto rounded-xl border border-stone-200 bg-stone-900 p-3 font-mono text-xs text-stone-100 ${animClass}`}
            >
              <code>{block.code}</code>
            </pre>
          );
        }

        if (block.type === "blockquote") {
          return (
            <blockquote
              key={idx}
              style={animStyle}
              className={`border-l-2 border-stone-300 pl-3 text-stone-700 ${animClass}`}
            >
              {renderInline(block.text, validCitations, onSelectCitation)}
            </blockquote>
          );
        }

        if (block.type === "list") {
          const ListTag = block.ordered ? "ol" : "ul";
          const listStyle = block.ordered ? "list-decimal" : "list-disc";
          return (
            <ListTag
              key={idx}
              style={animStyle}
              className={`${listStyle} space-y-1.5 pl-5 ${animClass}`}
            >
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx}>
                  {renderInline(item, validCitations, onSelectCitation)}
                </li>
              ))}
            </ListTag>
          );
        }

        if (block.type === "table") {
          return (
            <div
              key={idx}
              style={animStyle}
              className={`overflow-x-auto rounded-xl border border-stone-200 bg-white ${animClass}`}
            >
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-stone-100 text-stone-800">
                  <tr>
                    {block.headers.map((h, hIdx) => (
                      <th
                        key={hIdx}
                        scope="col"
                        className="border-b border-stone-200 px-3 py-2 font-semibold"
                      >
                        {renderInline(h, validCitations, onSelectCitation)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {block.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-stone-50/70">
                      {block.headers.map((_, cIdx) => (
                        <td key={cIdx} className="px-3 py-2 text-stone-700">
                          {renderInline(
                            row[cIdx] ?? "",
                            validCitations,
                            onSelectCitation,
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        const lines = block.text.split("\n");
        return (
          <p key={idx} style={animStyle} className={animClass}>
            {lines.map((line, lIdx) => (
              <Fragment key={lIdx}>
                {lIdx > 0 && <br />}
                {renderInline(line, validCitations, onSelectCitation)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
