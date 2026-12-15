// The AI suggests which mental models a reader's passages show, from the passages themselves (never from a book's title
// or tags), in batches. Every suggestion stays "suggested" until the reader keeps or rejects it; a passage the reader
// has already tied, or whose suggestions they rejected, is not asked about again. Answers are checked: only passages
// and models that exist, at most two models a passage, a short reason.
import { activeRoute, stream, type Part, type Route } from "./providers";
import { allDisciplines, allModels, modelInfo, splitKey, tieKey, type Lang, type Passage, type Ties } from "../core/tree";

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

// ---- AI discovery of NEW mental models and disciplines from the reader's highlights & library ----
export interface ProposedModel {
  name: string;
  line: string;
  disciplineId?: string;
  newDiscipline?: string;
  why: string;
  passages: string[];
}

const normName = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function proposeModelsPrompt(
  ps: Passage[],
  books: { title: string; author: string }[],
  lang: Lang,
): { system: string; user: string } {
  const discs = allDisciplines(lang).map(d => `${d.id}: ${d.name}`).join(", ");
  const existing = allModels(lang).map(m => m.name).join(", ");
  const system = [
    "You help a reader expand their personal Lattice of Mental Models beyond the starter catalog.",
    "Read the reader's highlights (and library titles if highlights are few) and propose 3 to 6 genuinely distinct mental models, frameworks, or recurring principles that are NOT already in the existing catalog.",
    `Respond in ${lang === "es" ? "Spanish" : "English"}. No em dashes.`,
    "For each proposed model:",
    '- "name": short memorable name (2 to 5 words).',
    '- "line": one plain sentence defining the mechanism (under 110 characters).',
    '- "disciplineId": one existing discipline id from the list below if it fits cleanly; otherwise omit it and set "newDiscipline" to a crisp 1-2 word discipline name (e.g. Strategy, Design, Medicine, Investing, Law).',
    '- "why": one plain sentence saying why this model fits the reader\'s library or highlights.',
    '- "passages": array of matching passage ids from the input (may be empty if derived from the books list).',
    'Return ONLY JSON: {"models":[{"name":"...","line":"...","disciplineId":"...","newDiscipline":"...","why":"...","passages":["..."]}]}',
    `Existing disciplines: ${discs}`,
    `Existing models (do NOT repeat these): ${existing}`,
  ].join("\n");
  const payload = {
    passages: ps.slice(0, 40).map(p => ({ id: p.id, title: p.title, text: p.text.slice(0, 320), ...(p.note ? { note: p.note.slice(0, 160) } : {}) })),
    books: books.slice(0, 30).map(b => ({ title: b.title, author: b.author })),
  };
  return { system, user: JSON.stringify(payload) };
}

export function parseProposedModels(text: string, validPassages: Set<string>, lang: Lang): ProposedModel[] {
  const m = text.match(/\{[\s\S]*\}/); if (!m) return [];
  let j: { models?: { name?: unknown; line?: unknown; disciplineId?: unknown; newDiscipline?: unknown; why?: unknown; passages?: unknown }[] };
  try { j = JSON.parse(m[0]); } catch { return []; }
  const existingNames = new Set(allModels(lang).map(x => normName(x.name)));
  const validDiscs = new Set(allDisciplines(lang).map(d => d.id));
  const seen = new Set<string>();
  const out: ProposedModel[] = [];
  for (const x of j.models ?? []) {
    const name = String(x.name ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
    const line = String(x.line ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
    if (!name || !line) continue;
    const key = normName(name);
    if (!key || existingNames.has(key) || seen.has(key)) continue;
    seen.add(key);
    const rawDid = String(x.disciplineId ?? "").trim();
    const rawNew = String(x.newDiscipline ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
    const disciplineId = validDiscs.has(rawDid) ? rawDid : undefined;
    const newDiscipline = !disciplineId && rawNew ? rawNew : undefined;
    const why = String(x.why ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    const passages = Array.isArray(x.passages)
      ? [...new Set(x.passages.map(String).filter(id => validPassages.has(id)))].slice(0, 8)
      : [];
    out.push({ name, line, ...(disciplineId ? { disciplineId } : {}), ...(newDiscipline ? { newDiscipline } : {}), why, passages });
    if (out.length >= 6) break;
  }
  return out;
}

export async function proposeNewModels(
  route: Route,
  key: string,
  ps: Passage[],
  books: { title: string; author: string }[],
  lang: Lang,
  signal?: AbortSignal,
): Promise<ProposedModel[]> {
  const { system, user } = proposeModelsPrompt(ps, books, lang);
  const res = await stream(route, key, [{ role: "system", content: system }, { role: "user", content: user }], { maxTokens: 1600, json: true, signal });
  return parseProposedModels(res.text, new Set(ps.map(p => p.id)), lang);
}

// ---- Deep explanation & Q&A for any mental model, grounded in the reader's own library ----
export async function askAboutModel(
  route: Route,
  key: string,
  model: { name: string; line: string; discipline: string },
  tiedPassages: Passage[],
  libraryBooks: { title: string; author: string }[],
  history: { role: "user" | "assistant"; content: string }[],
  question: string,
  lang: Lang,
  onDelta?: (chunk: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const ctxLines: string[] = [
    `Mental model: ${model.name} (${model.discipline})`,
    model.line ? `Definition: ${model.line}` : "",
  ];
  if (tiedPassages.length) {
    ctxLines.push("Reader's tied passages from their library:");
    for (const p of tiedPassages.slice(0, 12)) {
      ctxLines.push(`- [${p.title}]: "${p.text.slice(0, 260)}"${p.note ? ` (Note: ${p.note.slice(0, 140)})` : ""}`);
    }
  } else if (libraryBooks.length) {
    ctxLines.push("Books/articles in the reader's library (connect to relevant ones if genuinely applicable):");
    ctxLines.push(libraryBooks.slice(0, 20).map(b => `${b.title}${b.author ? ` (${b.author})` : ""}`).join("; "));
  }
  const system = [
    "You are a sharp, concise thinking partner helping a reader deeply understand and apply a mental model.",
    `Answer in ${lang === "es" ? "Spanish" : "English"}. Use plain, clear prose with concrete examples and practical limits. No em dashes.`,
    "Ground your answer in the reader's tied passages and library books whenever relevant, and clearly distinguish examples from the reader's library vs. general examples.",
    ctxLines.filter(Boolean).join("\n"),
  ].join("\n\n");
  const msgs: { role: "system" | "user" | "assistant"; content: string }[] = [
    { role: "system", content: system },
    ...history.slice(-6),
    { role: "user", content: question },
  ];
  const res = await stream(route, key, msgs, { maxTokens: 900, onText: onDelta, signal });
  return res.text;
}

// ---- Vision extraction for infographic / book-note slides (X carousels & figures) ----
// Turns pixel-only slides into clean, searchable, highlightable prose so Search, Listen,
// and the Mental Models Lattice (Tree & Graph) can extract ideas from visual posts too.
function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function parseSlideNotes(text: string, expected: number): string[] {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return [];
  try {
    const j = JSON.parse(m[0]) as { slides?: unknown[] };
    if (!Array.isArray(j.slides)) return [];
    return j.slides.slice(0, expected).map(x => String(x ?? "").replace(/\s+/g, " ").trim().slice(0, 900));
  } catch {
    return [];
  }
}

export async function transcribeSlides(
  imgs: { mime: string; bytes: Uint8Array }[],
  context: string,
  lang: Lang = "en",
): Promise<string[]> {
  if (!imgs.length) return [];
  const r = activeRoute();
  if (!r || !r.route.vision) return [];
  const out: string[] = new Array(imgs.length).fill("");
  const BATCH_IMGS = 4;
  for (let i = 0; i < imgs.length; i += BATCH_IMGS) {
    const slice = imgs.slice(i, i + BATCH_IMGS);
    const parts: Part[] = [
      {
        type: "text",
        text: [
          `These are ${slice.length} sequential slides/figures from a saved post titled "${context}".`,
          "For each image in exact order, transcribe all readable text and concisely explain any diagram, chart, or mental model shown so a reader can search, highlight, and connect these ideas to books.",
          `Keep the original language of the slide (default ${lang === "es" ? "Spanish" : "English"} if purely visual). Plain prose, no markdown fences, no em dashes.`,
          `Return ONLY JSON: {"slides":[${slice.map((_, k) => `"slide ${k + 1} text"`).join(", ")}]}`,
        ].join("\n"),
      },
      ...slice.map(im => ({ type: "image" as const, mime: im.mime || "image/jpeg", data: bytesToBase64(im.bytes) })),
    ];
    try {
      const res = await stream(r.route, r.key, [{ role: "user", content: parts }], { maxTokens: 1600, json: true });
      const parsed = parseSlideNotes(res.text, slice.length);
      for (let k = 0; k < parsed.length; k++) out[i + k] = parsed[k];
    } catch {
      // Graceful fallback: images still save offline even if vision call fails or rate-limits
    }
  }
  return out;
}
