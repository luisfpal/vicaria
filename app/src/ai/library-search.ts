// Which passages of the whole library go to the model. Every item is searched (a book, an essay, a post, a PDF, a
// video's or an episode's words), with BM25 for the words, the on-device vectors for the meaning where an item has them,
// and the reader's own highlights as a vote; the lists are joined by reciprocal rank. Several queries are asked at once
// (library-ask.ts turns one broad question into them), and no single item may fill the answer.
import type { Passage } from "../core/types";
import { fold } from "../core/find";
import { terms } from "./retrieve";

export interface Item { id: string; title: string; author: string; kind?: string; tags?: string[]; language?: string }
export interface Own { book: string; text: string; note?: string }
export interface Hit { book: string; pid: string }
export interface Evidence { book: string; section: number; block: number; chapter: string; text: string; own: string[] }
export interface Ask { queries: string[]; items?: string[]; wide?: boolean; own?: Own[]; meaning?: Hit[][]; max?: number; chars?: number }

// a word and its forms: "patience" finds "patient", "habits" finds "habit" (both languages end their words late)
const stem = (w: string) => w.length >= 7 ? w.slice(0, -2) : w.length >= 5 ? w.replace(/(?:es|s|[aeo])$/, "") : w;
const RRF = 60, PASSAGE = 1100;

type Row = { it: Item; ps: Passage[]; folded: string[]; head: string };
// folded text of the items searched lately: a second question does not read and fold the library again
const cache = new Map<string, { ps: Passage[]; folded: string[]; size: number }>(); let held = 0; const HOLD = 40_000_000;
async function rows(items: Item[], load: (id: string) => Promise<Passage[] | undefined>): Promise<Row[]> {
  const out: Row[] = [];
  for (const it of items) {
    let c = cache.get(it.id);
    if (!c) {
      const ps = (await load(it.id).catch(() => undefined)) ?? []; if (!ps.length) continue;
      const folded = ps.map(p => fold(p.text)); c = { ps, folded, size: folded.reduce((n, s) => n + s.length, 0) };
      if (held + c.size <= HOLD) { cache.set(it.id, c); held += c.size; }
    }
    out.push({ it, ps: c.ps, folded: c.folded, head: fold(`${it.title} ${it.author} ${(it.tags ?? []).join(" ")}`) });
  }
  return out;
}
export const forget = (id: string) => { const c = cache.get(id); if (c) { held -= c.size; cache.delete(id); } };

// how many words of the text start with this one
const letter = (c: number) => c < 128 ? (c > 96 && c < 123) || (c > 47 && c < 58) : /[\p{L}\p{N}]/u.test(String.fromCharCode(c));
function count(text: string, w: string): number {
  let n = 0; for (let i = text.indexOf(w); i >= 0; i = text.indexOf(w, i + w.length)) if (!i || !letter(text.charCodeAt(i - 1))) n++;
  return n;
}
// a large library is searched in short turns, so that the screen goes on moving on a slow phone
const turn = () => new Promise<void>(ok => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok(); }; c.port2.postMessage(0); });
const TURN = 12;

// BM25 over every passage, one pass for all the queries. The item's title and author and the passage's chapter count as
// words of the passage: a paragraph of an episode about sleep rarely says "sleep" itself (contextual retrieval, without
// a model to write it).
async function rank(rs: Row[], queries: string[], k: number): Promise<Hit[][]> {
  const asked = queries.map(q => [...new Set(terms(q).map(stem))].filter(w => w.length > 1)), words = [...new Set(asked.flat())]; if (!words.length) return [];
  const df = words.map(() => 0), found: { r: Row; i: number; tf: number[]; len: number }[] = []; let n = 0, total = 0, since = performance.now();
  for (const r of rs) {
    const head = words.map(w => count(r.head, w) > 0); let chapter = "", inChapter = words.map(() => false);
    for (let i = 0; i < r.ps.length; i++) {
      const ch = r.ps[i].chapter ?? "", text = r.folded[i], len = text.length / 6; n++; total += len; let any = false;
      if (ch !== chapter) { chapter = ch; const c = fold(ch); inChapter = words.map(w => count(c, w) > 0); }
      const tf = words.map((w, j) => { const c = count(text, w) + (head[j] || inChapter[j] ? 0.5 : 0); if (c) { df[j]++; any = true; } return c; });
      if (any) found.push({ r, i, tf, len });
      if (!(i & 31) && performance.now() - since > TURN) { await turn(); since = performance.now(); }
    }
  }
  const avg = total / (n || 1), idf = df.map(d => Math.log(1 + (n - d + 0.5) / (d + 0.5))), lists: Hit[][] = [];
  for (const q of asked) {
    const js = q.map(w => words.indexOf(w)), scored: { f: (typeof found)[number]; s: number }[] = [];
    for (const f of found) {
      let s = 0; for (const j of js) if (f.tf[j]) s += idf[j] * (f.tf[j] * 2.2) / (f.tf[j] + 1.2 * (0.25 + 0.75 * f.len / avg));
      // passages of three words (a caption, a heading) say little however well they match
      if (s) scored.push({ f, s: s * Math.min(1, f.len / 12) });
    }
    lists.push(scored.sort((a, b) => b.s - a.s).slice(0, k).map(({ f }) => ({ book: f.r.it.id, pid: f.r.ps[f.i].id })));
    if (performance.now() - since > TURN) { await turn(); since = performance.now(); }
  }
  return lists;
}

// where in a passage most of the question's words stand together, the long ones counting more: the part to send when it
// is long, and the paragraph a citation opens (a passage joins several, one a line)
function best(folded: string, query: string, span: number): number {
  const hits = [...new Set(terms(query).map(stem))].filter(w => w.length > 2).flatMap(w => [...folded.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${w}`, "gu"))].map(m => ({ w, at: m.index! })));
  let from = 0, top = -1;
  for (const h of hits) {
    const near = new Set(hits.filter(x => x.at >= h.at && x.at < h.at + span).map(x => x.w)); let v = 0; for (const w of near) v += w.length;
    if (v > top) { top = v; from = h.at; }
  }
  return from;
}
function clip(text: string, folded: string, query: string): string {
  if (text.length <= PASSAGE) return text;
  let a = Math.max(0, Math.min(best(folded, query, PASSAGE * 0.7) - Math.round(PASSAGE * 0.2), text.length - PASSAGE)); 
  // cut between words; a language that writes without spaces is cut where it is
  const word = text.indexOf(" ", a) + 1; if (a && word && word < a + 60) a = word;
  const end = a + PASSAGE, last = text.lastIndexOf(" ", end), b = end >= text.length ? text.length : last > end - 60 ? last : end;
  return (a ? "…" : "") + text.slice(a, b) + (b < text.length ? "…" : "");
}
// Its paragraph's number. Pictures have none in the passage, and a piece of code has several lines: the words decide
function blockOf(p: Passage, folded: string, query: string, blocks?: string[]): number {
  const at = best(folded, query, 240), from = folded.lastIndexOf("\n", at) + 1, to = folded.indexOf("\n", from), line = folded.slice(from, to < 0 ? undefined : to);
  const i = blocks ? blocks.slice(p.b0, p.b1 + 1).findIndex(b => fold(b).includes(line)) : -1;
  return i >= 0 ? p.b0 + i : Math.min(p.b1, p.b0 + (folded.slice(0, from).match(/\n/g)?.length ?? 0));
}

export async function searchLibrary(items: Item[], ask: Ask, load: (id: string) => Promise<Passage[] | undefined>, blocks?: (id: string, section: number) => Promise<string[] | undefined>): Promise<Evidence[]> {
  const rs = await rows(items, load), max = ask.max ?? 16, score = new Map<string, { h: Hit; s: number }>();
  const by = new Map(rs.map(r => [r.it.id, r])), at = new Map(rs.map(r => [r.it.id, new Map(r.ps.map((p, i) => [p.id, i]))]));
  const vote = (list: Hit[], w = 1) => list.forEach((h, i) => { if (!at.get(h.book)?.has(h.pid)) return; const k = `${h.book} ${h.pid}`, x = score.get(k) ?? { h, s: 0 }; x.s += w / (RRF + i); score.set(k, x); });
  // the passages the reader marked, and what they wrote there
  const own = new Map<string, string[]>(), mine: Hit[] = []; let since = performance.now();
  for (const o of ask.own ?? []) {
    if (performance.now() - since > TURN) { await turn(); since = performance.now(); }
    const r = by.get(o.book); if (!r) continue; const key = fold(o.text).slice(0, 60); if (key.length < 8) continue;
    const i = r.folded.findIndex(f => f.includes(key)); if (i < 0) continue;
    const k = `${o.book} ${r.ps[i].id}`; if (!own.has(k)) { own.set(k, []); mine.push({ book: o.book, pid: r.ps[i].id }); }
    if (o.note) own.get(k)!.push(o.note.slice(0, 200));
  }
  for (const l of await rank(rs, ask.queries, 40)) vote(l);
  for (const l of ask.meaning ?? []) vote(l);
  // a highlight among the matches counts more; for a question about the whole library it also stands on its own
  for (const h of mine) { const x = score.get(`${h.book} ${h.pid}`); if (x) x.s *= 1.35; }
  if (ask.wide) { const seen = new Map<string, number>(); vote([...mine].map(h => { const n = seen.get(h.book) ?? 0; seen.set(h.book, n + 1); return { h, n }; }).sort((a, b) => a.n - b.n).map(x => x.h).slice(0, 40), 0.8); }
  const list = [...score.values()].sort((a, b) => b.s - a.s).map(x => x.h), named = new Set(ask.items ?? []);
  // the items the question names come first; then the best, a few from each item, so that several sources speak
  const cap = ask.wide ? 2 : 4, per = new Map<string, number>(), out: Hit[] = [], taken = new Set<string>();
  const take = (h: Hit) => { const k = `${h.book} ${h.pid}`; if (taken.has(k) || out.length >= max) return; taken.add(k); per.set(h.book, (per.get(h.book) ?? 0) + 1); out.push(h); };
  for (const id of named) {
    let k = 0; for (const h of list) if (h.book === id && k < 4) { take(h); k++; }
    if (!k) for (const p of [...(by.get(id)?.ps ?? [])].sort((a, b) => Math.min(600, b.text.length) - Math.min(600, a.text.length)).slice(0, 2)) take({ book: id, pid: p.id });
  }
  for (const h of list) if ((per.get(h.book) ?? 0) < cap) take(h);
  let chars = ask.chars ?? 16_000; const q = ask.queries.join(" "), ev: Evidence[] = [];
  for (const h of out) {
    const r = by.get(h.book)!, i = at.get(h.book)!.get(h.pid)!, p = r.ps[i], text = clip(p.text, r.folded[i], q);
    if ((chars -= text.length) < 0) break;
    ev.push({ book: h.book, section: p.section, block: blockOf(p, r.folded[i], q, await blocks?.(h.book, p.section).catch(() => undefined)), chapter: p.chapter, text, own: own.get(`${h.book} ${h.pid}`) ?? [] });
  }
  return ev;
}
