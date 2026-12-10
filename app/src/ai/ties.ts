// The AI suggests which mental models a reader's passages show, from the passages themselves (never from a book's title
// or tags), in batches. Every suggestion stays "suggested" until the reader keeps or rejects it; a passage the reader
// has already tied, or whose suggestions they rejected, is not asked about again. Answers are checked: only passages
// and models that exist, at most two models a passage, a short reason.
import { stream, type Route } from "./providers";
import { allModels, modelInfo, splitKey, tieKey, type Lang, type Passage, type Ties } from "../core/tree";

export const BATCH = 30, MAX_PASSAGES = 90;
export function tiesPrompt(ps: Passage[], lang: Lang): { system: string; user: string } {
  // each model with its one line: given names alone, the AI matched how a name sounds ("the golden mean" for a
  // passage on taking the short way; measured 2026-12-08, 2 of 5 suggestions held up). Includes reader-created models too.
  const catalog = allModels("en").map(x => `${x.id}: ${x.name} (${x.d}): ${x.line || x.name}`).join("\n");
  const system = [
    "You tie a reader's passages to the mental models they show. Each passage is something the reader highlighted or noted in a book.",
    "Tie a passage only when the passage itself shows the model at work, as the model's line defines it: its mechanism, an example of it, or an argument for or against it. A shared word is not enough, and neither is a tie you can only reach through \"implies\", \"suggests\" or a metaphor. Most passages show none; give those no tie.",
    "At most two models a passage. Use only the model ids below and only the passage ids given.",
    `For each tie give "why": one plain sentence of at most 20 words, in ${lang === "es" ? "Spanish" : "English"}, naming the words of the passage that show the model. No em dashes.`,
    'Reply with JSON only: {"ties":[{"passage":"id","model":"id","why":"..."}]}',
    "Models:", catalog,
  ].join("\n");
  const user = JSON.stringify(ps.map(p => ({ id: p.id, text: p.text.slice(0, 400), ...(p.note ? { note: p.note.slice(0, 200) } : {}) })));
  return { system, user };
}
export function parseTies(text: string, ids: Set<string>): { passage: string; model: string; why: string }[] {
  const m = text.match(/\{[\s\S]*\}/); if (!m) return [];
  let j: { ties?: { passage?: unknown; model?: unknown; why?: unknown }[] };
  try { j = JSON.parse(m[0]); } catch { return []; }
  const per = new Map<string, number>(), out: { passage: string; model: string; why: string }[] = [];
  for (const x of j.ties ?? []) {
    const passage = String(x.passage ?? ""), model = String(x.model ?? "");
    if (!ids.has(passage) || !modelInfo(model, "en") || out.some(o => o.passage === passage && o.model === model)) continue;
    if ((per.get(passage) ?? 0) >= 2) continue;
    per.set(passage, (per.get(passage) ?? 0) + 1);
    out.push({ passage, model, why: String(x.why ?? "").replace(/\s+/g, " ").trim().slice(0, 160) });
  }
  return out;
}
// the passages still worth asking about: never tied, never answered, newest first
export function untied(ps: Passage[], ties: Ties): Passage[] {
  const seen = new Set(Object.keys(ties).map(k => splitKey(k).mark));
  return ps.filter(p => !seen.has(p.id) && p.text.split(/\s+/).length >= 6).slice(0, MAX_PASSAGES);
}
export async function suggestTies(route: Route, key: string, ps: Passage[], lang: Lang, onStep: (done: number, of: number) => void, signal?: AbortSignal): Promise<Ties> {
  const out: Ties = {};
  for (let i = 0; i < ps.length; i += BATCH) {
    const batch = ps.slice(i, i + BATCH), { system, user } = tiesPrompt(batch, lang);
    onStep(i, ps.length);
    const res = await stream(route, key, [{ role: "system", content: system }, { role: "user", content: user }], { maxTokens: 1800, json: true, signal });
    for (const t of parseTies(res.text, new Set(batch.map(p => p.id)))) out[tieKey(t.passage, t.model)] = { s: "suggested", by: "ai", why: t.why };
  }
  onStep(ps.length, ps.length);
  return out;
}

// ---- where the reader's passages under one model disagree ----
// Passages tied to the same model often come from authors who would argue: one says the habit is the self, another
// that the self chooses its habits. The AI is asked which pairs pull against each other, from the passages alone,
// and to say in one sentence what each side holds; none is a fine answer. Pairs must join two different items.
export interface Tension { a: string; b: string; why: string }
export const MAX_TENSION_PASSAGES = 24;
export function tensionsPrompt(model: { name: string; line: string }, ps: Passage[], lang: Lang): { system: string; user: string } {
  const system = [
    `A reader tied these passages to the mental model "${model.name}" (${model.line}). They come from different books and articles.`,
    "Find pairs of passages that disagree about it, pull in different directions, or limit each other: one claims what the other denies, or each holds a condition the other ignores. Agreement in different words is not a pair, and neither is a difference of topic.",
    "Sharpest first: a pair whose claims cannot both be fully true beats a pair that differs in tone or emphasis. At most three pairs; each pair joins passages from two different sources. If none truly disagree, return no pairs.",
    `For each pair give "why": one plain sentence of at most 30 words, in ${lang === "es" ? "Spanish" : "English"}, saying what each side holds and naming each by its source (the title), never by its id. No em dashes.`,
    'Reply with JSON only: {"pairs":[{"a":"passage id","b":"passage id","why":"..."}]}',
  ].join("\n");
  const user = JSON.stringify(ps.slice(0, MAX_TENSION_PASSAGES).map(p => ({ id: p.id, source: p.title, text: p.text.slice(0, 500), ...(p.note ? { note: p.note.slice(0, 200) } : {}) })));
  return { system, user };
}
export function parseTensions(text: string, ps: Passage[]): Tension[] {
  const m = text.match(/\{[\s\S]*\}/); if (!m) return [];
  let j: { pairs?: { a?: unknown; b?: unknown; why?: unknown }[] };
  try { j = JSON.parse(m[0]); } catch { return []; }
  const byId = new Map(ps.map(p => [p.id, p])), out: Tension[] = [];
  for (const x of j.pairs ?? []) {
    const a = byId.get(String(x.a ?? "")), b = byId.get(String(x.b ?? ""));
    if (!a || !b || a.book === b.book || out.some(o => [o.a, o.b].sort().join() === [a.id, b.id].sort().join())) continue;
    const why = String(x.why ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
    if (why) out.push({ a: a.id, b: b.id, why });
    if (out.length === 3) break;
  }
  return out;
}
export async function findTensions(route: Route, key: string, model: { name: string; line: string }, ps: Passage[], lang: Lang, signal?: AbortSignal): Promise<Tension[]> {
  const { system, user } = tensionsPrompt(model, ps, lang);
  const res = await stream(route, key, [{ role: "system", content: system }, { role: "user", content: user }], { maxTokens: 700, json: true, signal });
  return parseTensions(res.text, ps);
}
