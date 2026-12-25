// A reading place is a paragraph's number. When a better importer reads a book again its paragraphs may be counted
// otherwise, so the place is carried over by its words: found again in the new text, and kept beside the mark anchors
// (op id -> anchor), which ops.position() asks first. A place whose number still holds the same words is left alone.
import { get, put } from "./idb";
import { latest, resolver, type StoredAnchor } from "./ops";
import { head, section } from "./read";
import { tight } from "./reanchor";
import { PARSER_VERSION, type Op } from "./types";

export interface Place { id: string; book: string; section: number; block: number; text: string }
export async function placeIn(ops: Op[], book: string): Promise<Place | null> {
  const r = resolver(ops), o = latest(ops, "pos", x => r.bookOf(x) === book && typeof x.v.section === "number");
  if (!o) return null;
  const was = await get<StoredAnchor>("anchors", o.id); // carried over once already, by an earlier importer
  const s = was?.a?.section ?? Number(o.v.section), b = was?.a?.block ?? Number(o.v.block || 0);
  const text = (await section(book, s))?.blocks[b];
  return text ? { id: o.id, book, section: s, block: b, text } : null;
}
// The paragraph with the same letters; else the one that holds most of them: the first of those the old one was split
// into, or the one it is now part of. The nearest when there are several.
export function findPlace(p: Place, secs: { idx: number; blocks: string[] }[]): { section: number; block: number } | null {
  let best: { section: number; block: number } | null = null, most = 1, near = Infinity;
  const was = tight(p.text);
  if (was) for (const s of secs) s.blocks.forEach((text, b) => {
    const t = tight(text), n = t === was ? Infinity : t && was.startsWith(t) ? t.length : was.length > 20 && t.includes(was) ? was.length : 0;
    const far = Math.abs(s.idx - p.section) * 1e5 + Math.abs(b - p.block);
    if (n > most || (n === most && far < near)) { most = n; near = far; best = { section: s.idx, block: b }; }
  });
  return best;
}
// Words that are found nowhere: the same number, or the start when it is another kind of document (the page about a paper,
// and the paper)
export async function placeNow(p: Place, other = false): Promise<{ section: number; block: number } | null> {
  const h = await head(p.book); if (!h) return null;
  const secs = (await Promise.all(h.sectionInfo.map(s => section(p.book, s.idx)))).filter(s => !!s);
  return findPlace(p, secs) ?? (other ? { section: h.meta.start, block: h.meta.startBlock ?? 0 } : { section: p.section, block: p.block });
}
export async function carryPlace(p: Place, other = false): Promise<void> {
  const at = await placeNow(p, other); if (!at) return;
  await put("anchors", { p: PARSER_VERSION, a: { ...at, offset: 0, exact: "", prefix: "", suffix: "" }, book: p.book } satisfies StoredAnchor, p.id);
}
// the words at a spot of a book as it is now
export async function wordsAt(book: string, at: { section: number; block: number }): Promise<Place | null> {
  const text = (await section(book, at.section))?.blocks[at.block];
  return text ? { id: "", book, section: at.section, block: at.block, text } : null;
}
