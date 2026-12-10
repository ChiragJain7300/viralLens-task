import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../config.js";
import { parseDocument } from "./parse.js";

/** Builds a minimal valid PDF from raw PDF page content streams. */
function buildPdf(pageStreams: string[]): Buffer {
  const objects: string[] = [];
  const pageObjNums: number[] = [];

  // 1: Catalog, 2: Pages, 3: Helvetica font
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push(""); // placeholder for 2 0 obj
  objects.push(
    "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  );

  let nextId = 4;
  for (const stream of pageStreams) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageObjNums.push(pageId);
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  }

  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageObjNums.length} >>\nendobj\n`;

  let body = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, "utf8"));
    body += obj;
  }
  const xrefOffset = Buffer.byteLength(body, "utf8");
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(body, "utf8");
}

/** Builds a minimal uncompressed ZIP archive (used to construct a real .docx fixture). */
function buildZip(entries: Array<{ name: string; content: string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const dataBuf = Buffer.from(entry.content, "utf8");
    const crc = zlib.crc32(dataBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, nameBuf, dataBuf);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function buildDocxFixture(): Buffer {
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Leave Policy</w:t></w:r></w:p>
    <w:p><w:r><w:t>Full-time employees accrue PTO monthly.</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Tenure</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Annual Days</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>0-2 years</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>15</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>3+ years</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>20</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`;

  return buildZip([
    { name: "[Content_Types].xml", content: contentTypes },
    { name: "_rels/.rels", content: rels },
    { name: "word/document.xml", content: documentXml },
  ]);
}

describe("document parsers", () => {
  it("parses a PDF with a multi-column table into Markdown rows and preserves page numbers", async () => {
    const stream = [
      "BT /F1 18 Tf 1 0 0 1 72 720 Tm (Vendor Summary) Tj ET",
      "BT /F1 11 Tf 1 0 0 1 72 680 Tm (Plan) Tj 1 0 0 1 240 680 Tm (Price) Tj ET",
      "BT /F1 11 Tf 1 0 0 1 72 655 Tm (Starter) Tj 1 0 0 1 240 655 Tm ($19/mo) Tj ET",
      "BT /F1 11 Tf 1 0 0 1 72 630 Tm (Pro) Tj 1 0 0 1 240 630 Tm ($49/mo) Tj ET",
    ].join("\n");
    const pdfBuf = buildPdf([stream]);

    const result = await parseDocument("pdf", pdfBuf);
    expect(result.warnings).toEqual([]);
    expect(result.blocks).toEqual([
      { kind: "heading", page: 1, text: "Vendor Summary" },
      {
        kind: "table",
        page: 1,
        text: "| Plan | Price |\n| --- | --- |\n| Starter | $19/mo |\n| Pro | $49/mo |",
      },
    ]);
  });

  it("flags a no-text PDF page with a warning instead of failing silently", async () => {
    const emptyPdf = buildPdf(["BT ET"]);
    const result = await parseDocument("pdf", emptyPdf);
    expect(result.blocks).toEqual([]);
    expect(result.warnings.length).toBe(1);
    expect(result.warnings[0]).toMatch(/Page 1.*no extractable text/i);
  });

  it("smoke-tests the brief PDF page 1 table including wrapped multi-line cells", async () => {
    const briefPath = path.join(
      REPO_ROOT,
      "ViralLens_Take-Home__Chat_With_Your_Documents.pdf",
    );
    if (!fs.existsSync(briefPath)) return;

    const result = await parseDocument("pdf", fs.readFileSync(briefPath));
    expect(result.warnings).toEqual([]);
    const tableBlock = result.blocks.find((b) => b.kind === "table" && b.page === 1);
    expect(tableBlock).toBeDefined();
    expect(tableBlock!.text).toContain("| Item | Details |");
    expect(tableBlock!.text).toContain(
      "| Stack | TypeScript throughout: a Next.js and Tailwind CSS frontend, an Express backend. Everything else is your choice |",
    );
    expect(result.blocks[0]).toEqual({
      kind: "heading",
      page: 1,
      text: "ViralLens Take-Home: Chat With Your Documents",
    });
  });

  it("parses a DOCX with headings, paragraphs, and a table into Markdown", async () => {
    const docxBuf = buildDocxFixture();
    const result = await parseDocument("docx", docxBuf);

    expect(result.warnings).toEqual([]);
    expect(result.blocks).toEqual([
      { kind: "heading", text: "Leave Policy" },
      { kind: "text", text: "Full-time employees accrue PTO monthly." },
      {
        kind: "table",
        text: "| Tenure | Annual Days |\n| --- | --- |\n| 0-2 years | 15 |\n| 3+ years | 20 |",
      },
    ]);
  });

  it("parses Markdown/TXT into headings, paragraphs, and Markdown tables", async () => {
    const md = [
      "# Security Policy",
      "",
      "All tokens must be rotated quarterly.",
      "",
      "| Role | Access |",
      "| --- | --- |",
      "| Admin | Read/Write |",
      "| Viewer | Read only |",
    ].join("\n");

    const result = await parseDocument("md", Buffer.from(md, "utf8"));
    expect(result.warnings).toEqual([]);
    expect(result.blocks).toEqual([
      { kind: "heading", text: "Security Policy" },
      { kind: "text", text: "All tokens must be rotated quarterly." },
      {
        kind: "table",
        text: "| Role | Access |\n| --- | --- |\n| Admin | Read/Write |\n| Viewer | Read only |",
      },
    ]);
  });

  it("parses CSV with column names, total row count, and caps preview at 200 rows", async () => {
    const lines = ["id,name,note"];
    for (let i = 1; i <= 205; i++) {
      lines.push(`${i},Item ${i},"alpha | beta"`);
    }
    const result = await parseDocument("csv", Buffer.from(lines.join("\n"), "utf8"));

    expect(result.warnings).toEqual([
      "CSV truncated to first 200 of 205 data rows.",
    ]);
    expect(result.blocks).toHaveLength(2);
    expect(result.blocks[0].kind).toBe("text");
    expect(result.blocks[0].text).toContain("CSV columns (3): id, name, note");
    expect(result.blocks[0].text).toContain("Total data rows: 205 (showing first 200)");
    expect(result.blocks[1].kind).toBe("table");
    const tableRows = result.blocks[1].text.split("\n");
    expect(tableRows).toHaveLength(202); // header + separator + 200 rows
    expect(tableRows[2]).toContain("alpha \\| beta");
  });
});
