// EPUB to BookDoc: one intact semantic copy per book. Runs in a worker (no DOM needed) and in Node tests.
import { strFromU8, strToU8 } from "fflate";
import { mendLost } from "./lost-letters";
import { parseDocument, DomUtils } from "htmlparser2";
import type { Element, AnyNode, Document } from "domhandler";
import { PARSER_VERSION, type BookDoc, type BookMeta, type Note, type Passage, type Section, type SectionKind, type TocEntry } from "./types";
import { safeUnzip, sanitizeSvgBytes, sanitizeSvgText } from "./book-safety";
import { known } from "./essays";
import { formulaInWords, hasAlphabet, letters } from "./formula";

export class BookError extends Error { name = "BookError"; } // the file itself cannot be opened: no matter of the connection or the disk

type Files = Record<string, Uint8Array>;
const isEl = (n: AnyNode | null | undefined): n is Element => !!n && (n.type === "tag" || n.type === "script" || n.type === "style");
const local = (name: string) => name.replace(/^[\w-]+:/, "").toLowerCase();
const attr = (e: Element, name: string): string | undefined => {
  if (e.attribs[name] != null) return e.attribs[name];
  for (const k in e.attribs) if (local(k) === name && k.includes(":") === name.includes(":")) return e.attribs[k];
  return undefined;
};
const epubType = (e: Element) => (e.attribs["epub:type"] || e.attribs["role"] || "").toLowerCase();
const kids = (e: Element | Document) => e.children;

function safeDecode(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

function resolvePath(base: string, rel: string): string {
  const [path] = rel.split("#");
  if (/^[a-z]+:/i.test(path)) return path;
  const parts = (base.includes("/") ? base.slice(0, base.lastIndexOf("/") + 1) : "").concat(safeDecode(path)).split("/");
  const out: string[] = [];
  for (const p of parts) { if (p === "..") out.pop(); else if (p !== "." && p !== "") out.push(p); }
  return out.join("/");
}

function sniffImageMime(bytes: Uint8Array, path: string, declared?: string): string {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  if (declared && /^image\//i.test(declared)) return declared;
  if (/\.png$/i.test(path)) return "image/png";
  if (/\.svg$/i.test(path)) return "image/svg+xml";
  if (/\.gif$/i.test(path)) return "image/gif";
  if (/\.webp$/i.test(path)) return "image/webp";
  if (/\.jpe?g$/i.test(path)) return "image/jpeg";
  const head = strFromU8(bytes.subarray(0, Math.min(bytes.length, 256)));
  if (/<svg[\s>]/i.test(head)) return "image/svg+xml";
  return "image/jpeg";
}

function resolveFileKey(files: Files, path: string): string | null {
  if (files[path]) return path;
  const lower = path.toLowerCase();
  for (const k of Object.keys(files)) {
    if (k.toLowerCase() === lower || safeDecode(k).toLowerCase() === lower) return k;
  }
  return null;
}

function decodeBase64Bytes(b64: string): Uint8Array | null {
  try {
    const clean = b64.replace(/\s+/g, "");
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function serializeXmlNode(n: AnyNode): string {
  if (n.type === "text") return esc(n.data);
  if (!isEl(n)) return "";
  const tag = n.name;
  const attrs = Object.entries(n.attribs).map(([k, v]) => ` ${k}="${escA(v)}"`).join("");
  if (!n.children.length) return `<${tag}${attrs}/>`;
  return `<${tag}${attrs}>${n.children.map(serializeXmlNode).join("")}</${tag}>`;
}

function parseXml(text: string): Document {
  return parseDocument(text, { xmlMode: true, decodeEntities: true });
}
const xml = (files: Files, path: string): Document => {
  const f = files[path];
  if (!f) throw new BookError(`missing file ${path}`);
  return parseXml(strFromU8(f).replace(/^\uFEFF/, ""));
};
const findAll = (root: AnyNode | AnyNode[], pred: (e: Element) => boolean) => DomUtils.findAll(pred as (e: Element) => boolean, Array.isArray(root) ? root : [root]);
const findOne = (root: AnyNode | AnyNode[], pred: (e: Element) => boolean) => DomUtils.findOne(pred as (e: Element) => boolean, Array.isArray(root) ? root : [root], true);
const text = (n: AnyNode | AnyNode[]) => DomUtils.textContent(n).replace(/\s+/g, " ").trim();

// ---------- sanitizing serializer ----------
const BLOCK = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "pre", "dt", "dd", "figcaption", "blockquote", "td", "th", "caption", "hr", "figure", "table", "div", "section", "aside", "header", "footer", "article", "ul", "ol", "dl", "tr", "tbody", "thead", "tfoot", "nav", "body", "hgroup", "math"]);
const LEAF_BLOCK = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "pre", "dt", "dd", "figcaption", "caption", "td", "th"]);
const KEEP = new Set(["p", "div", "section", "article", "aside", "header", "footer", "hgroup", "nav", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "ol", "li", "dl", "dt", "dd", "pre", "code", "em", "i", "strong", "b", "u", "s", "sub", "sup", "small", "span", "a", "img", "figure", "figcaption", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "colgroup", "col", "br", "hr", "abbr", "cite", "q", "ruby", "rt", "rp", "rb", "bdi", "bdo", "var", "kbd", "samp", "mark", "del", "ins", "wbr", "dfn", "time", "address"]);
const DROP = new Set(["script", "style", "link", "meta", "title", "head", "iframe", "object", "embed", "applet", "base", "frame", "frameset", "marquee", "form", "input", "button", "select", "textarea", "audio", "video", "source", "canvas", "noscript", "template"]);
const MATH_TAGS = new Set(["math", "mi", "mn", "mo", "ms", "mtext", "mspace", "mrow", "mfrac", "msqrt", "mroot", "mstyle", "merror", "mpadded", "mphantom", "menclose", "msub", "msup", "msubsup", "munder", "mover", "munderover", "mmultiscripts", "mprescripts", "none", "mtable", "mtr", "mtd", "mlabeledtr", "semantics", "annotation", "annotation-xml", "maction", "mfenced", "mglyph", "malignmark", "maligngroup", "mlongdiv", "mstack", "msgroup", "msrow", "mscarries", "mscarry", "msline"]);
const KEEP_ATTR = new Set(["lang", "dir", "colspan", "rowspan", "alt", "title", "start", "reversed", "value", "datetime", "abbr", "scope", "span"]);
const PG_START = /\*\*\*\s*START OF (THE|THIS) PROJECT GUTENBERG/i;
const PG_END = /\*\*\*\s*END OF (THE|THIS) PROJECT GUTENBERG/i;
const CHAPTER_ONE = /^\s*((chapter|chap\.|cap[ií]tulo|chapitre|kapitel|capitolo|hoofdstuk|book|libro|livre|buch|part|parte|letter|carta|canto|stave)\s+(1|i|one|first|primero|primera|uno|premier|première|erste[sr]?|primo)\b|(?:I|1)(?:\.|:)?\s+[A-ZÁÉÍÓÚ])/i;

// Library catalogs write names as "Dickens, Charles, 1812-1870" or "active 6th century B.C. Sunzi".
function firstBlockIn(n: AnyNode): number {
  if (!isEl(n)) return -1;
  if (n.attribs["data-b"] != null) return +n.attribs["data-b"];
  for (const c of n.children) {
    const b = firstBlockIn(c);
    if (b >= 0) return b;
  }
  return -1;
}

function serializeHtmlNode(n: AnyNode, shift: number): string {
  if (n.type === "text") return esc(n.data);
  if (!isEl(n)) return "";
  const name = n.name;
  const attrs = Object.entries(n.attribs).map(([k, v]) => {
    const val = k === "data-b" ? String(Math.max(0, +v - shift)) : v;
    return ` ${k}="${escA(val)}"`;
  }).join("");
  if (name === "br" || name === "hr" || name === "img" || name === "wbr" || name === "col") return `<${name}${attrs}>`;
  return `<${name}${attrs}>${n.children.map(c => serializeHtmlNode(c, shift)).join("")}</${name}>`;
}

function splitMultiChapterSections(
  sections: Section[],
  toc: TocEntry[],
  notes: Record<string, Note>,
  writers: SectionWriter[],
  sectionOf: Map<string, number>,
) {
  const newSections: Section[] = [];
  const newWriters: SectionWriter[] = [];
  // Map old section index -> list of { startBlock, newIdx } sorted by startBlock
  const remap = new Map<number, { start: number; idx: number }[]>();
  let anySplit = false;

  for (let oldIdx = 0; oldIdx < sections.length; oldIdx++) {
    const s = sections[oldIdx];
    const w = writers[oldIdx];
    const allInSec = toc.filter(t => t.section === oldIdx && t.block > 0 && t.block < s.blocks.length && t.depth <= 1);
    const depth0 = allInSec.filter(t => t.depth === 0);
    let entries = depth0.length > 0 ? depth0 : allInSec;
    // Aphorism/verse books (e.g. Nietzsche) often list 50+ bare-numbered items ("3", "5", "10") inside one file;
    // do not chop a single chapter into dozens of aphorism fragments.
    const bareNum = (t: string) => /^\d{1,4}\.?$/.test(t.trim());
    if (entries.filter(e => bareNum(e.title)).length > 12) {
      entries = entries.filter(e => !bareNum(e.title));
    }
    let cuts: number[] = [];
    if (!s.fixed && s.kind === "body" && s.blocks.length >= 6 && entries.length >= 1) {
      const candidates = [...new Set(entries.map(e => e.block))].sort((a, b) => a - b);
      // Keep only cuts that separate genuine chapters (>= 250 chars on each side)
      let prev = 0;
      for (const b of candidates) {
        const beforeLen = s.blocks.slice(prev, b).join(" ").trim().length;
        const afterLen = s.blocks.slice(b).join(" ").trim().length;
        if (beforeLen >= 250 && afterLen >= 250) {
          cuts.push(b);
          prev = b;
        }
      }
    }

    if (!cuts.length) {
      const idx = newSections.length;
      s.idx = idx;
      newSections.push(s);
      newWriters.push(w);
      remap.set(oldIdx, [{ start: 0, idx }]);
      continue;
    }

    // Partition top-level DOM nodes of s.html by their first data-b index
    const doc = parseDocument(s.html);
    let containerNodes: AnyNode[] = doc.children;
    while (containerNodes.length === 1 && isEl(containerNodes[0]) && !containerNodes[0].attribs["data-b"] && containerNodes[0].children.some(c => firstBlockIn(c) >= 0)) {
      containerNodes = containerNodes[0].children;
    }
    const allCuts = [0, ...cuts];
    const buckets: AnyNode[][] = allCuts.map(() => []);
    let curBucket = 0;
    for (const node of containerNodes) {
      const fb = firstBlockIn(node);
      if (fb >= 0) {
        while (curBucket + 1 < allCuts.length && fb >= allCuts[curBucket + 1]) curBucket++;
      }
      buckets[curBucket].push(node);
    }
    // Safety: if partitioning failed to place blocks in multiple buckets, keep section intact
    if (buckets.filter(b => b.length > 0).length < 2) {
      const idx = newSections.length;
      s.idx = idx;
      newSections.push(s);
      newWriters.push(w);
      remap.set(oldIdx, [{ start: 0, idx }]);
      continue;
    }

    anySplit = true;
    const parts: { start: number; idx: number }[] = [];
    for (let c = 0; c < allCuts.length; c++) {
      const b0 = allCuts[c];
      const b1 = c + 1 < allCuts.length ? allCuts[c + 1] : s.blocks.length;
      const idx = newSections.length;
      const tocMatch = toc.find(t => t.section === oldIdx && t.block === b0);
      const partBlocks = s.blocks.slice(b0, b1);
      const partHtml = buckets[c].map(n => serializeHtmlNode(n, b0)).join("");
      newSections.push({
        idx,
        href: c === 0 ? s.href : `${s.href}#part-${c}`,
        title: tocMatch?.title || (c === 0 ? s.title : ""),
        kind: s.kind,
        linear: s.linear,
        html: partHtml,
        blocks: partBlocks,
      });
      const pw = Object.create(SectionWriter.prototype) as SectionWriter;
      pw.out = [];
      pw.blocks = partBlocks;
      pw.blockOfId = new Map();
      pw.noterefs = w.noterefs.filter(r => r.block >= b0 && r.block < b1).map(r => ({ ...r, block: r.block - b0 }));
      pw.math = 0; pw.imgs = 0; pw.links = 0;
      newWriters.push(pw);
      parts.push({ start: b0, idx });
    }
    remap.set(oldIdx, parts);
  }

  if (!anySplit) return;

  const mapPos = (oldSec: number, oldBlock: number): { section: number; block: number } => {
    const parts = remap.get(oldSec);
    if (!parts || !parts.length) return { section: oldSec, block: oldBlock };
    let chosen = parts[0];
    for (const p of parts) if (oldBlock >= p.start) chosen = p;
    return { section: chosen.idx, block: Math.max(0, oldBlock - chosen.start) };
  };

  sections.length = 0;
  sections.push(...newSections);
  writers.length = 0;
  writers.push(...newWriters);
  for (const t of toc) {
    const m = mapPos(t.section, t.block);
    t.section = m.section;
    t.block = m.block;
  }
  for (const n of Object.values(notes)) {
    const m = mapPos(n.section, n.block);
    n.section = m.section;
    n.block = m.block;
  }
  for (const [href, oldSec] of [...sectionOf.entries()]) {
    const parts = remap.get(oldSec);
    if (parts?.[0]) sectionOf.set(href, parts[0].idx);
  }
}

export function cleanAuthor(raw: string): string {
  let s = raw.replace(/\s+/g, " ").trim();
  s = s.replace(/\([^)]*\d[^)]*\)/g, " ");                                               // (1812-1870)
  const LIFE = "(active|fl\\.?|floruit|approximately|ca\\.?|circa|born|died)";
  const WHEN = "(\\d+(st|nd|rd|th)\\s+century|\\d{1,4}\\??)(\\s*(B\\.?\\s?C\\.?(E\\.?)?|A\\.?\\s?D\\.?))?";
  s = s.replace(new RegExp(`^${LIFE}\\s+${WHEN}\\s*`, "i"), "");                             // active 6th century B.C. Sunzi
  s = s.replace(new RegExp(`,?\\s*${LIFE}?\\s*${WHEN}?\\s*-\\s*${WHEN}?\\s*$`, "i"), "");        // , 1812-1870
  s = s.replace(new RegExp(`,?\\s*${LIFE}\\s+${WHEN}\\s*$`, "i"), "");                         // , active 6th century B.C.
  const parts = s.split(",").map(x => x.trim()).filter(Boolean);
  // "Tolstoy, Leo" reads "Leo Tolstoy"; "Walter Petrouchin, JD" and "Martin Luther King, Jr." keep their order
  const suffix = { test: (x: string) => /^(jr|sr|ii|iii|iv|ph\.?\s?d|esq|mba|msc)\.?$/i.test(x) || /^[A-Z]{2,4}$/.test(x) };
  if (parts.length === 2 && !/\d/.test(parts[1]) && !suffix.test(parts[1]) && !/^(jr|sr|ii|iii|iv)\.?$/i.test(parts[1]) && parts[0].split(" ").length <= 2) s = `${parts[1]} ${parts[0]}`;
  return s.replace(/\s+/g, " ").replace(/[,;\s]+$/, "").trim();
}

const ESC = /[&<>]/;
const esc = (s: string) => ESC.test(s) ? s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") : s;
const escA = (s: string) => esc(s).replace(/"/g, "&quot;");

const NOTEREF_TEXT = /^(\[?\(?\s*(\d{1,4}[a-z]?|[ivxlc]{1,6}|[a-z])\s*\)?\]?|[*†‡§¶‖#]{1,3})$/i;
const NOTE_TYPES = /\b(footnote|endnote|rearnote|note|doc-footnote|doc-endnote)\b/;
const BACKLINK = /^(↩|↑|\^|back|return|\[?\d{1,4}\]?\.?)$/i;

interface Ctx {
  files: Files;
  sectionOf: Map<string, number>;              // file path -> section index
  ids: Map<string, { section: number; el: Element }>; // "path#id" -> element
  noteTargets: Map<Element, string>;            // element -> note id (filled while scanning)
  images: Record<string, string>;
  mediaTypes: Map<string, string>;
  stats: BookDoc["stats"];
  language: string;
  backlinks?: Set<Element>;
}

function closestBlock(e: Element): Element {
  let n: Element | null = e;
  while (n && !LEAF_BLOCK.has(local(n.name)) && local(n.name) !== "aside" && !(local(n.name) === "div" && hasDirectText(n))) n = n.parent && isEl(n.parent) ? n.parent : null;
  return n || e;
}
function hasDirectText(e: Element) { return e.children.some(c => c.type === "text" && c.data.trim().length > 0); }
function containsBlock(e: Element): boolean {
  for (const c of e.children) if (isEl(c) && (BLOCK.has(local(c.name)) || containsBlock(c))) return true;
  return false;
}

// The paragraphs of a <p> that holds several, separated by two or more <br> (old sites wrap a whole essay in one).
// One paragraph, single line breaks included (verse, an address), comes back as it was.
const blank = (n: AnyNode) => n.type === "comment" || (n.type === "text" && !n.data.trim());
const isBr = (n: AnyNode | undefined) => !!n && isEl(n) && local(n.name) === "br";
function paragraphsIn(kids: AnyNode[]): AnyNode[][] {
  const out: AnyNode[][] = [[]];
  for (let i = 0; i < kids.length; i++) {
    let j = i, breaks = 0;
    while (j < kids.length && (isBr(kids[j]) || (breaks > 0 && blank(kids[j])))) { if (isBr(kids[j])) breaks++; j++; }
    if (breaks > 1) { out.push([]); i = j - 1; } else out[out.length - 1].push(kids[i]);
  }
  const full = out.filter(g => g.some(n => !blank(n) && !isBr(n)));
  return full.length > 1 ? full : [kids];
}

class SectionWriter {
  out: string[] = [];
  blocks: string[] = [];
  blockOfId = new Map<string, number>();
  headings: { block: number; level: number; text: string }[] = [];
  noterefs: { noteEl: Element; label: string; block: number; id: string }[] = [];
  math = 0; imgs = 0; links = 0;
  private cur: string[] | null = null; // text of the block being written
  private sources = new Set<number>(); // the pieces of it that are a formula's source, which its signs follow
  private looseBlock = -1; // implicit <p data-b> for bare text / <br><br> runs outside any block
  private suppressLoose = 0; // inside noteref label where cur is temporarily nulled
  constructor(private ctx: Ctx, private idx: number, private path: string, private hidden: Set<Element>) {}

  private openLoose() {
    if (this.looseBlock >= 0 || this.cur) return;
    const b = this.blocks.length;
    this.blocks.push("");
    this.cur = [];
    this.looseBlock = b;
    this.out.push(`<p data-b="${b}">`);
  }

  private closeLoose() {
    if (this.looseBlock < 0) return;
    this.out.push("</p>");
    this.blocks[this.looseBlock] = this.cur!.join("").replace(/\s+/g, " ").trim();
    this.cur = null;
    this.looseBlock = -1;
  }

  write(nodes: AnyNode[], inMath = false) {
    if (inMath || this.suppressLoose > 0 || (this.cur && this.looseBlock < 0)) {
      for (let i = 0; i < nodes.length; i++) i += this.held(nodes, i, inMath) || (this.node(nodes[i], inMath), 0);
      return;
    }
    const hadLoose = this.looseBlock >= 0;
    for (let idx = 0; idx < nodes.length; idx++) {
      const n = nodes[idx];
      if (n.type === "text") {
        if (this.looseBlock >= 0) {
          this.out.push(esc(n.data));
          this.cur?.push(n.data);
        } else if (n.data.trim().length > 0) {
          this.openLoose();
          this.out.push(esc(n.data));
          this.cur?.push(n.data);
        } else {
          this.out.push(esc(n.data));
        }
        continue;
      }
      if (n.type === "cdata") { this.write(n.children, inMath); continue; }
      if (!isEl(n)) continue;
      const name = local(n.name);
      if (DROP.has(name)) continue;
      if (name === "br") {
        // Two or more consecutive <br> tags (with optional whitespace) split loose text into separate <p data-b> blocks.
        let j = idx + 1;
        while (j < nodes.length && nodes[j].type === "text" && !(nodes[j] as { data: string }).data.trim()) j++;
        const nextEl = nodes[j];
        if (nextEl && isEl(nextEl) && local(nextEl.name) === "br") {
          this.closeLoose();
          idx = j;
          while (idx + 1 < nodes.length) {
            let k = idx + 1;
            while (k < nodes.length && nodes[k].type === "text" && !(nodes[k] as { data: string }).data.trim()) k++;
            const moreEl = nodes[k];
            if (moreEl && isEl(moreEl) && local(moreEl.name) === "br") idx = k;
            else break;
          }
          continue;
        }
        if (this.looseBlock >= 0) {
          this.out.push("<br>");
          this.cur?.push(" ");
        } else {
          this.out.push("<br>");
        }
        continue;
      }
      const isStructural = this.hidden.has(n) || BLOCK.has(name) || name === "svg" || (name === "math" && n.attribs.display === "block") || name === "switch" || name === "img" || (!KEEP.has(name) && containsBlock(n));
      if (isStructural) {
        this.closeLoose();
        this.node(n, inMath);
        continue;
      }
      if (this.looseBlock < 0 && DomUtils.textContent(n).trim().length > 0) {
        this.openLoose();
      }
      const more = this.held(nodes, idx, inMath);
      if (more) { idx += more; continue; }
      this.node(n, inMath);
    }
    if (!hadLoose) this.closeLoose();
  }

  // A formula and the sign that closes after it stand on one line: Safari puts the full stop alone on the next one.
  // Answers how many more nodes it has written, 0 when there is nothing to hold.
  private held(nodes: AnyNode[], i: number, inMath: boolean): number {
    const m = nodes[i], next = nodes[i + 1];
    if (inMath || !isEl(m) || local(m.name) !== "math" || m.attribs.display === "block" || next?.type !== "text") return 0;
    const sign = /^[.,;:!?%)\]}”’»…]+/.exec((next as { data: string }).data)?.[0]; if (!sign) return 0;
    const say = (s: string) => { this.out.push(esc(s)); this.cur?.push(s); };
    this.out.push('<span class="held">'); this.node(m, inMath); say(sign); this.out.push("</span>");
    say((next as { data: string }).data.slice(sign.length));
    return 1;
  }

  private node(n: AnyNode, inMath: boolean) {
    if (n.type === "text") { this.out.push(esc(n.data)); this.cur?.push(n.data); return; }
    if (n.type === "cdata") { this.write(n.children, inMath); return; }
    if (!isEl(n)) return;
    const name = local(n.name);
    if (DROP.has(name)) return;
    if (name === "switch") { // epub:switch: take the MathML case, drop the fallback
      const c = n.children.find(c => isEl(c) && local(c.name) === "case") as Element | undefined;
      const d = n.children.find(c => isEl(c) && local(c.name) === "default") as Element | undefined;
      this.write((c || d)?.children || [], inMath); return;
    }
    if (name === "svg") { // cover pages: keep the image inside an svg wrapper; inline vector diagrams: preserve as sanitized SVG image
      const im = findOne(n, e => local(e.name) === "image");
      const href = im && (attr(im, "xlink:href") || attr(im, "href"));
      if (href) { this.img(resolvePath(this.path, href), ""); return; }
      const rawSvg = serializeXmlNode(n);
      const cleanSvg = sanitizeSvgText(rawSvg);
      if (/<svg\b/i.test(cleanSvg)) {
        const withNs = /\bxmlns=/.test(cleanSvg) ? cleanSvg : cleanSvg.replace(/<svg\b/i, `<svg xmlns="http://www.w3.org/2000/svg"`);
        const key = `__inline_svg_${this.idx}_${this.imgs}.svg`;
        this.ctx.files[key] = strToU8(withNs);
        this.ctx.images[key] = "image/svg+xml";
        this.imgs++;
        this.out.push(`<img data-src="${escA(key)}" alt="" loading="lazy">`);
      }
      return;
    }
    if (inMath || name === "math") { this.mathEl(n, name); return; }
    if (!KEEP.has(name)) { this.write(n.children, inMath); return; }

    const id = n.attribs.id;
    const isLeaf = this.isBlock(n, name);
    const noteId = this.ctx.noteTargets.get(n);
    const attrs: string[] = [];
    if (id) attrs.push(`id="${escA(`s${this.idx}-${id}`)}"`);
    for (const k in n.attribs) if (KEEP_ATTR.has(local(k)) && !(local(k) === "lang" && k !== "lang" && n.attribs.lang)) attrs.push(`${local(k)}="${escA(n.attribs[k])}"`);
    const et = epubType(n);
    if (et) attrs.push(`data-t="${escA(et.slice(0, 80))}"`);
    if (noteId) attrs.push(`data-note-src="${escA(noteId)}"`);
    if (this.hidden.has(n)) attrs.push(`hidden`);

    if (name === "img") { const src = attr(n, "src"); if (src) this.img(resolvePath(this.path, src), n.attribs.alt || ""); return; }
    if (name === "a") { this.anchor(n, attrs); return; }

    if (isLeaf && name === "p" && !noteId && !this.hidden.has(n)) {
      const parts = paragraphsIn(n.children);
      if (parts.length > 1) {
        if (id) this.blockOfId.set(id, this.blocks.length);
        const rest = attrs.filter(a => !a.startsWith("id=")); // the id stays with the first
        parts.forEach((kids, i) => {
          const at = this.blocks.length; this.blocks.push(""); this.cur = [];
          this.out.push(`<p ${[...(i ? rest : attrs), `data-b="${at}"`].join(" ")}>`); this.write(kids, inMath); this.out.push("</p>");
          this.blocks[at] = this.cur.join("").replace(/\s+/g, " ").trim(); this.cur = null;
        });
        return;
      }
    }

    let b = -1;
    if (isLeaf) {
      b = this.blocks.length; this.blocks.push(""); this.cur = []; this.sources.clear();
      attrs.push(`data-b="${b}"`);
    }
    if (id) this.blockOfId.set(id, isLeaf ? b : this.blocks.length);
    this.out.push(`<${name}${attrs.length ? " " + attrs.join(" ") : ""}>`);
    if (name === "br") this.cur?.push(" "); // a new line parts two words for the search and the AI (player.ts does it for the voice)
    if (name !== "br" && name !== "hr" && name !== "wbr" && name !== "col") {
      this.write(n.children, inMath);
      this.out.push(`</${name}>`);
    }
    if (isLeaf) {
      const txt = this.cur!.join("").replace(/\s+/g, " ").trim();
      const named = this.sources.size ? this.cur!.filter((_, i) => !this.sources.has(i)).join("").replace(/\s+/g, " ").trim() : txt;
      this.blocks[b] = txt;
      this.cur = null;
      if (/^h[1-4]$/.test(name) && named.length > 0 && named.length <= 140) {
        this.headings.push({ block: b, level: +name[1], text: named });
      }
    }
  }

  private isBlock(n: Element, name: string) {
    if (this.cur) return false; // already inside a block
    if (LEAF_BLOCK.has(name)) return true;
    if (name === "hr" || name === "figure" || name === "blockquote" || name === "div" || name === "section" || name === "aside") {
      if (name === "hr") return false;
      return !containsBlock(n) && (hasDirectText(n) || n.children.some(c => isEl(c)));
    }
    return false;
  }

  private img(path: string, alt: string) {
    const dataMatch = /^data:(image\/(?:png|jpeg|jpg|gif|webp));base64,(.+)$/i.exec(path);
    if (dataMatch) {
      const raw = decodeBase64Bytes(dataMatch[2]);
      if (!raw || !raw.length) return;
      const mime = sniffImageMime(raw, "", dataMatch[1].toLowerCase().replace("image/jpg", "image/jpeg"));
      const key = `__inline_img_${this.idx}_${this.imgs}`;
      this.ctx.files[key] = raw;
      this.ctx.images[key] = mime;
      this.imgs++;
      this.out.push(`<img data-src="${escA(key)}" alt="${escA(alt)}" loading="lazy">`);
      return;
    }
    const key = resolveFileKey(this.ctx.files, path);
    if (!key) return;
    const mt = sniffImageMime(this.ctx.files[key], key, this.ctx.mediaTypes.get(key) || this.ctx.mediaTypes.get(path));
    this.ctx.images[key] = mt; this.imgs++;
    this.out.push(`<img data-src="${escA(key)}" alt="${escA(alt)}" loading="lazy">`);
  }

  private anchor(n: Element, attrs: string[]) {
    const href = attr(n, "href") || attr(n, "xlink:href") || "";
    const label = text(n);
    if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) {
      this.links++;
      attrs.push(`href="${escA(href)}"`, `target="_blank"`, `rel="noopener noreferrer"`);
      this.out.push(`<a ${attrs.join(" ")}>`); this.write(n.children); this.out.push("</a>"); return;
    }
    if (href && !/^[a-z]+:/i.test(href)) {
      const path = href.startsWith("#") ? this.path : resolvePath(this.path, href);
      const frag = href.includes("#") ? href.slice(href.indexOf("#") + 1) : "";
      const target = frag ? this.ctx.ids.get(`${path}#${safeDecode(frag)}`) : undefined;
      const sec = this.ctx.sectionOf.get(path);
      const noteId = target ? this.ctx.noteTargets.get(target.el) || this.ctx.noteTargets.get(closestBlock(target.el)) : undefined;
      const et = epubType(n);
      const looksRef = /noteref/.test(et) || (noteId && NOTEREF_TEXT.test(label));
      if (/backlink/.test(et) || this.ctx.backlinks?.has(n)) return; // back links belong to the note popover, not the text
      if (looksRef && noteId) {
        this.ctx.stats.noterefs++;
        this.noterefs.push({ noteEl: target!.el, label, block: this.blocks.length - (this.cur ? 1 : 0), id: noteId });
        attrs.push(`class="nref"`, `data-note="${escA(noteId)}"`, `href="#${escA(noteId)}"`, `role="doc-noteref"`);
        const keep = this.cur; this.cur = null; this.suppressLoose++; // the label is not part of the sentence's text
        this.out.push(`<a ${attrs.join(" ")}>`); this.write(n.children); this.out.push("</a>"); this.suppressLoose--; this.cur = keep; return;
      }
      if (/noteref/.test(et)) { this.ctx.stats.noterefs++; this.ctx.stats.unresolved.push(`${this.path}#${frag}`); }
      if (sec != null) {
        this.links++;
        const to = frag ? `s${sec}-${frag}` : `s${sec}`;
        attrs.push(`href="#${escA(to)}"`, `data-sec="${sec}"`);
        if (frag) attrs.push(`data-frag="${escA(frag)}"`);
        this.out.push(`<a ${attrs.join(" ")}>`); this.write(n.children); this.out.push("</a>"); return;
      }
    }
    if (n.attribs.id) { this.out.push(`<span ${attrs.join(" ")}>`); this.write(n.children); this.out.push("</span>"); this.blockOfId.set(n.attribs.id, Math.max(0, this.blocks.length - (this.cur ? 1 : 0))); return; }
    this.write(n.children);
  }

  private mathEl(n: Element, name: string, outer = "") {
    if (!MATH_TAGS.has(name)) { this.write(n.children, true); return; }
    const alt = name === "math" && n.attribs.alttext, variant = n.attribs.mathvariant ?? outer;
    const attrs: string[] = name === "math" ? [`xmlns="http://www.w3.org/1998/Math/MathML"`, `data-say="${escA(formulaInWords(n, this.ctx.language))}"`] : [];
    if (name === "math") this.math++;
    if (name === "mtable" && n.attribs.columnalign) alignCells(n);
    for (const k in n.attribs) {
      const l = local(k);
      if (l.startsWith("on") || l === "href" || l === "src" || l === "style" || l === "class" || k.startsWith("xmlns") || l === "altimg" || (l === "mathvariant" && hasAlphabet(variant))) continue;
      attrs.push(`${l}="${escA(n.attribs[k])}"`);
    }
    if (alt && text(n)) this.sources.add(this.cur?.length ?? -1);
    if (alt) this.cur?.push(` ${alt.replace(/^\{\\displaystyle\s*([\s\S]*)\}$/, "$1")} `);
    this.out.push(`<${name}${attrs.length ? " " + attrs.join(" ") : ""}>`);
    for (const c of n.children) {
      if (c.type === "text") { this.out.push(esc(letters(c.data, variant))); if (name !== "annotation" && !alt) this.cur?.push(c.data); }
      else if (isEl(c)) this.mathEl(c, local(c.name), variant);
    }
    this.out.push(`</${name}>`);
  }
}

// a table says once how its columns stand; the browser reads it only from each cell
function alignCells(table: Element) {
  const sides = table.attribs.columnalign.trim().split(/\s+/);
  for (const row of table.children) if (isEl(row)) row.children.filter(isEl).forEach((cell, i) => { cell.attribs.columnalign ??= sides[Math.min(i, sides.length - 1)]; });
}

function sectionKind(body: Element, path: string, landmarks: Map<string, string>, isNav: boolean): SectionKind {
  const types = [epubType(body), ...findAll(body.children, e => ["section", "div", "article"].includes(local(e.name))).slice(0, 2).map(epubType), landmarks.get(path) || ""].join(" ");
  if (isNav || /\btoc\b/.test(types)) return "toc";
  if (/\bcover\b/.test(types)) return "cover";
  if (/\b(endnotes|footnotes|rearnotes)\b/.test(types)) return "notes";
  if (/\b(titlepage|halftitlepage|frontmatter|imprint|copyright-page|dedication|epigraph|foreword|preface|acknowledgments|contributors|seriespage|loi|lot)\b/.test(types)) return "front";
  if (/\b(colophon|backmatter|uncopyright|appendix|glossary|bibliography|index|afterword|licen[cs]e)\b/.test(types)) return "back";
  return "body";
}

export interface ParsedEpub { doc: BookDoc; images: Record<string, Uint8Array>; }

export async function sha256(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export async function parseEpub(bytes: Uint8Array, addedAt = Date.now()): Promise<ParsedEpub> {
  const hash = await sha256(bytes);
  return { ...parseEpubSync(bytes, hash, addedAt) };
}

export function parseEpubSync(bytes: Uint8Array, hash: string, addedAt: number): ParsedEpub {
  let files: Files;
  try { files = safeUnzip(bytes); } catch (e) {
    const msg = (e as Error)?.message || "";
    if (/too large|too many files|zip bomb|unsafe compression/i.test(msg)) throw new BookError(msg);
    throw new BookError("This file is not a readable EPUB (the zip archive is damaged).");
  }
  for (const k of Object.keys(files)) if (k.startsWith("/")) { files[k.slice(1)] = files[k]; delete files[k]; }
  if (Object.keys(files).some(k => /^META-INF\/(encryption|rights)\.xml$/.test(k)) && isDrm(files)) throw new BookError("This book is locked with DRM, so it cannot be opened here.");
  const container = files["META-INF/container.xml"] ? xml(files, "META-INF/container.xml") : null;
  const rootfile = container && findOne(container.children, e => local(e.name) === "rootfile");
  const opfPath = (rootfile && attr(rootfile, "full-path")) || Object.keys(files).find(k => k.endsWith(".opf"));
  if (!opfPath) throw new BookError("This file is not an EPUB (no package document).");
  const opf = xml(files, opfPath);
  const pkg = findOne(opf.children, e => local(e.name) === "package");
  const md = findOne(opf.children, e => local(e.name) === "metadata");
  const dc = (n: string) => md ? findAll(md.children, e => local(e.name) === n && e.name.toLowerCase().includes("dc:") || local(e.name) === n && !e.name.includes(":")).map(e => text(e)).filter(Boolean) : [];
  const metaTags = md ? findAll(md.children, e => local(e.name) === "meta") : [];
  const manifest = new Map<string, { href: string; type: string; props: string }>();
  const mediaTypes = new Map<string, string>();
  for (const it of findAll(opf.children, e => local(e.name) === "item")) {
    const href = resolvePath(opfPath, attr(it, "href") || "");
    manifest.set(it.attribs.id, { href, type: it.attribs["media-type"] || "", props: it.attribs.properties || "" });
    mediaTypes.set(href, it.attribs["media-type"] || "");
  }
  const spineEl = findOne(opf.children, e => local(e.name) === "spine");
  if (!spineEl) throw new BookError("This EPUB has no reading order (spine).");
  const spine = findAll(spineEl.children, e => local(e.name) === "itemref")
    .map(e => ({ item: manifest.get(e.attribs.idref), linear: e.attribs.linear !== "no" }))
    .filter(x => x.item && files[x.item.href] && /x?html|xml/.test(x.item.type || "xhtml"));
  if (!spine.length) throw new BookError("This EPUB has no readable chapters.");
  const navItem = [...manifest.values()].find(i => /\bnav\b/.test(i.props));
  const ncxItem = manifest.get(spineEl.attribs.toc || "") || [...manifest.values()].find(i => i.type === "application/x-dtbncx+xml");

  // cover
  let cover: string | null = [...manifest.values()].find(i => /\bcover-image\b/.test(i.props))?.href || null;
  if (!cover) { const m = metaTags.find(m => m.attribs.name === "cover"); const it = m && manifest.get(m.attribs.content); if (it && /^image\//.test(it.type)) cover = it.href; }
  if (cover && !files[cover]) cover = null;

  const sectionOf = new Map<string, number>();
  spine.forEach((s, i) => sectionOf.set(s.item!.href, i));
  const doms = spine.map(s => { try { return parseXml(mendLost(strFromU8(files[s.item!.href]).replace(/^\uFEFF/, ""))); } catch { return parseXml("<html><body></body></html>"); } });

  // landmarks (EPUB 3 nav) and guide (EPUB 2) give section kinds
  const landmarks = new Map<string, string>();
  let navDom: Document | null = null;
  if (navItem && files[navItem.href]) {
    navDom = xml(files, navItem.href);
    const lm = findOne(navDom.children, e => local(e.name) === "nav" && /landmarks/.test(epubType(e)));
    if (lm) for (const a of findAll(lm.children, e => local(e.name) === "a")) landmarks.set(resolvePath(navItem.href, attr(a, "href") || ""), epubType(a));
  }
  for (const r of findAll(opf.children, e => local(e.name) === "reference")) landmarks.set(resolvePath(opfPath, attr(r, "href") || ""), (r.attribs.type || "").toLowerCase().replace("text", "bodymatter"));

  const stats: BookDoc["stats"] = { sections: spine.length, blocks: 0, words: 0, noterefs: 0, resolved: 0, unresolved: [], notes: 0, math: 0, images: 0, links: 0 };
  const language = (dc("language")[0] || "en").toLowerCase();
  const ctx: Ctx = { files, sectionOf, ids: new Map(), noteTargets: new Map(), images: {}, mediaTypes, stats, language };
  // one walk per document: ids, document order, explicit notes and candidate links (big books have 100k+ elements)
  const order = new Map<Element, number>();
  let seq = 0;
  const all: { els: Element[]; notes: Element[]; links: Element[] }[] = doms.map(d => {
    const els = findAll(d.children, () => true), notes: Element[] = [], links: Element[] = [];
    for (const e of els) {
      if (e.attribs.id) {
        const et = epubType(e);
        if (et && NOTE_TYPES.test(et) && !/noteref/.test(et)) notes.push(e);
      }
      if (local(e.name) === "a") { links.push(e); order.set(e, seq++); } // order is only compared between links
    }
    return { els, notes, links };
  });
  doms.forEach((d, i) => { for (const e of all[i].els) if (e.attribs.id) ctx.ids.set(`${spine[i].item!.href}#${e.attribs.id}`, { section: i, el: e }); });

  // note targets: explicit epub:type notes, then targets of links that look like note references
  const hidden = new Set<Element>();
  const noteKind = (e: Element): Note["kind"] => /endnote|rearnote/.test(epubType(e)) ? "endnote" : /footnote/.test(epubType(e)) ? "footnote" : "note";
  doms.forEach((d, i) => {
    for (const e of all[i].notes) {
      ctx.noteTargets.set(e, `s${i}-${e.attribs.id}`);
      if (local(e.name) === "aside" && /footnote/.test(epubType(e)) && sectionKind(findOne(d.children, x => local(x.name) === "body") || (d as unknown as Element), spine[i].item!.href, landmarks, false) !== "notes") hidden.add(e);
    }
  });
  // heuristic note references (EPUB 2, Gutenberg): collect candidates first, then drop back links, which are the
  // later link of a pair that point at each other
  const cands: { a: Element; t: { section: number; el: Element } }[] = [];
  doms.forEach((d, i) => {
    for (const a of all[i].links) {
      const href = attr(a, "href") || "";
      if (!href.includes("#") || /^[a-z]+:/i.test(href)) continue;
      const lbl = text(a);
      const et = epubType(a);
      if (/backlink/.test(et)) continue;
      const inSup = (a.parent && isEl(a.parent) && ["sup", "small"].includes(local(a.parent.name))) || a.children.some(c => isEl(c) && local(c.name) === "sup");
      const cls = (a.attribs.class || "") + " " + (a.attribs.id || "");
      if (!/noteref/.test(et) && !(NOTEREF_TEXT.test(lbl) && (inSup || /^\[.*\]$/.test(lbl) || /note|fn|ftn/i.test(cls)))) continue;
      const path = href.startsWith("#") ? spine[i].item!.href : resolvePath(spine[i].item!.href, href);
      const t = ctx.ids.get(`${path}#${safeDecode(href.slice(href.indexOf("#") + 1))}`);
      if (t) cands.push({ a, t });
    }
  });
  const candLinks = new Set(cands.map(c => c.a));
  const refBlocks = new Set<Element>();
  for (const { a, t } of cands) {
    const tgtLink = candLinks.has(t.el) ? t.el : null;
    if (tgtLink && (order.get(tgtLink) ?? 0) < (order.get(a) ?? 0) && !/noteref/.test(epubType(a))) continue; // back link
    const host = ctx.noteTargets.has(t.el) ? t.el : closestBlock(t.el);
    if (!ctx.noteTargets.has(host)) ctx.noteTargets.set(host, `s${t.section}-${host.attribs.id || t.el.attribs.id}`);
    if (host !== t.el) ctx.noteTargets.set(t.el, ctx.noteTargets.get(host)!);
    refBlocks.add(closestBlock(a));
  }
  const backlinks = new Set(cands.filter(({ a, t }) => candLinks.has(t.el) && (order.get(t.el) ?? 0) < (order.get(a) ?? 0) && !/noteref/.test(epubType(a))).map(c => c.a));
  ctx.backlinks = backlinks;

  // write sections
  const sections: Section[] = [];
  const writers: SectionWriter[] = [];
  const globalFixed = metaTags.some(m => m.attribs.property === "rendition:layout" && text(m) === "pre-paginated");
  const spineRefs = findAll(spineEl.children, e => local(e.name) === "itemref").filter(e => { const it = manifest.get(e.attribs.idref); return it && files[it.href] && /x?html|xml/.test(it.type || "xhtml"); });
  doms.forEach((d, i) => {
    const path = spine[i].item!.href;
    const props = spineRefs[i]?.attribs.properties || "";
    if ((globalFixed && !/layout-reflowable/.test(props)) || /layout-pre-paginated/.test(props)) {
      const fx = fixedPage(files, path, mediaTypes, ctx.images);
      writers.push(new SectionWriter(ctx, i, path, hidden));
      sections.push({ idx: i, href: path, title: "", kind: "body", linear: spine[i].linear, html: fx.html, blocks: fx.text ? [fx.text] : [], fixed: { w: fx.w, h: fx.h } });
      stats.blocks += fx.text ? 1 : 0; stats.images += fx.imgs;
      return;
    }
    const body = findOne(d.children, e => local(e.name) === "body");
    const w = new SectionWriter(ctx, i, path, hidden);
    w.write(body ? body.children : d.children);
    writers.push(w);
    const isNav = navItem?.href === path;
    const kind = body ? sectionKind(body, path, landmarks, isNav) : "body";
    const h = body && findOne(body.children, e => /^h[1-6]$/.test(local(e.name)));
    const htmlEl = findOne(d.children, e => local(e.name) === "html");
    const secLang = htmlEl && (htmlEl.attribs["xml:lang"] || htmlEl.attribs.lang);
    const secDir = htmlEl && htmlEl.attribs.dir;
    let html = w.out.join("");
    if (secLang || secDir) html = `<div${secLang ? ` lang="${escA(secLang)}"` : ""}${secDir ? ` dir="${escA(secDir)}"` : ""}>${html}</div>`;
    sections.push({ idx: i, href: path, title: h ? text(h).slice(0, 120) : "", kind, linear: spine[i].linear, html, blocks: w.blocks });
    stats.blocks += w.blocks.length; stats.math += w.math; stats.images += w.imgs; stats.links += w.links;
  });

  // notes: body of each target, back links removed
  const notes: Record<string, Note> = {};
  const targetsById = new Map<string, { el: Element; section: number }>();
  for (const [el, id] of ctx.noteTargets) {
    const cur = targetsById.get(id);
    if (!cur || (local(cur.el.name) === "a" && local(el.name) !== "a") || (local(el.name) !== "a" && text(el).length > text(cur.el).length)) targetsById.set(id, { el, section: sectionIdxOf(ctx, el) });
  }
  const labels = new Map<string, string>();
  writers.forEach(w => w.noterefs.forEach(r => { if (!labels.has(r.id)) labels.set(r.id, r.label); }));
  for (const [id, { el, section }] of targetsById) {
    if (!labels.has(id) && !NOTE_TYPES.test(epubType(el))) continue;
    const nw = new SectionWriter({ ...ctx, noteTargets: new Map() }, section, spine[section].item!.href, new Set());
    BACKSET = ctx.backlinks || new Set();
    const body = stripBacklinks(el);
    if (!body.length) continue;
    nw.write(body);
    const html = nw.out.join("").replace(/^\s*(<p[^>]*>)\s*/, "$1");
    const w = writers[section];
    notes[id] = { id, section, block: w.blockOfId.get(el.attribs.id) ?? 0, label: labels.get(id) || "", html, kind: noteKind(el) };
  }
  stats.notes = Object.keys(notes).length;
  stats.resolved = writers.reduce((n, w) => n + w.noterefs.filter(r => notes[r.id]).length, 0);
  for (const w of writers) for (const r of w.noterefs) if (!notes[r.id]) stats.unresolved.push(r.id);

  // toc
  let toc: TocEntry[] = [];
  const blockFor = (path: string, frag: string) => {
    const s = sectionOf.get(path); if (s == null) return null;
    return { section: s, block: frag ? (writers[s].blockOfId.get(safeDecode(frag)) ?? 0) : 0 };
  };
  if (navDom && navItem) {
    const nav = findOne(navDom.children, e => local(e.name) === "nav" && /\btoc\b/.test(epubType(e))) || findOne(navDom.children, e => local(e.name) === "nav");
    const walk = (ol: Element, depth: number) => {
      for (const li of ol.children.filter(c => isEl(c) && local((c as Element).name) === "li") as Element[]) {
        const a = li.children.find(c => isEl(c) && ["a", "span"].includes(local((c as Element).name))) as Element | undefined;
        const href = a && attr(a, "href");
        if (a && href) {
          const p = resolvePath(navItem.href, href); const frag = href.includes("#") ? href.slice(href.indexOf("#") + 1) : "";
          const at = blockFor(p, frag); if (at) toc.push({ title: text(a), depth, ...at });
        }
        const sub = li.children.find(c => isEl(c) && local((c as Element).name) === "ol") as Element | undefined;
        if (sub) walk(sub, depth + 1);
      }
    };
    const ol = nav && findOne(nav.children, e => local(e.name) === "ol");
    if (ol) walk(ol, 0);
  }
  if (!toc.length && ncxItem && files[ncxItem.href]) {
    const ncx = xml(files, ncxItem.href);
    const walk = (parent: Element | Document, depth: number) => {
      for (const np of kids(parent).filter(c => isEl(c) && local((c as Element).name) === "navpoint") as Element[]) {
        const lbl = findOne(np.children, e => local(e.name) === "navlabel");
        const content = np.children.find(c => isEl(c) && local((c as Element).name) === "content") as Element | undefined;
        const src = content?.attribs.src;
        if (src) { const p = resolvePath(ncxItem.href, src); const frag = src.includes("#") ? src.slice(src.indexOf("#") + 1) : ""; const at = blockFor(p, frag); if (at) toc.push({ title: lbl ? text(lbl) : "", depth, ...at }); }
        walk(np, depth + 1);
      }
    };
    const map = findOne(ncx.children, e => local(e.name) === "navmap");
    if (map) walk(map, 0);
  }
  if (!toc.length) toc = sections.filter(s => s.title && s.kind !== "toc").map(s => ({ title: s.title, section: s.idx, block: 0, depth: 0 }));
  toc = toc.filter(t => t.title);

  // Degenerate TOC recovery: some EPUBs (notably Calibre/Gutenberg conversions like The Art of War) ship with a
  // single "Start" TOC entry while packing every chapter heading inside one or two huge HTML files. Recover real
  // chapter headings from <h1>-<h3> in body sections before splitting multi-chapter sections.
  const bodyChars = sections.reduce((sum, s) => sum + (s.kind === "body" && !s.fixed ? s.blocks.join(" ").length : 0), 0);
  const degenerateToc =
    (toc.length <= 2 && bodyChars > 12000) ||
    (toc.length <= 3 && toc.every(t => /^(start|cover|title|contents|table of contents|beginning)$/i.test(t.title.trim())));
  if (degenerateToc) {
    const bareNum = (s: string) => /^\d{1,4}\.?$/.test(s.trim());
    const found: { title: string; section: number; block: number; level: number }[] = [];
    for (const s of sections) {
      if (s.kind !== "body" || s.fixed) continue;
      for (const h of writers[s.idx]?.headings ?? []) {
        if (h.level <= 3 && h.text.length >= 2 && h.text.length <= 100 && !bareNum(h.text)) {
          found.push({ title: h.text, section: s.idx, block: h.block, level: h.level });
        }
      }
    }
    if (found.length >= 2 && found.length <= 120) {
      const minLvl = Math.min(...found.map(f => f.level));
      toc = found.map(f => ({ title: f.title, section: f.section, block: f.block, depth: f.level > minLvl ? 1 : 0 }));
    }
  }

  // Some EPUB builders (notably Project Gutenberg) pack several chapters into one spine file by byte size.
  // Split any multi-chapter spine section at its top-level TOC chapter boundaries so every chapter opens on its own page.
  splitMultiChapterSections(sections, toc, notes, writers, sectionOf);

  // Project Gutenberg wraps every book in a license header and footer. They stay in the text (it is their book),
  // but the book opens at chapter one and the boilerplate is left out of search and AI passages.
  const skip = new Map<number, number>(); // section -> blocks before this index are boilerplate
  let pgStart: { section: number; block: number } | null = null;
  let pgEndSection = -1;
  for (const s of sections) {
    const hb = s.blocks.findIndex(b => PG_START.test(b));
    if (hb >= 0 && !pgStart) { pgStart = { section: s.idx, block: hb + 1 }; skip.set(s.idx, hb + 1); }
    const fb = s.blocks.findIndex(b => PG_END.test(b));
    if (fb >= 0 && pgStart && pgEndSection < 0) {
      pgEndSection = s.idx;
      if (fb <= 1) { skip.set(s.idx, s.blocks.length); s.kind = "back"; } else skip.set(-s.idx - 1, fb);
    }
  }
  if (pgStart) {
    for (const s of sections) {
      if (s.idx < pgStart.section) {
        skip.set(s.idx, s.blocks.length);
        if (s.kind === "body") s.kind = "front";
      } else if (pgEndSection >= 0 && s.idx > pgEndSection) {
        skip.set(s.idx, s.blocks.length);
        if (s.kind === "body") s.kind = "back";
      }
    }
    const s0 = sections[pgStart.section];
    if (s0.kind === "body" && s0.blocks.slice(pgStart.block).join(" ").length < 1500) s0.kind = "front";
  }

  // start: the first body section with real text, after cover, title page and front matter
  const bm = [...landmarks.entries()].find(([, t]) => /bodymatter/.test(t));
  let start = bm ? (sectionOf.get(bm[0]) ?? -1) : -1;
  let startBlock = 0;
  if (pgStart) {
    const after = toc.filter(t => t.section > pgStart!.section || (t.section === pgStart!.section && t.block >= pgStart!.block));
    const one = after.find(t => CHAPTER_ONE.test(t.title)) || after.find(t => t.section > pgStart!.section);
    if (one) { start = one.section; startBlock = one.block; } else { start = pgStart.section; startBlock = pgStart.block; }
  }
  const FRONT_BOILERPLATE = /^(?:important\s+notes?|disclaimer|copyright|dedication|praise\s+for|acknowledg?ments?|also\s+by|about\s+the\s+author|table\s+of\s+contents|contents|title\s*page|imprint|colophon)\b/i;
  if (start < 0 || (sections[start]?.kind !== "body" && !pgStart) || (!pgStart && FRONT_BOILERPLATE.test(sections[start]?.title || ""))) {
    const cleanBody = sections.findIndex(s => s.kind === "body" && s.linear && s.blocks.join(" ").length > 200 && !FRONT_BOILERPLATE.test(s.title || ""));
    start = cleanBody >= 0 ? cleanBody : sections.findIndex(s => s.kind === "body" && s.linear && s.blocks.join(" ").length > 200);
    startBlock = 0;
  }
  if (start < 0 || globalFixed) { start = 0; startBlock = 0; }

  const passages = buildPassages(sections, toc, writers, skip);
  for (const s of sections) for (const b of s.blocks) stats.words += b ? b.split(" ").length : 0;

  const title = dc("title")[0] || spine[0].item!.href.replace(/.*\//, "").replace(/\.x?html?$/, "") || "Untitled";
  const creators = md ? findAll(md.children, e => local(e.name) === "creator") : [];
  const authors = creators.filter(c => !c.attribs.id || (roles => !roles.length || roles.includes("aut"))(metaTags.filter(m => m.attribs.refines === `#${c.attribs.id}` && m.attribs.property === "role").map(text))).map(c => cleanAuthor(text(c))).filter(Boolean);
  const rtl = (spineEl.attribs["page-progression-direction"] === "rtl" && !/^(ja|zh|ko)/.test(language)) || /^(ar|he|fa|ur|yi|ps|sd|ug)\b/.test(language);
  const css = Object.keys(files).filter(k => k.endsWith(".css")).map(k => strFromU8(files[k])).join("\n");
  const vertical = /writing-mode\s*:\s*vertical-(rl|lr)/i.test(css) && /^(ja|zh|ko)/.test(language);

  const BOOK_HOSTS = /(^|\.)(wikisource\.org|gutenberg\.org|standardebooks\.org|archive\.org|openlibrary\.org|wikibooks\.org|fadedpage\.com)$/;
  const rawKind = metaTags.find(m => m.attribs.property === "vicaria:kind");
  const kindVal = rawKind ? text(rawKind).toLowerCase() : "";
  const validKinds = new Set(["book", "pdf", "article", "video", "podcast", "post"]);
  let kind: BookMeta["kind"] = validKinds.has(kindVal) ? (kindVal as BookMeta["kind"]) : undefined;
  const rawSource = metaTags.find(m => m.attribs.property === "vicaria:source");
  const dcSource = dc("source")[0] || "";
  const sourceVal = (rawSource ? text(rawSource).trim() : "") || dcSource.trim();
  let sourceUrl = /^https?:\/\//i.test(sourceVal) ? sourceVal.slice(0, 500) : undefined;
  const rawAudio = metaTags.find(m => m.attribs.property === "vicaria:audio");
  const audioVal = rawAudio ? text(rawAudio).trim() : "";
  const audioUrl = /^https:\/\//i.test(audioVal) && audioVal.length <= 2000 ? audioVal : undefined;
  const rawDur = metaTags.find(m => m.attribs.property === "vicaria:duration");
  const durVal = rawDur ? Number(text(rawDur).trim()) : 0;
  const audioSec = audioUrl && Number.isInteger(durVal) && durVal > 0 && durVal < 360000 ? durVal : undefined;

  // Recover sourceUrl and content kind for older imported articles (pre-v1.3.0) and external web-article EPUBs.
  const identifiers = dc("identifier").map(x => x.toLowerCase());
  const dcTypes = dc("type").map(x => x.toLowerCase());
  const dcPubs = dc("publisher").map(x => x.toLowerCase());
  const joinedAuthor = (authors[0] ? authors.join(", ") : "").trim();
  if (!sourceUrl && sections.length <= 2) {
    const headText = sections[0]?.blocks.slice(0, 4).join(" ") || "";
    const urlMatch = headText.match(/https?:\/\/[^\s<>"')]+/i) || sections[0]?.html.slice(0, 1200).match(/href="(https?:\/\/[^"]+)"/i);
    if (urlMatch) sourceUrl = (urlMatch[1] || urlMatch[0]).slice(0, 500);
  }
  if (!kind) {
    const hostFromUrl = (() => {
      if (!sourceUrl) return "";
      try { return new URL(sourceUrl).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; }
    })();
    const isVicArticle = identifiers.some(x => x.startsWith("urn:vicaria:article:"));
    const isArticleType = dcTypes.some(x => /\b(article|essay|blog|post|newsletter|web)\b/.test(x));
    const isPodcastType = dcTypes.some(x => /\bpodcast\b/.test(x));
    const isVideoType = dcTypes.some(x => /\bvideo\b/.test(x));
    const isWebPub = dcPubs.some(x => /\b(substack|medium|instapaper|pocket|readwise|omnivore|fivefilters|wallabag|paulgraham|stratechery|waitbutwhy|fs\.blog)\b/.test(x));
    const domainAuthor = /^(?:[a-z0-9-]+\.)+(?:com|org|net|io|co|blog|substack\.com|edu|gov)$/i.test(joinedAuthor) || /^(saved article|web article)$/i.test(joinedAuthor);
    const hasOpenOriginal = sections.length <= 2 && /Open original|class="src"/i.test(sections[0]?.html.slice(0, 1500) || "");

    if (isPodcastType || /spotify\.com$|podcasts\.apple\.com$|overcast\.fm$|pocketcasts\.com$/.test(hostFromUrl)) kind = "podcast";
    else if (isVideoType || /^((m|music)\.)?youtube(-nocookie)?\.com$|^youtu\.be$/i.test(hostFromUrl)) kind = "video";
    else if (/^(mobile\.)?(x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com$/i.test(hostFromUrl)) kind = "post";
    // a library of books (a short story from Wikisource has one chapter and a source address too: the Spanish story the
    // app ships with was filed as an article until 2026-12-08)
    else if (BOOK_HOSTS.test(hostFromUrl)) kind = undefined;
    else if (isVicArticle || isArticleType || isWebPub || hasOpenOriginal || (sections.length === 1 && (domainAuthor || (!!sourceUrl && stats.words < 25000)))) {
      kind = "article";
    }
  }

  const meta: BookMeta = {
    id: hash.slice(0, 16), sha256: hash, title: title.slice(0, 300), author: (joinedAuthor || (sourceUrl && known(sourceUrl).author) || "").slice(0, 300),
    language, dir: rtl ? "rtl" : "ltr", vertical, cover, size: bytes.length, addedAt, start,
    ...(startBlock ? { startBlock } : {}),
    ...(kind ? { kind } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(audioUrl ? { audioUrl } : {}),
    ...(audioSec ? { audioSec } : {}),
  };
  const images: Record<string, Uint8Array> = {};
  const maybeCleanImg = (p: string, raw: Uint8Array) => (/svg/i.test(ctx.images[p] || "") || /\.svg$/i.test(p)) ? sanitizeSvgBytes(raw) : raw;
  for (const p of Object.keys(ctx.images)) images[p] = maybeCleanImg(p, files[p]);
  if (cover && !images[cover]) { ctx.images[cover] = mediaTypes.get(cover) || "image/jpeg"; images[cover] = maybeCleanImg(cover, files[cover]); }
  void pkg;
  return { doc: { v: PARSER_VERSION, meta, sections, toc, notes, passages, images: ctx.images, stats }, images };
}

const FIXED_CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src blob: data:; style-src 'unsafe-inline'; font-src blob: data:;">`;

// Fixed-layout page: the page's own markup, active tags/scripts/handlers and external trackers removed,
// CSS inlined, strict CSP injected, resources listed so the reader can swap in local URLs.
// It is shown in a sandboxed frame with scripts disabled.
function fixedPage(files: Files, path: string, mediaTypes: Map<string, string>, images: Record<string, string>) {
  let src = strFromU8(files[path]).replace(/^\uFEFF/, "");
  const vp = src.match(/<meta[^>]+name="viewport"[^>]+content="([^"]+)"/i)?.[1] || "";
  const w = +(vp.match(/width\s*=\s*(\d+)/)?.[1] || 0) || 1000, h = +(vp.match(/height\s*=\s*(\d+)/)?.[1] || 0) || 1400;
  // Strip dangerous elements, http-equiv refreshes, inline handlers, and javascript:/vbscript: URIs
  src = src
    .replace(/<(script|iframe|object|embed|applet|foreignObject|form)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(script|iframe|object|embed|applet|foreignObject|form|base)\b[^>]*\/?>/gi, "")
    .replace(/<meta\b[^>]*http-equiv\s*=[^>]*>/gi, "")
    .replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(?:javascript|vbscript)\s*:/gi, "blocked:");
  let imgs = 0;
  const res = (rel: string, base = path) => { const p = resolvePath(base, rel); if (files[p]) { images[p] = mediaTypes.get(p) || "application/octet-stream"; imgs++; return `vic-res:${p}`; } return ""; };
  const cleanCss = (css: string, base: string) => css
    .replace(/@import\b[^;]+;?/gi, "")
    .replace(/url\(\s*['"]?([^'")]+)['"]?\s*\)/gi, (_u, u: string) => {
      const t = u.trim();
      if (/^data:(?:image|font)\//i.test(t)) return `url("${t}")`;
      if (/^(?:https?:|\/\/|javascript:|vbscript:|data:)/i.test(t)) return "none";
      const local = res(t, base);
      return local ? `url("${local}")` : "none";
    });
  src = src.replace(/<link[^>]+href="([^"]+\.css)"[^>]*>/gi, (_m, href) => {
    const p = resolvePath(path, href); if (!files[p]) return "";
    return `<style>${cleanCss(strFromU8(files[p]), p).replace(/<\/style/gi, "")}</style>`;
  });
  src = src.replace(/<link\b[^>]*>/gi, "");
  src = src.replace(/<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi, (_m, attrs, css) => `<style${attrs}>${cleanCss(css, path)}</style>`);
  // Block external tracking pixels & non-image data URIs; only allow local book resources or safe data:image/
  src = src.replace(/\b(src|xlink:href)\s*=\s*"([^"#][^"]*)"/gi, (_m, a, u: string) => {
    const t = u.trim();
    if (/^data:image\/(?:png|jpeg|jpg|gif|webp);base64,/i.test(t)) return `${a}="${t}"`;
    if (/^(?:https?:|\/\/|data:|javascript:|vbscript:)/i.test(t)) return `${a}=""`;
    const local = res(t);
    return local ? `${a}="${local}"` : `${a}=""`;
  });
  // Inject strict CSP so even inside sandboxed srcdoc iframe no network or script execution is possible
  src = /<head\b[^>]*>/i.test(src) ? src.replace(/<head\b[^>]*>/i, m => `${m}${FIXED_CSP}`) : `${FIXED_CSP}${src}`;
  const textOnly = DomUtils.textContent(parseXml(src.replace(/<style[\s\S]*?<\/style>/gi, ""))).replace(/\s+/g, " ").trim();
  return { html: src.replace(/^<\?xml[^>]*>\s*/, ""), w, h, text: textOnly, imgs };
}

function sectionIdxOf(ctx: Ctx, el: Element): number {
  for (const [, v] of ctx.ids) if (v.el === el) return v.section;
  let n: AnyNode | null = el;
  while (n && n.parent) n = n.parent;
  for (const [, v] of ctx.ids) { let m: AnyNode | null = v.el; while (m && m.parent) m = m.parent; if (m === n) return v.section; }
  return 0;
}

let BACKSET: Set<Element> = new Set();
function stripBacklinks(el: Element): AnyNode[] {
  const clone = (n: AnyNode): AnyNode | null => {
    if (isEl(n)) {
      if (local(n.name) === "a" && (/backlink/.test(epubType(n)) || BACKSET.has(n) || (BACKLINK.test(text(n)) && (attr(n, "href") || "").includes("#") && n === firstOrLastLink(el, n)))) return null;
      const c = { ...n, children: [] as AnyNode[] } as Element;
      Object.setPrototypeOf(c, Object.getPrototypeOf(n));
      c.children = n.children.map(clone).filter(Boolean) as AnyNode[];
      return c;
    }
    return n;
  };
  const isAside = ["aside", "li", "div", "section", "p"].includes(local(el.name));
  const root = clone(el) as Element | null;
  if (!root) return [];
  return isAside && local(el.name) !== "p" ? root.children : [root];
}
function firstOrLastLink(root: Element, a: Element) {
  const links = findAll(root.children, e => local(e.name) === "a" && !!attr(e, "href"));
  return links[0] === a || links[links.length - 1] === a ? a : null;
}

function isDrm(files: Files): boolean {
  const enc = files["META-INF/encryption.xml"];
  if (!enc) return !!files["META-INF/rights.xml"];
  const s = strFromU8(enc);
  // font obfuscation (IDPF and Adobe) is not DRM; anything else is
  const algs = [...s.matchAll(/Algorithm="([^"]+)"/g)].map(m => m[1]);
  return algs.some(a => !/idpf\.org\/2008\/embedding|ns\.adobe\.com\/pdf\/enc#RC/.test(a));
}

// Passages for AI and search: about 150 to 400 words, inside one section, broken at headings.
export function buildPassages(sections: Section[], toc: TocEntry[], writers: { noterefs: { block: number; id: string }[] }[] = [], skip = new Map<number, number>()): Passage[] {
  const out: Passage[] = [];
  const tocAt = (s: number, b: number) => {
    const path: string[] = [];
    for (const t of toc) { if (t.section < s || (t.section === s && t.block <= b)) { path.length = t.depth; path[t.depth] = t.title; } }
    return path.filter(Boolean).join(" / ");
  };
  for (const s of sections) {
    if (s.kind === "toc" || s.kind === "cover" || s.kind === "front") continue;
    const refs = writers[s.idx]?.noterefs ?? [];
    let b0 = -1, words = 0, buf: string[] = [];
    const flush = (b1: number) => {
      if (b0 < 0 || !buf.join("").trim()) { b0 = -1; buf = []; words = 0; return; }
      const notes = [...new Set(refs.filter(r => r.block >= b0 && r.block <= b1).map(r => r.id))];
      out.push({ id: `${s.idx}:${b0}`, section: s.idx, b0, b1, chapter: tocAt(s.idx, b0), text: buf.join("\n"), notes });
      b0 = -1; buf = []; words = 0;
    };
    const from = skip.get(s.idx) ?? 0, until = skip.get(-s.idx - 1) ?? s.blocks.length; // license header and footer
    s.blocks.forEach((t, b) => {
      if (b < from || b >= until) return;
      const w = t ? t.split(" ").length : 0;
      if (b0 >= 0 && (words + w > 400 && words >= 150)) flush(b - 1);
      if (!t) return;
      if (b0 < 0) b0 = b;
      buf.push(t); words += w;
    });
    flush(s.blocks.length - 1);
  }
  return out;
}
