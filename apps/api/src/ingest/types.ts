export type BlockKind = "text" | "table" | "heading";

export interface Block {
  text: string;
  page?: number;
  kind: BlockKind;
}

export interface ParseResult {
  blocks: Block[];
  warnings: string[];
}

export function formatMarkdownTable(headers: string[], rows: string[][]): string {
  const colCount = Math.max(
    headers.length,
    ...rows.map((r) => r.length),
    1,
  );
  const escapeCell = (val: string | undefined) =>
    (val ?? "").replace(/\s*\r?\n\s*/g, " ").replace(/\|/g, "\\|").trim();

  const padRow = (cells: string[]) => {
    const out: string[] = [];
    for (let i = 0; i < colCount; i++) {
      out.push(escapeCell(cells[i]));
    }
    return `| ${out.join(" | ")} |`;
  };

  const sep = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
  return [padRow(headers), sep, ...rows.map(padRow)].join("\n");
}
