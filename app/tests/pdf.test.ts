import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { parsePdf, isPdf, blocksOf, pageTitle, metaTitle } from "../src/core/pdf";
import { line, pdfOf } from "./pdf-of";

const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${n}`, import.meta.url)));
const lib = () => import("pdfjs-dist/legacy/build/pdf.mjs") as unknown as Promise<typeof import("pdfjs-dist")>;

describe("PDF import", () => {
  it("knows a PDF by its first bytes", () => {
    expect(isPdf(fx("ledger.pdf"))).toBe(true);
    expect(isPdf(new Uint8Array([0x50, 0x4b, 3, 4]))).toBe(false);
  });
  it("reads chapters from the outline, keeps every block on one page, and finds the words", async () => {
    const { doc } = await parsePdf(fx("ledger.pdf"), "ab".repeat(32), 1, "ledger.pdf", await lib());
    expect(doc.meta.title).toBe("The Steward's Ledger"); expect(doc.meta.format).toBe("pdf");
    expect(doc.sections.map(s => s.title)).toEqual(["Chapter One: The Ledger", "Chapter Two: Two Columns", "Chapter Three: The Reckoning"]);
    expect(doc.toc.map(t => [t.title, t.section, t.depth])).toEqual([["Chapter One: The Ledger", 0, 0], ["A short section", 0, 1], ["Chapter Two: Two Columns", 1, 0], ["Chapter Three: The Reckoning", 2, 0]]);
    // an outline entry points at the block with its heading, not just its page
    for (const t of doc.toc) expect(doc.sections[t.section].blocks[t.block]).toBe(t.title);
    for (const s of doc.sections) {
      const el = s.html;
      expect((el.match(/data-b="/g) || []).length).toBe(s.blocks.length);
      // the text in each block's html is its plain text
      s.blocks.forEach((t, b) => {
        const m = el.match(new RegExp(`data-b="${b}"[^>]*>(.*?)</p>`));
        const txt = (m?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
        expect(txt).toBe(t);
      });
    }
    const two = doc.sections[1].blocks;
    // the left column comes before the right one, paragraph by paragraph
    const i1 = two.findIndex(t => t.includes("paragraph 1.")), i8 = two.findIndex(t => t.includes("paragraph 8."));
    expect(i1).toBeGreaterThan(0); expect(i8).toBeGreaterThan(i1);
    expect(two.some(t => /^Column text, paragraph 1\. The steward .* twice\.$/.test(t))).toBe(true);
    expect(doc.sections[2].blocks.join(" ")).toContain("settle every account before the frost");
    expect(doc.passages.length).toBeGreaterThan(2);
    expect(doc.passages.every(p => p.text.trim())).toBe(true);
  }, 30000);
  it("a scanned PDF still has its pages, with an empty block on each", async () => {
    const { doc } = await parsePdf(fx("scan.pdf"), "cd".repeat(32), 1, "scan.pdf", await lib());
    expect(doc.sections.length).toBe(1); expect(doc.sections[0].title).toBe("Pages 1 to 2");
    expect(doc.sections[0].blocks).toEqual(["", ""]);
    expect((doc.sections[0].html.match(/class="pdfpage"/g) || []).length).toBe(2);
    expect(doc.passages).toEqual([]);
  }, 30000);
  it("a Japanese PDF that names its fonts and its character map without carrying them has its words", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => { asked.push(u); return new Response(readFileSync(new URL(`..${u}`, import.meta.url))); });
    const text = "吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。", hex = [...text].map(c => c.charCodeAt(0).toString(16).padStart(4, "0")).join(""), body = `BT /F1 14 Tf 40 700 Td <${hex}> Tj ET`;
    const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Count 1 /Kids [3 0 R] >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
      `<< /Length ${body.length} >>\nstream\n${body}\nendstream`, "<< /Type /Font /Subtype /Type0 /BaseFont /HeiseiMin-W3 /Encoding /UniJIS-UTF16-H /DescendantFonts [6 0 R] >>",
      "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HeiseiMin-W3 /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 5 >> /DW 1000 /FontDescriptor 7 0 R >>",
      "<< /Type /FontDescriptor /FontName /HeiseiMin-W3 /Flags 6 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 709 /Descent -241 /CapHeight 709 /StemV 80 >>"];
    let pdf = "%PDF-1.4\n"; const at = objs.map((o, i) => { const n = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; }), xref = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(n => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    const { doc } = await parsePdf(new TextEncoder().encode(pdf), "12".repeat(32), 1, "neko.pdf", await lib());
    expect(doc.sections[0].blocks.join("").replace(/\s/g, "")).toBe(text);
    expect(asked.some(u => u.endsWith("/cmaps/UniJIS-UTF16-H.bcmap"))).toBe(true); vi.unstubAllGlobals();
  }, 30000);
  it("a broken file is reported plainly", async () => {
    await expect(parsePdf(new TextEncoder().encode("%PDF-1.4 nothing here"), "ef".repeat(32), 1, "x.pdf", await lib())).rejects.toThrow("this PDF could not be read");
  });
  it("splits columns and type sizes into blocks", () => {
    const it = (str: string, x: number, y: number, size = 12) => ({ str, x, y, size, w: 50, asc: 0.8 });
    const b = blocksOf([it("Title", 40, 50, 22), it("line one", 40, 80), it("line two", 40, 94), it("far below", 40, 140), it("right col", 220, 80)], 0);
    expect(b.map(x => x.text)).toEqual(["Title", "line one line two", "far below", "right col"]);
  });
});

it("without an outline, the contents come from large headings", async () => {
  const { headings } = await import("../src/core/pdf");
  const blk = (text: string, size: number) => ({ page: 0, items: [{ str: text, x: 0, y: 0, size, w: 1, asc: .8 }], text, x0: 0, y0: 0, x1: 1, y1: 1 });
  const long = "word ".repeat(60);
  const pages = [{ w: 400, h: 600, blocks: [blk("Chapter 1", 22), blk(long, 11), blk(long, 11)] }, { w: 400, h: 600, blocks: [blk(long, 11), blk("Chapter 2", 22), blk(long, 11), blk("12", 30)] }];
  const toc = headings(pages, new Map([[0, 0], [1, 0]]), new Map([[0, 0], [1, 3]]));
  expect(toc?.map(t => [t.title, t.block])).toEqual([["Chapter 1", 0], ["Chapter 2", 4]]);
});

it("a right-to-left PDF reads right to left, in reading order", async () => {
  const { doc } = await parsePdf(fx("hebrew.pdf"), "aa".repeat(32), 1, "", await lib());
  expect(doc.meta.dir).toBe("rtl");
  expect(doc.toc[0].title).toBe("פרק ראשון");
  const b = doc.sections[0].blocks;
  expect(b[0]).toBe("פרק ראשון");
  expect(b[1].startsWith("פסקה 1")).toBe(true);
  expect(b[1]).toContain("השומר של אחוזה קטנה");
  expect(doc.sections[0].html).toContain('dir="rtl"');
}, 30000);

it("takes a paper's title from its first page when the metadata has none or a tool's leftover", () => {
  const blk = (text: string, size: number, x0: number, y0: number, x1: number, y1: number) => ({ page: 0, items: [{ str: text, x: x0, y: y1, size, w: x1 - x0, asc: 0.8 }], text, x0, y0, x1, y1 });
  const body = Array.from({ length: 6 }, (_, i) => blk("Body text of the paper that runs on for a while in ten point type.", 10, 100, 300 + i * 40, 500, 312 + i * 40));
  const page = { w: 612, h: 792, blocks: [
    blk("arXiv:1706.03762v7 [cs.CL] 2 Aug 2023", 20, 10, 200, 30, 560), // the stamp down the side
    blk("Provided proper attribution is provided, Google hereby grants permission to reproduce", 12, 100, 60, 500, 74),
    blk("Attention Is All You Need", 17.2, 200, 140, 420, 158),
    ...body,
  ] };
  expect(pageTitle(page)).toBe("Attention Is All You Need");
  expect(pageTitle({ w: 612, h: 792, blocks: body })).toBe("");
  expect(pageTitle({ w: 612, h: 792, blocks: [blk("Discrete Logarithms on a Quantum Computer \u2217", 17.2, 200, 140, 420, 158), ...body] })).toBe("Discrete Logarithms on a Quantum Computer");
  expect(metaTitle("Microsoft Word - draft3.docx")).toBe("");
  expect(metaTitle("1706.03762v7")).toBe("");
  expect(metaTitle("arXiv:hep-th/9711200v3  22 Jan 1998")).toBe(""); // arXiv writes its own stamp there for papers of the nineties
  expect(metaTitle("  The Ledger  ")).toBe("The Ledger");
});

it("the stamp in a paper's margin is not one of its chapters", async () => {
  const text = Array.from({ length: 6 }, (_, i) => line(100, 560 - i * 14, [10, "The text of the paper runs on for a while in ten point type, line after line."]));
  const page = (title: string) => [line(100, 640, [18, title]), ...text], stamp = { ...line(30, 200, [20, "arXiv:hep-th/9711200v3 22 Jan 1998"]), up: true };
  const { doc } = await parsePdf(pdfOf([[stamp, ...page("The Large N Limit")], page("Black Holes")]), "ad".repeat(32), 1, "", await lib());
  expect(doc.meta.title).toBe("The Large N Limit");
  expect(doc.toc.map(t => t.title)).toEqual(["The Large N Limit", "Black Holes"]);
});

it("marks running headers, footers, and numbered page counters as asides for Listen", async () => {
  const { markAsides } = await import("../src/core/pdf");
  const blk = (text: string, size: number, y0: number, y1: number) => ({
    page: 0, items: [{ str: text, x: 40, y: y1, size, w: 400, asc: 0.8 }], text, x0: 40, y0, x1: 440, y1, aside: false as boolean | undefined,
  });
  const p1 = {
    w: 612, h: 792, blocks: [
      blk("Gumirov Brothers   Research Report", 10, 32, 44),
      blk("As AI gets faster, this trap only gets sharper.", 12, 200, 214),
      blk("▪ ▪ ▪  Gumirov Brothers · The Deslop System   02 / 15", 10, 742, 754),
    ],
  };
  const p2 = {
    w: 612, h: 792, blocks: [
      blk("Gumirov Brothers   Research Report", 10, 34, 46),
      blk("In the past, at least a few thousand dollars stood between you and a bad idea.", 12, 200, 214),
      blk("▪ ▪ ▪  Gumirov Brothers · Chapter Two   03 / 15", 10, 744, 756),
    ],
  };
  markAsides([p1, p2]);
  expect(p1.blocks[0].aside).toBe(true);
  expect(p1.blocks[1].aside).toBe(false);
  expect(p1.blocks[2].aside).toBe(true);
  expect(p2.blocks[0].aside).toBe(true);
  expect(p2.blocks[1].aside).toBe(false);
  expect(p2.blocks[2].aside).toBe(true);
});
