// Reading a PDF into the same shape as an EPUB: each page keeps its look (drawn by PDF.js when it is on screen),
// and its text sits over it in invisible, selectable blocks. Blocks never cross a page, so a highlight is anchored
// by page and quote like any other, and search, listening, sync and questions work on PDFs unchanged.
import type { BookDoc, Section, TocEntry } from "./types";
import { BookError, buildPassages } from "./epub";
import { MAX_BOOK_BYTES } from "./book-safety";
import { PdfData } from "./pdf-data";

export const isPdf = (b: Uint8Array) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46; // %PDF
export const PAGES_PER_PART = 20; // a PDF with no outline is read in parts of this many pages

type Pdfjs = typeof import("pdfjs-dist");
// sp: a space stands before it; side: the box of text that runs up or down the page (a stamp in the margin)
interface Item { str: string; x: number; y: number; size: number; w: number; asc: number; rtl?: boolean; sp?: boolean; side?: [x0: number, y0: number, x1: number, y1: number] }
interface Block { page: number; items: Item[]; text: string; x0: number; y0: number; x1: number; y1: number; rtl?: boolean; aside?: boolean }
export interface PdfPage { w: number; h: number; blocks: Block[] }

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const pct = (n: number) => +n.toFixed(3);

// Text items in content order become lines, lines become blocks: a new block on a new page, a change of type size,
// a gap wider than a line and a half, or a jump back up the page (the next column).
// Right-to-left lines (Hebrew, Arabic) are put in reading order, right to left, whatever order the file drew them in.
const rtlShare = (xs: Item[]) => { let r = 0, n = 0; for (const i of xs) { n += i.str.length; if (i.rtl) r += i.str.length; } return n ? r / n : 0; };
function inReadingOrder(items: Item[]): Item[] {
  const out: Item[] = []; let line: Item[] = [];
  const flush = () => { if (rtlShare(line) > 0.5) line.sort((a, b) => b.x + b.w - (a.x + a.w)); out.push(...line); line = []; };
  for (const it of items) { if (line.length && Math.abs(it.y - line[line.length - 1].y) > line[line.length - 1].size * 0.5) flush(); line.push(it); }
  flush(); return out;
}
// a raised note number is still on its line
const newLine = (a: Item, b: Item) => Math.abs(b.y - a.y) > Math.max(a.size, b.size) * 0.5;
// Pieces that touch are one word: small capitals, a word in italics and the comma after it. A raised number is not.
const touch = (a: Item, b: Item) => !b.sp && !a.rtl && !b.rtl && Math.abs(b.y - a.y) < a.size * 0.1 && Math.abs(b.x - a.x - a.w) < a.size * 0.25;
const textOf = (b: Block) => b.items.map((i, k) => (k && i.sp ? " " : "") + i.str).join("");
export function blocksOf(raw: Item[], page: number): Block[] {
  const items = raw.some(i => i.rtl) ? inReadingOrder(raw) : raw;
  const out: Block[] = []; let cur: Block | null = null; let prev: Item | null = null;
  for (const it of items) {
    const brk = !cur || !prev || it.side || prev.side || (newLine(prev, it) && (Math.abs(it.size - prev.size) > prev.size * 0.15 || it.y - prev.y > prev.size * 1.75 || it.y < prev.y - prev.size));
    if (brk) { cur = { page, items: [], text: "", x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }; out.push(cur); }
    const [x0, y0, x1, y1] = it.side ?? [it.x, it.y - it.size * it.asc, it.x + it.w, it.y + it.size * (1 - it.asc)];
    cur!.items.push({ ...it, sp: !prev || !touch(prev, it) });
    cur!.x0 = Math.min(cur!.x0, x0); cur!.x1 = Math.max(cur!.x1, x1); cur!.y0 = Math.min(cur!.y0, y0); cur!.y1 = Math.max(cur!.y1, y1);
    prev = it;
  }
  for (const b of out) { b.text = textOf(b); if (rtlShare(b.items) > 0.5) b.rtl = true; }
  return out;
}

// A word cut at the end of a line ("represen-", "tation") is whole again. Whether the hyphen is the word's own is asked
// of the paper: it stays where the paper writes it inside a line, or where both halves are words there and the whole is not.
const LEFT = /[\p{L}\p{N}]+(?:[-\u2010][\p{L}\p{N}]+)*(?=[-\u2010]$)/u, RIGHT = /^(?!(?:and|or|to|und|oder|bis|y|o|e|et|ou) )[\p{L}\p{N}]+/u;
function mendWords(blocks: Block[]) {
  const words = new Set<string>(), cuts: { b: Block; a: Item; z: Item; l: string; r: string }[] = [];
  for (const b of blocks) {
    let line = "", cut = "";
    b.items.forEach((a, k) => {
      const z = b.items[k + 1], l = z && !a.rtl && newLine(a, z) ? a.str.match(LEFT)?.[0] : undefined, r = l && z.str.match(RIGHT)?.[0];
      line += (a.sp ? " " : "") + a.str.slice(cut.length, l && r ? -l.length - 1 : undefined); cut = "";
      if (l && r) { cuts.push({ b, a, z, l, r }); cut = r; }
    });
    for (const m of line.toLowerCase().matchAll(/[\p{L}\p{N}]+(?:[-\u2010][\p{L}\p{N}]+)*/gu)) words.add(m[0].replace(/\u2010/g, "-"));
  }
  for (const { b, a, z, l, r } of cuts) {
    const x = l.toLowerCase(), y = r.toLowerCase();
    const own = !words.has(x + y) && (words.has(`${x}-${y}`) || (words.has(x) && words.has(y)) || /[-\u2010\p{N}]/u.test(l) || /^(?:\p{N}|\p{L}+[-\u2010])/u.test(z.str) || (/\p{Ll}$/u.test(l) && /^\p{Lu}/u.test(r)) || /[/@]\S*$/.test(a.str));
    if (!own) { a.str = a.str.slice(0, -1); a.w -= a.size / 3; }
    z.sp = false; b.text = textOf(b);
  }
}

// The size most of the words are set in
function bodySize(blocks: Block[]): number {
  const by = blocks.flatMap(b => b.items.map(i => [i.size, i.str.length])).sort((a, b) => a[0] - b[0]);
  let half = by.reduce((n, x) => n + x[1], 0) / 2;
  return by.find(x => (half -= x[1]) <= 0)?.[0] ?? 0;
}
// What is on the page and is not its text: a stamp in the margin, a page number, a running header or footer repeated
// across pages (even when page numbers or section labels shift), or tiny chart labels (in six papers no running text
// was under 0.72 of the body's size). The voice passes over these while the visual page stays untouched.
const PAGE_COUNTER = /(?:^|\s)(?:page|pág\.?|p\.)\s*\d{1,4}(?:\s*(?:of|de|\/)\s*\d{1,4})?(?:\s|$)|\b\d{1,4}\s*\/\s*\d{1,4}\b/i;
const CHROME_GLYPHS = /[\d▪▫■□●○•·◦▸▹‣⁃|\u2014\u2013-]+/g;
const normChrome = (s: string) => s.replace(CHROME_GLYPHS, " ").replace(/\s+/g, " ").trim().toLowerCase();
const chromePrefix = (s: string) => normChrome(s).split(" ").slice(0, 3).join(" ");
export function markAsides(pages: PdfPage[]) {
  const body = bodySize(pages.flatMap(p => p.blocks));
  const seen = new Map<string, number>(), bandText = new Map<string, number>(), bandPrefix = new Map<string, number>();
  const size = (b: Block) => Math.max(...b.items.map(i => i.size));
  const spot = (b: Block, p: PdfPage) => `${normChrome(b.text)}@${Math.round(b.y0 / p.h * 20)}`;
  const edgeOf = (b: Block, p: PdfPage) => b.y1 <= p.h * 0.12 ? "top" : b.y0 >= p.h * 0.88 ? "bot" : "";
  for (const p of pages) {
    for (const k of new Set(p.blocks.map(b => spot(b, p)))) seen.set(k, (seen.get(k) ?? 0) + 1);
    const bt = new Set<string>(), bp = new Set<string>();
    for (const b of p.blocks) {
      const e = edgeOf(b, p); if (!e || b.text.length > 140) continue;
      const n = normChrome(b.text), pre = chromePrefix(b.text);
      if (n) bt.add(`${e}:${n}`);
      if (pre.length >= 6) bp.add(`${e}:${pre}`);
    }
    for (const k of bt) bandText.set(k, (bandText.get(k) ?? 0) + 1);
    for (const k of bp) bandPrefix.set(k, (bandPrefix.get(k) ?? 0) + 1);
  }
  for (const p of pages) for (const b of p.blocks) {
    const sz = size(b), e = edgeOf(b, p), n = normChrome(b.text), pre = chromePrefix(b.text);
    const shortEdge = !!e && b.text.length <= 140 && sz < body * 1.15;
    const repeatedEdge = shortEdge && (
      (n && (bandText.get(`${e}:${n}`) ?? 0) >= 2) ||
      (pre.length >= 6 && (bandPrefix.get(`${e}:${pre}`) ?? 0) >= 2 && !/[.!?]$/.test(b.text.trim()))
    );
    const numberedEdge = shortEdge && PAGE_COUNTER.test(b.text) && !/[.!?]\s+\p{Lu}/u.test(b.text);
    b.aside = !!b.items[0]?.side || !/\p{L}{2}/u.test(b.text) || sz < body * 0.72 || repeatedEdge || numberedEdge || (seen.get(spot(b, p))! > 2 && sz < body * 1.15);
  }
}

// One page as html: the canvas PDF.js draws into, then each block as a box at its place holding its words.
// Positions are percentages of the page and type sizes are in container units, so the page scales as one piece.
export function pageHtml(pg: PdfPage, idx: number, first: number): string {
  const blocks = pg.blocks.length ? pg.blocks : [{ page: idx, items: [], text: "", x0: 0, y0: 0, x1: pg.w, y1: 1 } as Block];
  const inner = blocks.map((b, k) => {
    const bw = Math.max(b.x1 - b.x0, 1), bh = Math.max(b.y1 - b.y0, 1);
    // text that runs up the page is held inside its box: it lay across the page, over the words there
    const spans = b.items.map((i, n) => (n && i.sp ? " " : "") + (i.side ? `<span style="left:0;top:0;font-size:${pct(i.size / pg.w * 100)}cqw">${esc(i.str)}</span>`
      : `<span style="left:${pct((i.x - b.x0) / bw * 100)}%;top:${pct((i.y - i.size * i.asc - b.y0) / bh * 100)}%;font-size:${pct(i.size / pg.w * 100)}cqw" data-w="${pct(i.w / pg.w * 100)}">${esc(i.str)}</span>`)).join("");
    return `<p class="pl" data-b="${first + k}"${b.aside ? " data-aside" : ""}${b.rtl ? ' dir="rtl"' : ""} style="${b.items[0]?.side ? "overflow:hidden;" : ""}left:${pct(b.x0 / pg.w * 100)}%;top:${pct(b.y0 / pg.h * 100)}%;width:${pct(bw / pg.w * 100)}%;height:${pct(bh / pg.h * 100)}%">${spans}</p>`;
  }).join("");
  return `<div class="pdfpage" data-page="${idx}" style="aspect-ratio:${pct(pg.w)}/${pct(pg.h)}"><canvas aria-hidden="true"></canvas>${inner}</div>`;
}

export async function loadPdfjs(): Promise<Pdfjs> {
  // The build for the browsers of the last years. The plain one asks for features that only the newest engines have, and
  // on a phone some months behind (Chrome 133) no PDF opened at all.
  const [pdfjs, { default: url }] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]);
  // PDF.js parses in its own worker, started from the books worker; the same file the reader draws pages with.
  // Where a worker cannot start another one, it runs inside this one.
  if (typeof Worker !== "undefined") pdfjs.GlobalWorkerOptions.workerSrc = url;
  else { const g = globalThis as { pdfjsWorker?: unknown }; g.pdfjsWorker ??= await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs"); }
  return pdfjs;
}

// PDF.js asks the page for the extra canvases a picture needs, and a worker has no page: every paper with a figure on
// its first page went without its cover.
class WorkerCanvas {
  create(w: number, h: number) { const canvas = new OffscreenCanvas(w, h); return { canvas, context: canvas.getContext("2d", { willReadFrequently: true }) }; }
  getNoAlphaContext(c: OffscreenCanvas) { return c.getContext("2d", { alpha: false, willReadFrequently: true }); }
  reset(c: { canvas: OffscreenCanvas }, w: number, h: number) { c.canvas.width = w; c.canvas.height = h; }
  destroy(c: { canvas: OffscreenCanvas | null; context: unknown }) { if (c.canvas) c.canvas.width = c.canvas.height = 0; c.canvas = c.context = null; }
}

export async function readPages(pdfjs: Pdfjs, bytes: Uint8Array) {
  if (bytes.byteLength > MAX_BOOK_BYTES) throw new Error("this PDF is too large to open safely");
  if (!isPdf(bytes)) throw new Error("this file is not a valid PDF");
  // Disable XFA forms and remote range fetching for untrusted PDFs (PDF.js v5 never uses eval,
  // and Vicaria never mounts PDF.js annotation/JS scripting layers).
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    disableFontFace: true,
    enableXfa: false,
    disableAutoFetch: true,
    disableStream: true,
    verbosity: 0,
    BinaryDataFactory: PdfData,
    ...(typeof document === "undefined" && typeof OffscreenCanvas !== "undefined" ? { CanvasFactory: WorkerCanvas } : {}),
  });
  const doc = await task.promise;
  const pages: PdfPage[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const items: Item[] = []; let sp = true;
    for (const raw of tc.items) {
      if (!("str" in raw)) continue;
      const str = raw.str.replace(/\s+/g, " ").trim(), before: boolean = sp || /^\s/.test(raw.str);
      sp = raw.hasEOL || /\s$/.test(raw.str) || (!raw.str && before); if (!str) continue;
      const t = pdfjs.Util.transform(vp.transform, raw.transform);
      const size = Math.hypot(t[2], t[3]); if (!size) continue;
      const x = t[4], y = t[5], w = raw.width * (vp.width / page.view[2] || 1);
      const asc = Math.min(Math.max((tc.styles[raw.fontName] as { ascent?: number } | undefined)?.ascent || 0.8, 0.6), 1);
      const up = t[1] < 0, over = size * (up ? asc : 1 - asc);
      const side = Math.abs(t[1]) > Math.abs(t[0]) ? { side: [x - over, up ? y - w : y, x - over + size, up ? y : y + w] as Item["side"] } : {};
      items.push({ str, x, y, size, w, asc, sp: before, ...side, ...(raw.dir === "rtl" ? { rtl: true } : {}) });
    }
    pages.push({ w: vp.width, h: vp.height, blocks: blocksOf(items, i - 1) });
    page.cleanup();
  }
  mendWords(pages.flatMap(p => p.blocks)); markAsides(pages);
  return { doc, pages, task };
}

async function outline(doc: import("pdfjs-dist").PDFDocumentProxy) {
  const out: { title: string; page: number; top: number | null; depth: number }[] = [];
  const walk = async (items: Awaited<ReturnType<typeof doc.getOutline>> | null, depth: number) => {
    for (const o of items || []) {
      try {
        const dest = typeof o.dest === "string" ? await doc.getDestination(o.dest) : o.dest;
        if (Array.isArray(dest) && dest[0]) {
          const page = typeof dest[0] === "number" ? dest[0] : await doc.getPageIndex(dest[0]);
          const top = (dest[1] as { name?: string })?.name === "XYZ" && typeof dest[3] === "number" ? dest[3] : null;
          const title = o.title.replace(/\s+/g, " ").replace(/^[ .:]+/, "").trim(); // ". Introduction": the point its number left behind
          if (title) out.push({ title, page, top, depth });
        }
      } catch { /* a broken entry is left out */ }
      if (depth < 2) await walk(o.items, depth + 1);
    }
  };
  await walk(await doc.getOutline().catch(() => null), 0);
  return out;
}

async function cover(doc: import("pdfjs-dist").PDFDocumentProxy): Promise<Uint8Array | null> {
  if (typeof OffscreenCanvas === "undefined") return null;
  try {
    const page = await doc.getPage(1); const vp1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 400 / vp1.width });
    const c = new OffscreenCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
    const ctx = c.getContext("2d", { willReadFrequently: true })!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvas: c as unknown as HTMLCanvasElement, canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport: vp }).promise;
    return new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality: 0.82 })).arrayBuffer());
  } catch (e) { console.warn("this PDF's cover could not be drawn", e); return null; }
}

// Without an outline, contents come from the headings: short lines in type clearly larger than the body text
export function headings(pages: PdfPage[], sectionOf: Map<number, number>, firstBlock: Map<number, number>): TocEntry[] | null {
  const body = pages.flatMap(p => p.blocks.filter(b => b.text.length > 200).map(b => b.items[0].size)).sort((a, b) => a - b);
  const mid = body[body.length >> 1]; if (!mid) return null;
  const out: TocEntry[] = [];
  pages.forEach((p, i) => p.blocks.forEach((b, k) => {
    if (!b.aside && b.text.length >= 3 && b.text.length <= 100 && b.items[0].size > mid * 1.5 && /\p{L}/u.test(b.text)) out.push({ title: b.text, section: sectionOf.get(i) ?? 0, block: (firstBlock.get(i) ?? 0) + k, depth: 0 });
  }));
  return out.length >= 2 && out.length <= pages.length * 2 ? out : null;
}

// A paper often has no title in its metadata (LaTeX leaves it empty) or a tool's leftover ("Microsoft Word -
// draft.docx"); "Attention Is All You Need" was saved as "attention 1706.03762". The title is then the largest
// horizontal line in the top half of the first page, if it stands out from the text around it.
const JUNK_TITLE = /^(?:microsoft (?:word|powerpoint)\b|untitled\b|document\s*\d*$|slide\s*\d*$|presentation\s*\d*$)|\.(?:docx?|pptx?|pdf|tex|dvi|indd|odt)$|^\d{4}\.\d{4,5}(?:v\d+)?$|^arxiv:/i;
const NOT_TITLE = /^(?:arxiv:|doi:|https?:|www\.)|\u00a9|copyright|permission|preprint|proceedings|journal of|\bvol\.|issn/i;
export function pageTitle(p: PdfPage | undefined): string {
  if (!p) return "";
  const sizes = p.blocks.map(b => b.items[0]?.size ?? 0).filter(x => x > 0).sort((a, b) => a - b);
  // by blocks and by words: twelve authors in larger type than the text hid a title, a cover page has few words
  const mid = Math.min(sizes[sizes.length >> 1] ?? 0, bodySize(p.blocks));
  if (!mid) return "";
  const best = p.blocks
    .filter(b => b.items.length && b.y1 < p.h * 0.5 && b.text.length >= 4 && b.text.length <= 200 && /\p{L}{3}/u.test(b.text) && !NOT_TITLE.test(b.text) && b.x1 - b.x0 > b.y1 - b.y0)
    .sort((a, b) => b.items[0].size - a.items[0].size)[0];
  return best && best.items[0].size >= mid * 1.3 ? best.text.replace(/\s+/g, " ").replace(/[\s*\u2217\u2020\u2021]+$/, "").trim() : "";
}
export const metaTitle = (t?: string) => { const v = (t || "").replace(/\s+/g, " ").trim(); return v && !JUNK_TITLE.test(v) ? v : ""; };

export async function parsePdf(bytes: Uint8Array, hash: string, addedAt: number, name = "", pdfjs?: Pdfjs): Promise<{ doc: BookDoc; images: Record<string, Uint8Array> }> {
  const lib = pdfjs ?? await loadPdfjs();
  let r;
  try { r = await readPages(lib, bytes); }
  catch (e) { console.warn("PDF", e); throw new BookError((e as Error).name === "PasswordException" ? "this PDF is locked with a password" : "this PDF could not be read"); }
  const { doc, pages, task } = r;
  const info = ((await doc.getMetadata().catch(() => null))?.info || {}) as { Title?: string; Author?: string; Language?: string };
  const marks = await outline(doc);
  const top = marks.filter(m => m.depth === 0);
  // parts: one per top-level outline entry (and the pages before the first), or fixed runs of pages
  const starts = top.length ? [...new Set([0, ...top.map(m => m.page)])].sort((a, b) => a - b) : Array.from({ length: Math.ceil(pages.length / PAGES_PER_PART) }, (_, i) => i * PAGES_PER_PART);
  const sections: Section[] = []; const firstBlock = new Map<number, number>(); const sectionOf = new Map<number, number>();
  starts.forEach((p0, si) => {
    const p1 = (starts[si + 1] ?? pages.length) - 1; let b = 0; const html: string[] = []; const blocks: string[] = [];
    for (let p = p0; p <= p1; p++) {
      firstBlock.set(p, b); sectionOf.set(p, si);
      html.push(pageHtml(pages[p], p, b));
      const pb = pages[p].blocks.length ? pages[p].blocks.map(x => x.text) : [""];
      blocks.push(...pb); b += pb.length;
    }
    const named = top.find(m => m.page === p0);
    const title = named?.title ?? (top.length ? (p0 === 0 ? "Start" : `Page ${p0 + 1}`) : p0 === p1 ? `Page ${p0 + 1}` : `Pages ${p0 + 1} to ${p1 + 1}`);
    sections.push({ idx: si, href: `page-${p0 + 1}`, title, kind: "body", linear: true, html: html.join(""), blocks });
  });
  const blockAt = (page: number, topY: number | null) => {
    const f = firstBlock.get(page) ?? 0; if (topY == null) return f;
    const pg = pages[page]; const y = pg.h - topY; // outline tops count up from the bottom of the page
    const k = pg.blocks.findIndex(b => b.y1 >= y - 2); return f + Math.max(0, k);
  };
  const toc: TocEntry[] = top.length ? marks.map(m => ({ title: m.title, section: sectionOf.get(m.page) ?? 0, block: blockAt(m.page, m.top), depth: m.depth })) : headings(pages, sectionOf, firstBlock) ?? sections.map(s => ({ title: s.title, section: s.idx, block: 0, depth: 0 }));
  const allBlocks = pages.flatMap(p => p.blocks), rtlText = allBlocks.filter(b => b.rtl).reduce((n, b) => n + b.text.length, 0), anyText = allBlocks.reduce((n, b) => n + b.text.length, 0);
  const words = pages.reduce((n, p) => n + p.blocks.reduce((m, b) => m + b.text.split(" ").length, 0), 0);
  const images: Record<string, Uint8Array> = {};
  const c = await cover(doc); if (c) images["cover.jpg"] = c;
  await task.destroy();
  const title = metaTitle(info.Title) || pageTitle(pages[0]) || name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim() || "Untitled PDF";
  return {
    images,
    doc: {
      v: 0,
      meta: { id: hash.slice(0, 16), sha256: hash, title, author: (info.Author || "").trim(), language: (info.Language || "en").trim() || "en", dir: anyText && rtlText / anyText > 0.5 ? "rtl" : "ltr", vertical: false, cover: c ? "cover.jpg" : null, size: bytes.length, addedAt, start: 0, format: "pdf" },
      sections, toc, notes: {}, passages: buildPassages(sections, toc),
      images: c ? { "cover.jpg": "image/jpeg" } : {},
      stats: { sections: sections.length, blocks: sections.reduce((n, s) => n + s.blocks.length, 0), words, noterefs: 0, resolved: 0, unresolved: [], notes: 0, math: 0, images: 0, links: 0 },
    },
  };
}
