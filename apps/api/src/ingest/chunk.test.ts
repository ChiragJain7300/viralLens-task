import { describe, expect, it } from "vitest";
import { chunkBlocks, estimateTokens } from "./chunk.js";
import type { Block } from "./types.js";

describe("chunkBlocks", () => {
  it("keeps a table intact with its page and nearest heading above", () => {
    const blocks: Block[] = [
      { kind: "heading", page: 1, text: "Pricing" },
      { kind: "text", page: 1, text: "Annual plans below." },
      {
        kind: "table",
        page: 1,
        text: "| Tier | Price |\n| --- | --- |\n| Team | $99 |\n| Org | $299 |",
      },
    ];

    const chunks = chunkBlocks(blocks, 800, 100);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toMatchObject({
      ord: 0,
      page: 1,
      heading: "Pricing",
      text: "Annual plans below.",
    });
    expect(chunks[1]).toMatchObject({
      ord: 1,
      page: 1,
      heading: "Pricing",
    });
    expect(chunks[1].text).toContain("| Team | $99 |");
  });

  it("splits an oversized table by rows and repeats the header + separator row", () => {
    const rows = Array.from(
      { length: 40 },
      (_, i) => `| Item-${i + 1} | Description number ${i + 1} with extra detail |`,
    );
    const table = `| Item | Description |\n| --- | --- |\n${rows.join("\n")}`;

    const chunks = chunkBlocks([{ kind: "table", page: 3, text: table }], 120, 20);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      const lines = c.text.split("\n");
      expect(lines[0]).toBe("| Item | Description |");
      expect(lines[1]).toBe("| --- | --- |");
      expect(c.page).toBe(3);
    }
  });

  it("splits oversized text blocks with overlap without losing words", () => {
    const words = Array.from({ length: 400 }, (_, i) => `word${i}`);
    const chunks = chunkBlocks(
      [
        { kind: "heading", page: 2, text: "Long Section" },
        { kind: "text", page: 2, text: words.join(" ") },
      ],
      120,
      20,
    );

    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks[0].heading).toBe("Long Section");
    expect(chunks[0].page).toBe(2);
    expect(estimateTokens(chunks[0].text)).toBeLessThanOrEqual(125);

    const lastWordOfFirst = chunks[0].text.split(" ").pop()!;
    expect(chunks[1].text).toContain(lastWordOfFirst);
    expect(chunks[chunks.length - 1].text).toContain("word399");
  });
});
