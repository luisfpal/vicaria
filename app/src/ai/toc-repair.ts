// Optional AI-assisted Table of Contents repair for books with broken/missing EPUB chapters (e.g. single-entry
// "Start" TOCs or aphorism-fragmented Calibre conversions). Saves repaired TOC entries as an additive synced
// document (docs.ts: "tocfix") without ever mutating the original EPUB bytes or stored highlights.
import type { Section, TocEntry } from "../core/types";
import { saveDoc } from "../core/docs";
import { activeRoute, stream } from "./providers";

const KEY = "vic:tocfix:v1";

function loadAll(): Record<string, TocEntry[]> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, TocEntry[]> : {};
  } catch {
    return {};
  }
}

export function loadTocFix(bookId: string): TocEntry[] | null {
  const list = loadAll()[bookId];
  return Array.isArray(list) && list.length > 0 ? list : null;
}

export async function saveTocFix(bookId: string, toc: TocEntry[]): Promise<void> {
  const prev = loadAll();
  const next = { ...prev, [bookId]: toc };
  await saveDoc("tocfix", next, prev);
}

export async function clearTocFix(bookId: string): Promise<void> {
  const prev = loadAll();
  if (!(bookId in prev)) return;
  const next = { ...prev };
  delete next[bookId];
  await saveDoc("tocfix", next, prev);
}

export interface TocCandidate {
  section: number;
  block: number;
  text: string;
}

const CHAPTER_HINT = /^(?:chapter|chap\.?|cap[ií]tulo|part|parte|book|libro|section|secci[oó]n|prologue|pr[oó]logo|epilogue|ep[ií]logo|preface|prefacio|introduction|introducci[oó]n|appendix|ap[eé]ndice|afterword|foreword|[ivxlc]{1,6}[\s.:\u2014-]|[0-9]{1,3}\.\s+[A-ZÁÉÍÓÚÑ])/i;

// Extract compact heading-like candidate blocks across all body sections so even a 1,000-page book fits in ~3 KB.
export function tocCandidates(sections: Pick<Section, "idx" | "kind" | "title" | "blocks" | "fixed">[], max = 180): TocCandidate[] {
  const out: TocCandidate[] = [];
  const seen = new Set<string>();
  const add = (section: number, block: number, raw: string) => {
    const text = raw.replace(/\s+/g, " ").trim();
    if (!text || text.length > 130) return;
    if (/^\d{1,4}\.?$/.test(text)) return; // skip bare aphorism/page numbers
    const k = `${section}:${block}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ section, block, text });
  };

  for (const s of sections) {
    if (s.kind === "cover" || s.kind === "toc" || s.fixed) continue;
    if (s.title) add(s.idx, 0, s.title);
    for (let b = 0; b < s.blocks.length; b++) {
      const t = s.blocks[b]?.trim() || "";
      if (!t || t.length > 110) continue;
      const isFirst = b === 0;
      const isShortHeading = t.length >= 3 && t.length <= 85 && !/[.?!]$/.test(t) && (CHAPTER_HINT.test(t) || t === t.toUpperCase());
      if (isFirst || isShortHeading) add(s.idx, b, t);
      if (out.length >= max) return out;
    }
  }
  return out;
}

export function parseRepairedToc(raw: string, valid: Set<string>): TocEntry[] {
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return [];
  try {
    const j = JSON.parse(m[0]) as { toc?: unknown[] };
    if (!Array.isArray(j.toc)) return [];
    const out: TocEntry[] = [];
    const seen = new Set<string>();
    for (const item of j.toc) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      const title = String(r.title || "").replace(/\s+/g, " ").replace(/\u2014/g, "-").trim().slice(0, 120);
      const section = Number(r.section);
      const block = Number(r.block);
      const depth = Number(r.depth) > 0 ? 1 : 0;
      if (!title || !Number.isInteger(section) || !Number.isInteger(block)) continue;
      const k = `${section}:${block}`;
      if (!valid.has(k) || seen.has(k)) continue;
      seen.add(k);
      out.push({ title, section, block, depth });
    }
    return out.sort((a, b) => a.section - b.section || a.block - b.block);
  } catch {
    return [];
  }
}

export const NON_CHAPTER_RE = /^(?:important\s+notes?|disclaimer|copyright|dedication|praise\s+for|acknowledg?ments?|also\s+by|about\s+the\s+author|table\s+of\s+contents|contents|title\s*page|cover|imprint|colophon|index|bibliography)\b/i;
export const isNonChapterTitle = (title: string) => NON_CHAPTER_RE.test(title.trim());

export async function repairTocWithAi(
  book: { title: string; author?: string; language?: string },
  sections: Pick<Section, "idx" | "kind" | "title" | "blocks" | "fixed">[],
): Promise<TocEntry[]> {
  const r = activeRoute();
  if (!r) throw new Error("No AI provider connected.");
  const cands = tocCandidates(sections);
  if (cands.length < 2) return [];
  const valid = new Set(cands.map(c => `${c.section}:${c.block}`));
  const lines = cands.map(c => `[${c.section}:${c.block}] ${c.text}`).join("\n");
  const prompt = [
    `You are repairing the broken Table of Contents for "${book.title}"${book.author ? ` by ${book.author}` : ""}.`,
    "Below are candidate headings from the book as [section:block] text.",
    "Preserve the COMPLETE structural Table of Contents in reading order: Forewords, Prefaces, Introductions, Parts, Chapters, Subsections, Epilogues, and Appendices.",
    "Exclude ONLY bare aphorism/verse numbers, footnotes, stray quotes, running headers, and copyright lines.",
    "Keep each title clean and in the book's original language (depth 0 for top-level parts/chapters/front-back sections, depth 1 for sub-chapters/subsections).",
    `Return ONLY JSON: {"toc":[{"title":"...","section":0,"block":0,"depth":0}]}`,
    "",
    lines,
  ].join("\n");
  const res = await stream(r.route, r.key, [{ role: "user", content: prompt }], { maxTokens: 1800, json: true });
  return parseRepairedToc(res.text, valid);
}
