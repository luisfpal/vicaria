// The AI suggests which mental models a reader's passages show, from the passages themselves (never from a book's title
// or tags), in batches. Every suggestion stays "suggested" until the reader keeps or rejects it; a passage the reader
// has already tied, or whose suggestions they rejected, is not asked about again. Answers are checked: only passages
// and models that exist, at most two models a passage, a short reason.
import { activeRoute, stream, type Part, type Route } from "./providers";
import { allDisciplines, allModels, modelInfo, splitKey, tieKey, type Lang, type Passage, type Ties } from "../core/tree";
import { planSearch, type Plan } from "./library-ask";
import type { Ask, Evidence } from "./library-search";
import { analyzeSource, inferSubject } from "../core/subjects";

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

const SPOKEN_VOICE_RULES = [
  "THIS IS A LIVE SPOKEN CONVERSATION. Your reply is read aloud immediately to someone listening, not reading.",
  "Answer in 3 to 4 crisp, natural spoken sentences (about 75 words): lead with the core synthesis, weave in 1 or 2 specific books, authors, or mental models from their library naturally by name, and leave room for them to follow up.",
  "No markdown, no headings, no bullet lists, no diagrams, no brackets, and NO FOLLOWUPS line. Speak warmly like a sharp thinking partner.",
].join(" ");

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
  opts?: { skill?: { name: string; prompt: string } | null; spoken?: boolean },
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
  const fallbackLang = lang === "es" ? "Spanish" : "English";
  const system = [
    "You are a sharp, clear thinking partner helping a reader deeply understand and apply a mental model.",
    `Reply in the language of the reader's latest message (default to ${fallbackLang} if unclear). If the reader switches between English and Spanish, match them naturally. Never use em dashes.`,
    opts?.skill ? `Active lens / custom skill ("${opts.skill.name}"): ${opts.skill.prompt}` : "",
    opts?.spoken
      ? SPOKEN_VOICE_RULES
      : [
          "Write crisp, structured markdown (short ## headings, **bold** key terms, concise lists where helpful, and plain connected prose). Do not repeat the model's name as a giant # heading at the top; dive straight into the insight.",
          "Ground your answer in the reader's tied passages and library books whenever relevant, citing exact book/article titles in brackets like [Meditations], and clearly distinguish examples from the reader's library vs. general examples.",
          'Use LaTeX ($...$ or $$...$$) if math clarifies the idea, and optionally a ```diagram JSON block only when visual geometry teaches more than prose: {"type":"cycle"|"process"|"cause"|"map","title":"...","nodes":[{"id":"a","label":"2 to 5 words"}],"edges":[{"from":"a","to":"b","label":"1 to 3 words"}]}.',
          "At the very end, on its own line, add \"FOLLOWUPS:\" followed by 3 short, specific follow-up questions separated by \" | \" that deepen understanding or practical application.",
        ].join("\n\n"),
    ctxLines.filter(Boolean).join("\n"),
  ].filter(Boolean).join("\n\n");
  const msgs: { role: "system" | "user" | "assistant"; content: string }[] = [
    { role: "system", content: system },
    ...history.slice(-12),
    { role: "user", content: question },
  ];
  const res = await stream(route, key, msgs, { maxTokens: opts?.spoken ? 260 : 4096, onText: onDelta, signal });
  return res.text;
}

export interface LibraryBrainModel {
  id: string;
  name: string;
  discipline: string;
  line: string;
  books: string[];
}

export interface LibraryBrainLink {
  from: string;
  to: string;
  rel: string;
  note?: string;
}

export interface LibraryBrainThought {
  text: string;
  from?: string;
  by?: string;
  tags?: string[];
}

export interface LibraryBrainBook {
  id: string;
  title: string;
  author: string;
  kind?: string;
  tags?: string[];
  language?: string;
}

export interface LibraryBrainContext {
  books: LibraryBrainBook[];
  passages: Passage[];
  models: LibraryBrainModel[];
  links?: LibraryBrainLink[];
  thoughts?: LibraryBrainThought[];
  mentors?: string[];
  skill?: { name: string; prompt: string } | null;
  spoken?: boolean;
  shelf?: string; // the one shelf this chat reads; everything above and the search hold only what stands on it
  search: (ask: Ask) => Promise<Evidence[]>; // all of `books`, in the worker (ui/library-search.ts)
}
// what an answer may cite: "3.1" is the first passage of the third source
export interface LibrarySource { id: string; book: string; title: string; kind?: string; section: number; block: number }

function queryTerms(q: string): string[] {
  return [...new Set(
    q.toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\p{L}\p{N}\s]+/gu, " ")
      .split(/\s+/)
      .filter(w => w.length >= 3),
  )];
}

function normHay(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

// The library chat: a plan of what to look for, a search of every source on the device, and an answer that rests on
// numbered passages the reader can open. Mental models, links and saved thoughts come along only when they match.
export async function askLibrary(
  route: Route,
  key: string,
  ctx: LibraryBrainContext,
  history: { role: "user" | "assistant"; content: string }[],
  question: string,
  lang: Lang,
  onDelta?: (chunk: string) => void,
  signal?: AbortSignal,
  onSources?: (s: LibrarySource[]) => void,
): Promise<{ text: string; sources: LibrarySource[] }> {
  // spoken answers start at once: they search with the words alone
  const plan: Plan = ctx.spoken ? { kind: "find", queries: [question, ...history.filter(h => h.role === "user").slice(-1).map(h => h.content.slice(0, 200))], items: [] } : await planSearch(route, key, ctx.books, history, question, signal);
  const wide = plan.kind !== "find";
  const evidence = await ctx.search({ queries: plan.queries, items: plan.items, wide, own: ctx.passages.map(p => ({ book: p.book, text: p.text, note: p.note })), max: ctx.spoken ? 8 : wide ? 22 : 16, chars: ctx.spoken ? 7000 : wide ? 24_000 : 17_000 });
  const order = [...new Set(evidence.map(e => e.book))], byId = new Map(ctx.books.map(b => [b.id, b])), nth = new Map<string, number>();
  const cited = evidence.map(e => { const k = (nth.get(e.book) ?? 0) + 1; nth.set(e.book, k); return { e, id: `${order.indexOf(e.book) + 1}.${k}` }; });
  const sources: LibrarySource[] = cited.map(({ e, id }) => ({ id, book: e.book, title: byId.get(e.book)?.title ?? "", kind: byId.get(e.book)?.kind, section: e.section, block: e.block }));
  onSources?.(sources);
  const terms = queryTerms(`${question} ${plan.queries.join(" ")}`);

  // Mental models the question touches (all of them wait in a lens)
  const scoredModels = ctx.models
    .map(m => {
      const hay = normHay(`${m.name} ${m.discipline} ${m.line} ${m.books.join(" ")}`);
      let score = 0;
      for (const term of terms) if (hay.includes(term)) score += 4;
      return { m, score };
    })
    .filter(x => x.score > 0 || ctx.skill)
    .sort((a, b) => b.score - a.score || b.m.books.length - a.m.books.length)
    .slice(0, 12)
    .map(x => x.m);

  // 4. Verified / active lattice links
  const pickedLinks = (ctx.links ?? [])
    .map(l => {
      const hay = normHay(`${l.from} ${l.to} ${l.rel} ${l.note || ""}`);
      let score = 1;
      for (const term of terms) if (hay.includes(term)) score += 3;
      return { l, score };
    })
    .filter(x => x.score > 1 || wide)
    .sort((a, b) => b.score - a.score)
    .slice(0, 14)
    .map(x => x.l);

  // 5. Saved Thoughts & Personal Clips from Wiser / Places
  const pickedThoughts = (ctx.thoughts ?? [])
    .map(th => {
      const hay = normHay(`${th.text} ${th.from || ""} ${th.by || ""} ${(th.tags || []).join(" ")}`);
      let score = 0.5;
      for (const term of terms) if (hay.includes(term)) score += 3.5;
      return { th, score };
    })
    .filter(x => x.score > 0.5 || wide)
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map(x => x.th);

  // Rank library catalog by query relevance so large libraries (100+ items) never lose relevant works
  const rankedCatalog = [...ctx.books]
    .map((b, idx) => {
      const hay = normHay(`${b.title} ${b.author} ${(b.tags || []).join(" ")}`);
      let score = Math.max(0, 1 - idx * 0.005);
      for (const term of terms) if (hay.includes(term)) score += 5;
      return { b, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 120)
    .map(x => x.b);

  const ctxLines: string[] = [];
  if (rankedCatalog.length) {
    ctxLines.push(`${ctx.shelf ? `Everything on the reader's shelf "${ctx.shelf}"` : "Everything the reader has saved"} (${ctx.books.length} sources: books, essays, posts, PDFs, videos, podcasts). A title here is not evidence of what it says:`);
    ctxLines.push(rankedCatalog.map(b => {
      const a = analyzeSource({ title: b.title, author: b.author, kind: b.kind });
      if (a.focus === "subject-first" && a.subjects.length) {
        const who = a.subjects.join(" & ");
        return a.creatorPerson ? `${b.title} (about ${who}; written/curated by ${a.creatorPerson})` : `${b.title} (about ${who})`;
      }
      if (a.focus === "ideas-only") {
        return `${b.title} (ideas-focused ${b.kind || "item"})`;
      }
      const subj = inferSubject(b.title, b.author);
      if (subj && b.author) return `${b.title} (by ${b.author}, about ${subj})`;
      return `${b.title}${b.author ? ` (${b.author})` : ""}`;
    }).join("; "));
  }
  if (ctx.mentors && ctx.mentors.length) {
    ctxLines.push(`People the reader wants to learn from (mentors from Thoughts & lessons): ${ctx.mentors.slice(0, 150).join(", ")}`);
  }
  if (scoredModels.length) {
    ctxLines.push("Interconnected mental models in the reader's lattice:");
    for (const m of scoredModels) {
      const linked = m.books.length ? ` (tied to: ${m.books.slice(0, 4).join(", ")})` : "";
      ctxLines.push(`- ${m.name} (${m.discipline}): ${m.line}${linked}`);
    }
  }
  if (pickedLinks.length) {
    ctxLines.push("Connections in the reader's knowledge graph:");
    for (const l of pickedLinks) {
      ctxLines.push(`- ${l.from} [${l.rel}] ${l.to}${l.note ? `: ${l.note.slice(0, 140)}` : ""}`);
    }
  }
  if (cited.length) {
    ctxLines.push(`Passages found ${ctx.shelf ? "on this shelf" : "in the library"} for this question. These, and only these, show what the sources say:`);
    for (const { e, id } of cited) {
      const b = byId.get(e.book);
      ctxLines.push(`[${id}] ${b?.title ?? ""}${b?.author ? `, ${b.author}` : ""} (${b?.kind ?? "book"})${e.chapter && e.chapter !== b?.title ? `, ${e.chapter}` : ""}: "${e.text}"${e.own.length ? ` The reader's note here: ${e.own.join(" / ")}` : ""}`);
    }
  } else ctxLines.push(`The search found no passage for this question ${ctx.shelf ? "on this shelf" : "in the library"}.`);
  if (pickedThoughts.length) {
    ctxLines.push("Reader's saved Clips, phrases, and reflections:");
    for (const th of pickedThoughts) {
      const attr = [th.by, th.from].filter(Boolean).join(", ");
      ctxLines.push(`- "${th.text.slice(0, 360)}"${attr ? ` (${attr})` : ""}`);
    }
  }

  const fallbackLang = lang === "es" ? "Spanish" : "English";
  const system = [
    ctx.shelf ? `The reader chose to talk with one shelf of their library, "${ctx.shelf}". Below is only what stands on it. When it does not hold the answer, say that this shelf does not cover it; the rest of their library was not searched, so never say what it holds.` : "",
    `You answer a reader from ${ctx.shelf ? "what they put on this shelf" : "everything they have saved"}: books, essays, posts, PDFs, videos and podcasts, with their own highlights and notes. A two-line post and a six-hundred-page book are both sources; weigh what each says and how it supports it, not its format or its length. Put them into dialogue, and begin with the answer.`,
    `Say about a source only what its passages below show. When they do not answer the question, say so in one sentence and say what ${ctx.shelf ? "the shelf" : "the library"} does hold on it. Your own knowledge may add context, marked as such ("beyond your ${ctx.shelf ? "shelf" : "library"}"), never as something a source says.`,
    plan.kind === "compare" ? 'The reader wants sources set against each other. Open with one sentence: do they disagree, and on what. Then at most three points, strongest first, each under 90 words: a ## heading that is the question they share, a line for each side with its citation, and a last line that begins with the kind of difference in bold: **Real contradiction** (both cannot be right), **Different cases** (each is right in its own; name the cases) or **Different emphasis** (these labels, like the headings, in the language of your reply), and says how to choose or how to hold both. Two sources disagree only when they answer the same question differently: leave out any point where they turn out to agree or to speak of different things. One true disagreement is a better answer than three thin ones; when there is none, say so and show the closest thing to it. Every point cites at least two different sources.' : "",
    "Distinguish the thinker/subject from the biographer, compiler, or YouTube channel uploader: for example, a biography of Steve Jobs by Walter Isaacson is about Steve Jobs, an Almanack of Naval Ravikant is about Naval Ravikant, and a video about Schopenhauer is about Arthur Schopenhauer. Credit and voice the actual thinker, not the compiler or channel.",
    `Reply in the language of the reader's latest message (default to ${fallbackLang} if unclear). If the reader speaks or writes in Spanish, reply in natural neutral Spanish; if in English, reply in crisp English. Never use em dashes.`,
    ctx.skill ? `Active lens / custom skill ("${ctx.skill.name}"): ${ctx.skill.prompt}` : "",
    ctx.spoken
      ? SPOKEN_VOICE_RULES
      : [
          'Write crisp, structured markdown (short ## headings, **bold** key terms, concise lists where helpful, and plain connected prose). Use LaTeX ($...$ or $$...$$) when math clarifies, or a ```diagram JSON block when a visual map beats prose: {"type":"cycle"|"process"|"cause"|"map","title":"...","nodes":[{"id":"a","label":"2 to 5 words"}],"edges":[{"from":"a","to":"b","label":"1 to 3 words"}]}.',
          "Be brief: under 350 words unless the reader asks for more. Quote only words that stand in the passage, exactly as they stand. After every claim taken from a source, cite its passage with the number in brackets, like [3.1] or [3.1, 5.2]. Use only the numbers given above the passages. Name the source in your sentence too. A view of a mentor with no passage here is labelled as such, without a number.",
          "At the very end, on its own line, add \"FOLLOWUPS:\" followed by 3 short, specific follow-up questions separated by \" | \".",
        ].join("\n\n"),
    ctxLines.filter(Boolean).join("\n\n"),
  ].filter(Boolean).join("\n\n");

  const msgs: { role: "system" | "user" | "assistant"; content: string }[] = [
    { role: "system", content: system },
    ...history.slice(-12),
    { role: "user", content: question },
  ];
  const res = await stream(route, key, msgs, { maxTokens: ctx.spoken ? 260 : 4096, onText: onDelta, signal });
  return { text: res.text, sources };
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
    return j.slides.slice(0, expected).map(x => String(x ?? "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, 8000));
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
  const BATCH_IMGS = 2;
  for (let i = 0; i < imgs.length; i += BATCH_IMGS) {
    const slice = imgs.slice(i, i + BATCH_IMGS);
    const parts: Part[] = [
      {
        type: "text",
        text: [
          `These are ${slice.length} sequential slides/figures from a saved post titled "${context}".`,
          "For each image in exact order, transcribe all readable text in reading order (column by column, a blank line between paragraphs), then at most one short sentence for a diagram or chart that carries meaning the text does not, so a reader can listen, search, highlight, and connect these ideas to books.",
          "Skip page numbers, slide numbers, watermarks, handles (@name) and logos. Never start a line with \"Diagram:\" or describe colours and layout; never describe book covers or decoration. Keep the slide's own capitalisation only for real headings; write body text in normal sentence case.",
          `Keep the original language of the slide (default ${lang === "es" ? "Spanish" : "English"} if purely visual). Plain prose, no markdown fences, no em dashes.`,
          `Return ONLY JSON: {"slides":[${slice.map((_, k) => `"slide ${k + 1} text"`).join(", ")}]}`,
        ].join("\n"),
      },
      ...slice.map(im => ({ type: "image" as const, mime: im.mime || "image/jpeg", data: bytesToBase64(im.bytes) })),
    ];
    try {
      const res = await stream(r.route, r.key, [{ role: "user", content: parts }], { maxTokens: 4000, json: true });
      const parsed = parseSlideNotes(res.text, slice.length);
      for (let k = 0; k < parsed.length; k++) out[i + k] = parsed[k];
    } catch {
      // Graceful fallback: images still save offline even if vision call fails or rate-limits
    }
  }
  return out;
}

// The text inside a post's pictures: the reader's vision AI when one is set up, and on-device recognition for every
// picture the AI did not read (no AI, offline AI, a refusal, a cut answer), so the words are always there to listen
// to, search and mark.
export async function readSlides(
  imgs: { mime: string; bytes: Uint8Array }[],
  context: string,
  lang: Lang = "en",
  onProgress?: (done: number, total: number) => void,
): Promise<string[]> {
  const out = await transcribeSlides(imgs, context, lang).catch(() => [] as string[]);
  const missing = imgs.map((_, i) => i).filter(i => !(out[i] || "").trim());
  if (!missing.length) return out;
  const { readPictures } = await import("./ocr");
  const read = await readPictures(missing.map(i => imgs[i]), lang === "es" ? "es" : "en", onProgress);
  const all = imgs.map((_, i) => out[i] || "");
  missing.forEach((i, k) => { all[i] = read[k] || ""; });
  return all;
}

export interface ClipAnalysis {
  text: string;
  by?: string;
  tags: string[];
}

export function parseClipAnalyses(raw: string, expected: number): ClipAnalysis[] {
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return [];
  try {
    const j = JSON.parse(m[0]) as { items?: unknown[]; slides?: unknown[] };
    const arr = Array.isArray(j.items) ? j.items : Array.isArray(j.slides) ? j.slides : [];
    return arr.slice(0, expected).map(entry => {
      if (typeof entry === "string") {
        return { text: entry.replace(/\s+/g, " ").trim().slice(0, 1200), tags: [] };
      }
      if (!entry || typeof entry !== "object") return { text: "", tags: [] };
      const o = entry as Record<string, unknown>;
      const text = String(o.text ?? "").replace(/\s+/g, " ").trim().slice(0, 1200);
      const by = typeof o.by === "string" ? o.by.replace(/\s+/g, " ").trim().slice(0, 120) : "";
      const tags = Array.isArray(o.tags)
        ? o.tags.filter((x): x is string => typeof x === "string").map(x => x.trim().toLowerCase().replace(/^#+/, "").slice(0, 32)).filter(Boolean).slice(0, 4)
        : [];
      return { text, ...(by ? { by } : {}), tags };
    });
  } catch {
    return [];
  }
}

// Vision AI extraction + auto-tagging + author detection for saved gallery images in one pass.
export async function analyzeClipImages(
  imgs: { mime: string; bytes: Uint8Array }[],
  existingTags: string[],
  lang: Lang = "en",
  signal?: AbortSignal,
): Promise<ClipAnalysis[]> {
  if (!imgs.length) return [];
  const r = activeRoute();
  if (!r || !r.route.vision) return [];
  const out: ClipAnalysis[] = imgs.map(() => ({ text: "", tags: [] }));
  const vocabHint = existingTags.slice(0, 30).join(", ");
  const BATCH_IMGS = 2;
  for (let i = 0; i < imgs.length; i += BATCH_IMGS) {
    if (signal?.aborted) break;
    const slice = imgs.slice(i, i + BATCH_IMGS);
    const parts: Part[] = [
      {
        type: "text",
        text: [
          `Analyze these ${slice.length} saved gallery images (quotes, book pages, screenshots, diagrams, or posts) in exact order.`,
          "For each image return:",
          '- "text": clean transcription of readable text or concise explanation of the visual idea/diagram (original language, default ' + (lang === "es" ? "Spanish" : "English") + "). Plain prose, no markdown, no em dashes.",
          '- "by": author or speaker name ONLY if clearly shown or famous for the exact quote (else omit or empty string).',
          '- "tags": 1 to 3 short lowercase topic tags (1-2 words each, e.g. "strategy", "stoicism", "compounding", "design") so similar ideas group together.',
          vocabHint ? `Prefer reusing these existing tags whenever they fit: ${vocabHint}` : "",
          'Return ONLY JSON: {"items":[{"text":"...","by":"","tags":["tag1","tag2"]}]}',
        ].filter(Boolean).join("\n"),
      },
      ...slice.map(im => ({ type: "image" as const, mime: im.mime || "image/jpeg", data: bytesToBase64(im.bytes) })),
    ];
    try {
      const res = await stream(r.route, r.key, [{ role: "user", content: parts }], { maxTokens: 2000, json: true, signal });
      const parsed = parseClipAnalyses(res.text, slice.length);
      for (let k = 0; k < parsed.length; k++) out[i + k] = parsed[k];
    } catch {
      // Graceful fallback per batch
    }
  }
  return out;
}

// Text-only AI auto-tagging for untagged phrases & captioned clips (works with DeepSeek & every text model).
export async function autoTagTextClips(
  clips: { id: string; text: string; by?: string }[],
  existingTags: string[],
  lang: Lang = "en",
  signal?: AbortSignal,
): Promise<Map<string, { tags: string[]; by?: string }>> {
  const result = new Map<string, { tags: string[]; by?: string }>();
  if (!clips.length) return result;
  const r = activeRoute();
  if (!r) return result;
  const vocabHint = existingTags.slice(0, 40).join(", ");
  const BATCH = 12;
  for (let i = 0; i < clips.length; i += BATCH) {
    if (signal?.aborted) break;
    const slice = clips.slice(i, i + BATCH);
    const sys = [
      "You organize a reader's personal gallery of quotes, thoughts, and captions so similar ideas group together cleanly.",
      "For each item, assign 1 to 3 concise lowercase topic tags (1-2 words each) in " + (lang === "es" ? "Spanish" : "English") + ".",
      vocabHint ? `Reuse these existing tags whenever they fit closely so clusters stay cohesive: ${vocabHint}` : "",
      "If an item has no author ('by') and the text is a famous quote with an unmistakable author, you may include 'by'; otherwise omit 'by'.",
      'Return ONLY JSON: {"items":[{"id":"...","tags":["tag1","tag2"],"by":""}]}',
    ].filter(Boolean).join("\n");
    const user = JSON.stringify(slice.map(c => ({ id: c.id, text: c.text.slice(0, 420), ...(c.by ? { by: c.by } : {}) })));
    try {
      const res = await stream(r.route, r.key, [{ role: "system", content: sys }, { role: "user", content: user }], { maxTokens: 1200, json: true, signal });
      const m = res.text.match(/\{[\s\S]*\}/);
      if (!m) continue;
      const j = JSON.parse(m[0]) as { items?: unknown[] };
      if (!Array.isArray(j.items)) continue;
      for (const raw of j.items) {
        if (!raw || typeof raw !== "object") continue;
        const o = raw as Record<string, unknown>;
        const id = typeof o.id === "string" ? o.id : "";
        if (!id) continue;
        const tags = Array.isArray(o.tags)
          ? o.tags.filter((x): x is string => typeof x === "string").map(x => x.trim().toLowerCase().replace(/^#+/, "").slice(0, 32)).filter(Boolean).slice(0, 4)
          : [];
        const by = typeof o.by === "string" ? o.by.replace(/\s+/g, " ").trim().slice(0, 120) : "";
        if (tags.length || by) result.set(id, { tags, ...(by ? { by } : {}) });
      }
    } catch {
      // Skip failed batch cleanly
    }
  }
  return result;
}
