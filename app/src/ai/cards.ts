// Chapter cards, ported from 0.x (book_reader/cards.py, prompt version c3): one core claim and three lessons per
// chapter, the book's own terms, and a diagram only when the ideas have a structure a list cannot show. Limits, a
// repetition check and the diagram's shape are checked here; a card that fails is rewritten once, then whatever still
// repeats in optional fields is dropped and a diagram that still fails is left out.
import { stream, type Route } from "./providers";

export const CARD_VERSION = "c3";
export interface Lesson { lesson: string; why: string }
export interface Term { term: string; meaning: string }
export interface QuotePick { quote: string; why: string }
export type Diagram =
  | { type: "cause" | "process" | "cycle" | "map"; title: string; nodes: { id: string; label: string }[]; edges: { from: string; to: string; label: string }[] }
  | { type: "compare"; title: string; sides: [string, string]; rows: { aspect: string; a: string; b: string }[] }
  | { type: "none"; why?: string };
export interface Card { core: string; lessons: Lesson[]; remember?: string; terms?: Term[]; quotes?: QuotePick[]; diagram?: Diagram; model?: string; v?: string }

const LIMITS = { core: 30, lesson: 14, why: 32, remember: 18 } as const;
export const STYLE = [
  "You make chapter cards: the shortest faithful record of what one chapter teaches, for a reader who wants to remember and use it.",
  "Explain from first principles with Feynman-level clarity: strip away jargon, academic filler and complexity to reveal the real causal mechanism, in plain words a smart 15-year-old immediately grasps.",
  "Grounding: every field must come from this chapter. Use the chapter's own examples, names and numbers; never import outside facts, never invent a cause, a quotation or a statistic. When the chapter only hints at something, say less rather than more.",
  "Every lesson must be practical, memorable and a different sub-claim. Every field must add something new: never restate a claim in different words. No filler, no praise, no em dashes, no \"the author argues\", no \"this chapter discusses\": state the idea itself.",
  "Define before you use: any word the book gives its own meaning, or any technical term, goes in \"terms\" in plain words.",
  "Never make a summary longer than the source text. Write in the language of the chapter. Reply with JSON only.",
].join("\n");
const DIAGRAM = `"diagram": decide first whether these ideas have a structure that a list cannot show. Pick exactly one type:
 "cause": one thing causes or produces another, in a chain of at least 3 steps (causes may join or branch)
 "process": ordered steps that lead to a result
 "cycle": a feedback loop, where the last step feeds the first again
 "compare": two things contrasted on the same aspects
 "map": concepts joined by different named relationships (requires, produces, is part of, contrasts with)
 "none": the ideas are parallel points with no real relationship between them. Choose none rather than force a diagram.
Every edge must be a relationship the text states or clearly shows: never invent a cause. When the text contrasts two things (people and machines, old and new, two methods), compare usually teaches best.
For cause, process, cycle or map: {"type": "...", "title": "the question it answers, at most 10 words", "nodes": [{"id": "a", "label": "2 to 5 words"}], "edges": [{"from": "a", "to": "b", "label": "a verb, 1 to 3 words"}]} with 3 to 7 nodes named after things in this chapter. Never hang every node off one centre node: that is a list. At least one edge must join two nodes that are not the main idea.
For compare: {"type": "compare", "title": "...", "sides": ["A", "B"], "rows": [{"aspect": "1 to 3 words", "a": "at most 8 words", "b": "at most 8 words"}]} with 3 to 5 rows.
For none: {"type": "none", "why": "one short reason"}.`;
export function targetLessonCount(sourceWords: number): number {
  if (sourceWords >= 20 && sourceWords < 220) return 1;
  if (sourceWords >= 220 && sourceWords < 450) return 2;
  return 3;
}
export function chapterPrompt(title: string, author: string, chapter: string, text: string) {
  const srcWords = words(text);
  const nLessons = targetLessonCount(srcWords);
  const shortRule = nLessons < 3
    ? `This section is short (${srcWords} words). Keep the entire card strictly shorter than the source: give ${nLessons} sharp lesson${nLessons === 1 ? "" : "s"}, at most 1 verbatim quote, leave "remember" empty unless essential, and use {"type":"none","why":"short section"} for diagram.`
    : `Exactly 3 lessons, each a different sub-claim. "terms": every word in the core and lessons that a reader new to this book would misread (0 to 5 of them; [] when there are none). The book's title words count when the book redefines them. "quotes": 2 to 3 highest-signal verbatim phrases copied exactly from the chapter text (never paraphrase or invent).`;
  return `Book: ${title}${author ? ` by ${author}` : ""}
Chapter: ${chapter}

Write the card for this chapter as JSON:
{"core": "the chapter's one claim from first principles, a single sentence, at most 25 words",
 "lessons": [{"lesson": "a sub-claim that the core does not already state, at most 12 words", "why": "the evidence, mechanism or concrete example from the text behind that sub-claim, at most 30 words; do not repeat its words"}],
 "remember": "a memorable line ONLY if it adds something new (an image, a rule of thumb, a question) and reuses no example above; otherwise an empty string",
 "terms": [{"term": "a word or phrase used above in this book's own sense", "meaning": "the book's definition, plain words, at most 25 words"}],
 "quotes": [{"quote": "exact verbatim phrase (6 to 22 words) copied straight from the chapter text worth highlighting", "why": "one short line why a busy reader should keep this phrase"}],
 ${DIAGRAM}}
${shortRule}

--- CHAPTER TEXT ---
${text}`;
}

const words = (s: unknown) => String(s ?? "").split(/\s+/).filter(Boolean).length;
const STOP = new Set(("a an the and or but if then so of to in on at by for with from into onto over under as is are was were be been being it its this that these those there their they them he she his her you your we our us i me my not no nor do does did done can could will would should may might must have has had than too very just also only more most less much many such what which who whom whose when where why how all any each every some one ones own same other another about out up down off again further once here both few new old get gets got make makes made way ways thing things").split(" "));
function contentWords(s: string): Set<string> {
  const out = new Set<string>();
  for (let w of (s.toLowerCase().replace(/\u2019/g, "'").match(/\p{L}+/gu) ?? [])) {
    if (w.length < 3 || STOP.has(w)) continue;
    for (const suf of ["ing", "ed", "es", "s"]) if (w.endsWith(suf) && w.length - suf.length >= 4 && !w.endsWith("ss")) { w = w.slice(0, -suf.length); break; }
    out.add(w);
  }
  return out;
}
export function overlap(a: string, b: string): number {
  const A = contentWords(a), B = contentWords(b); if (!A.size || !B.size) return 0;
  let inter = 0; for (const x of A) if (B.has(x)) inter++;
  const j = inter / (A.size + B.size - inter), small = Math.min(A.size, B.size);
  const contain = small >= 3 ? inter / small : 0;
  return Math.max(j, contain < 0.8 ? 0 : contain * 0.75);
}
function elements(c: Card): [string, string][] {
  const out: [string, string][] = [["core", c.core]];
  (c.lessons || []).forEach((l, i) => { out.push([`lesson ${i + 1}`, l?.lesson ?? ""], [`lesson ${i + 1} body`, l?.why ?? ""]); });
  if (c.remember) out.push(["remember", c.remember]);
  return out.filter(([, v]) => String(v).trim());
}
export function repeats(c: Card, threshold = 0.35): [string, string, number][] {
  const els = elements(c), out: [string, string, number][] = [];
  for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) { const s = overlap(els[i][1], els[j][1]); if (s > threshold) out.push([els[i][0], els[j][0], Math.round(s * 100) / 100]); }
  return out;
}

// ---- diagrams ----
export function diagramProblems(d: unknown): string[] {
  if (!d || typeof d !== "object") return ["diagram missing: give a diagram object or type none"];
  const x = d as Record<string, unknown>, t = x.type;
  if (t === "none") return [];
  if (!["cause", "process", "cycle", "map", "compare"].includes(String(t))) return [`diagram type ${JSON.stringify(t)} is not one of cause, process, cycle, map, compare, none`];
  const out: string[] = [];
  if (t === "compare") {
    const sides = (x.sides as unknown[]) || [], rows = (x.rows as Record<string, unknown>[]) || [];
    if (sides.length !== 2 || !sides.every(s => String(s).trim())) out.push("compare needs exactly 2 sides");
    if (rows.length < 3 || rows.length > 5) out.push(`compare has ${rows.length} rows, need 3 to 5`);
    for (const r of rows) {
      if (!r || !["aspect", "a", "b"].every(k => String(r[k] ?? "").trim())) { out.push("every compare row needs aspect, a and b"); break; }
      if (words(r.a) > 9 || words(r.b) > 9 || words(r.aspect) > 4) out.push(`compare row "${r.aspect}" is too long (aspect <= 3 words, cells <= 8)`);
    }
    return out;
  }
  const nodes = ((x.nodes as Record<string, unknown>[]) || []).filter(n => n && String(n.id ?? "").trim());
  const ids = nodes.map(n => String(n.id)), edges = ((x.edges as Record<string, unknown>[]) || []).filter(e => e && typeof e === "object");
  if (nodes.length < 3 || nodes.length > 8) return [`diagram has ${nodes.length} nodes, need 3 to 7`];
  if (new Set(ids).size !== ids.length) out.push("duplicate node ids");
  for (const n of nodes) if (!String(n.label ?? "").trim() || words(n.label) > 6) out.push(`node ${n.id} label must be 2 to 5 words`);
  const labels = nodes.map(n => String(n.label ?? "").trim().toLowerCase());
  if (new Set(labels).size !== labels.length) out.push("two nodes have the same label");
  for (const e of edges) {
    const f = String(e.from), to = String(e.to);
    if (!ids.includes(f) || !ids.includes(to)) out.push(`edge ${f}->${to} points to a missing node`);
    if (!String(e.label ?? "").trim() || words(e.label) > 4) out.push(`edge ${f}->${to} needs a 1 to 3 word verb label`);
  }
  if (out.length) return out;
  const E = edges.map(e => [String(e.from), String(e.to)] as const);
  if (E.length < ids.length - 1) return ["some nodes are not connected"];
  const seen = new Set([ids[0]]), todo = [ids[0]];
  while (todo.length) { const n = todo.pop()!; for (const [a, b] of E) for (const [p, q] of [[a, b], [b, a]]) if (p === n && !seen.has(q)) { seen.add(q); todo.push(q); } }
  if (seen.size !== ids.length) out.push("some nodes are not connected");
  const star = (() => {
    if (ids.length < 3 || !E.length) return false;
    for (const hub of ids) if (E.every(([a, b]) => a === hub || b === hub)) { if (ids.length >= 4) return true; const outs = E.filter(([a]) => a === hub).length; return outs === 0 || outs === E.length; }
    return false;
  })();
  if (star) out.push("every node hangs off one centre node: that is a list, not a diagram. Show how the parts relate to each other, or choose type none");
  const adj = new Map(ids.map(i => [i, E.filter(([a]) => a === i).map(([, b]) => b)]));
  const longest = () => { let best = 0; const walk = (n: string, s: Set<string>) => { best = Math.max(best, s.size); for (const m of adj.get(n)!) if (!s.has(m)) walk(m, new Set([...s, m])); }; ids.forEach(n => walk(n, new Set([n]))); return best; };
  const cyclic = () => { const st = new Map<string, number>(); const dfs = (n: string): boolean => { st.set(n, 1); for (const m of adj.get(n)!) if (st.get(m) === 1 || (!st.has(m) && dfs(m))) return true; st.set(n, 2); return false; }; return ids.some(n => !st.has(n) && dfs(n)); };
  if (t === "cycle" && !cyclic()) out.push("a feedback loop needs edges that return to the start");
  if ((t === "cause" || t === "process") && longest() < 3) out.push(`a ${t} diagram needs a chain of at least 3 steps`);
  return out;
}

export function problems(c: Card, expectedLessons = 3): string[] {
  const out: string[] = [];
  if (!c.core) out.push("missing core");
  for (const k of ["core", "remember"] as const) if (words(c[k]) > LIMITS[k]) out.push(`${k} has ${words(c[k])} words, limit ${LIMITS[k]}`);
  const ls = c.lessons || [];
  if (ls.length !== expectedLessons) out.push(`${ls.length} lessons, need ${expectedLessons}`);
  ls.forEach((l, i) => {
    if (!l || !l.lesson) { out.push(`lesson ${i + 1} empty`); return; }
    for (const k of ["lesson", "why"] as const) if (words(l[k]) > LIMITS[k]) out.push(`lesson ${i + 1} ${k} has ${words(l[k])} words, limit ${LIMITS[k]}`);
  });
  for (const [a, b, s] of repeats(c)) out.push(`${a} and ${b} say the same thing (${Math.round(s * 100)}% shared words): make ${b} add new information`);
  out.push(...diagramProblems(c.diagram));
  return out;
}
export function settle(c: Card): Card {
  const card = { ...c };
  if (card.remember && (words(card.remember) > LIMITS.remember || repeats(card).some(([a, b]) => a === "remember" || b === "remember"))) card.remember = "";
  if (card.diagram && card.diagram.type !== "none" && diagramProblems(card.diagram).length) card.diagram = { type: "none", why: "left out: it did not pass its checks" };
  card.lessons = (card.lessons || []).slice(0, 3);
  return card;
}
const parse = (raw: string): Card => { const m = raw.match(/\{[\s\S]*\}/); try { return m ? JSON.parse(m[0]) : ({} as Card); } catch { return {} as Card; } };

// Keep only quotes that appear verbatim in the chapter text (whitespace/case normalized), so AI never invents highlights.
export function verifyQuotes(quotes: unknown, chapterText: string): QuotePick[] {
  if (!Array.isArray(quotes)) return [];
  const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const hay = norm(chapterText);
  const out: QuotePick[] = [];
  for (const q of quotes) {
    if (!q || typeof q !== "object") continue;
    const raw = typeof (q as QuotePick).quote === "string" ? (q as QuotePick).quote.trim() : "";
    const why = typeof (q as QuotePick).why === "string" ? (q as QuotePick).why.trim() : "";
    const nq = norm(raw);
    if (nq.length >= 16 && hay.includes(nq) && !out.some(x => norm(x.quote) === nq)) {
      out.push({ quote: raw, why: why.slice(0, 180) });
    }
    if (out.length >= 3) break;
  }
  return out;
}

// A chapter longer than CARD_CHARS used to be cut at that length, so the card never saw its end. Now it is read in
// parts: each part becomes ordered notes (one cheap call each), and the card is written from the chapter's opening plus
// the notes on the whole chapter. Short chapters still go in one call, exactly as before.
export const CARD_CHARS = 60_000, PART_CHARS = 40_000, OPENING_CHARS = 12_000;
export function splitChapter(text: string, size = PART_CHARS): string[] {
  const parts: string[] = []; let rest = text;
  while (rest.length > size) {
    let cut = rest.lastIndexOf("\n\n", size);
    if (cut < size * 0.5) cut = rest.lastIndexOf(". ", size) + 1;
    if (cut < size * 0.5) cut = size;
    parts.push(rest.slice(0, cut).trim()); rest = rest.slice(cut);
  }
  if (rest.trim()) parts.push(rest.trim());
  return parts;
}
export function notesPrompt(title: string, chapter: string, part: string, n: number, of: number) {
  return `Book: ${title}\nChapter: ${chapter} (part ${n} of ${of})\n\nWrite dense study notes on this part of the chapter, in the order it goes, for someone who will write a summary card of the whole chapter without reading it. At most 300 words.\n- Keep every claim, the reasoning behind it, the concrete examples, names and numbers.\n- Copy 2 or 3 striking sentences or phrases exactly as written, in quotation marks, so they can be quoted later.\n- Note any word the book uses in its own sense, with its meaning.\n- No commentary, no outside facts. Write in the language of the text.\n\n--- PART TEXT ---\n${part}`;
}
// what the card is doing now, so a long chapter's half minute shows its steps instead of one unchanging line: parts
// of the chapter read so far (part of of), then the card being written
export type CardStep = { part: number; of: number } | { write: true; retry: boolean };
type CardOpts = { signal?: AbortSignal; fetch?: typeof fetch; onStep?: (s: CardStep) => void };
export async function cardSource(route: Route, key: string, book: { title: string }, chapter: string, text: string, o: CardOpts = {}): Promise<string> {
  if (text.length <= CARD_CHARS) return text;
  const parts = splitChapter(text);
  // three parts at a time (one after another took 27 s for five parts, measured 2026-12-08); notes stay in order
  const notes: string[] = new Array(parts.length);
  let next = 0, done = 0;
  o.onStep?.({ part: 0, of: parts.length });
  const reader = async () => {
    for (let i = next++; i < parts.length; i = next++) {
      const r = await stream(route, key, [{ role: "user", content: notesPrompt(book.title, chapter, parts[i], i + 1, parts.length) }], { ...o, maxTokens: 700 });
      notes[i] = `Notes on part ${i + 1} of ${parts.length}:\n${r.text.trim()}`;
      o.onStep?.({ part: ++done, of: parts.length });
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, parts.length) }, reader));
  return `${text.slice(0, OPENING_CHARS).trim()}\n\n[The chapter is long (${words(text)} words). Above is its opening; below are notes on the whole chapter, in order. Base the card on all of it.]\n\n${notes.join("\n\n")}`;
}

export async function makeCard(route: Route, key: string, book: { title: string; author: string }, chapter: string, text: string, o: CardOpts = {}): Promise<Card> {
  const slice = await cardSource(route, key, book, chapter, text, o);
  const expected = targetLessonCount(words(text));
  let prompt = chapterPrompt(book.title, book.author, chapter, slice), card = {} as Card;
  for (let attempt = 0; attempt < 2; attempt++) {
    o.onStep?.({ write: true, retry: attempt > 0 });
    const r = await stream(route, key, [{ role: "system", content: STYLE }, { role: "user", content: prompt }], { ...o, maxTokens: 2500, json: true });
    card = parse(r.text);
    const probs = problems(card, expected);
    if (!probs.length) break;
    if (attempt === 0) prompt += `\n\nYour last reply had these problems, fix every one: ${probs.join("; ")}`;
  }
  if (!card.lessons?.length || !card.core) throw new Error("The model did not return a usable card. Try again.");
  const verified = verifyQuotes(card.quotes, text);
  return { ...settle(card), ...(verified.length ? { quotes: verified } : {}), model: route.model, v: CARD_VERSION };
}

// ---- showing a card: Markdown with a semantic diagram block ----
export function diagramMarkdown(d?: Diagram): string {
  if (!d || d.type === "none" || diagramProblems(d).length) return "";
  return `\`\`\`diagram\n${JSON.stringify(d)}\n\`\`\``;
}
export function cardMarkdown(c: Card): string {
  const parts = [`**${c.core}**`, c.lessons.map((l, i) => `${i + 1}. **${/[.!?:]$/.test(l.lesson.trim()) ? l.lesson.trim() : l.lesson.trim() + "."}**  \n   ${l.why}`).join("\n")];
  if (c.remember) parts.push(`> ${c.remember}`);
  if (c.terms?.length) parts.push(c.terms.map(t => `*${t.term}*: ${t.meaning}`).join("  \n"));
  const d = diagramMarkdown(c.diagram); if (d) parts.push(d);
  return parts.join("\n\n");
}

// ---- stored as ops, so a card made on one device is on all of them ----
import { addOp, bookOps, newer } from "../core/ops";
import type { Op } from "../core/types";
export function cardIn(ops: Op[], book: string, section: number): Card | null {
  let best: Op | null = null;
  for (const o of ops) if (o.k === "chapter-card" && o.v.book === book && o.v.section === section && o.v.card && typeof o.v.card === "object" && (!best || newer(o, best))) best = o;
  const c = best?.v.card as Card | undefined;
  return c && typeof c.core === "string" && Array.isArray(c.lessons) ? c : null;
}
export const savedCard = async (book: string, section: number) => cardIn(await bookOps(book), book, section);
export const saveCard = (book: string, section: number, card: Card) => addOp("chapter-card", { book, section, card: card as unknown as Record<string, unknown> });
