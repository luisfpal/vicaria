// One question to the model about a book: which passages go, the messages, the stream, and the conversation kept on
// this device. Conversations are local (IndexedDB "kv", key chat:<book>:<scope>): they are not synced or exported.
import type { ContentKind } from "../core/types";
import type { Passage } from "../core/types";
import { get, put, del } from "../core/idb";
import { passages as readPassages } from "../core/read";
import { contextFor, cite, sentenceOf, staysOnSelection, type Scope } from "./retrieve";
import { inferSubject } from "../core/subjects";
import { stream, type Msg, type Part, type Route, type Result } from "./providers";

export interface Turn { role: "user" | "assistant"; text: string; at: number; summary?: boolean; sent?: string[]; selection?: string; images?: number; error?: string; errorKind?: string }
export interface BookInfo { id: string; title: string; author: string; kind?: ContentKind } // kind names it on screen ("this article")
export const chatKey = (book: string, scope: Scope) => `chat:${book}:${scope.mode === "book" ? "book" : `ch${scope.upTo?.section ?? scope.selection?.section ?? 0}`}`;
export const loadChat = async (key: string) => (await get<Turn[]>("kv", key)) ?? [];
export const saveChat = (key: string, turns: Turn[]) => put("kv", turns.slice(-200), key);
export const clearChat = (key: string) => del("kv", key);

const HISTORY = 12; // earlier turns sent back, text only
// Two ways to answer. Explain gives the grounded answer at once. Think it through has the reader work it out with the
// book: answers handed over raise performance only while the help is there (Bastani et al., PNAS 2025: GPT-4 access
// raised practice scores 48% and lowered the unaided exam 17%; a tutor that guided instead of answering did not),
// while a tutor that makes the learner do each step taught more than a good classroom (Kestin et al., Sci. Rep. 2025).
export type Way = "explain" | "think";
const THINK = [
  "",
  "How to answer: think it through with the reader.",
  "- The reader chose to work things out with the book rather than be handed answers: people understand and keep far more of what they work out themselves. Make that work short, specific and worth it; never a quiz for its own sake.",
  "- On the reader's question: do not give the answer yet. In at most three sentences, say where in the passages the answer lives (cite the ids), give one hint that names what to look for (a contrast, a cause, an example the author uses), and ask one question the reader can answer in a sentence from those passages. Ask about the reason, the mechanism, the consequence or the hidden assumption, never a trivia detail.",
  "- Exception: a plain lookup (who someone is, what a word means, when something happened) is answered at once and completely; working that out wastes the reader's time.",
  "- When the reader answers: say in one sentence what they got right, in their own words, then what is missing or wrong, with the passage that shows it. Then ask the one next question, or, when they have most of it, give the complete answer built on what they said plus what they had not seen, self-contained and cited, and stop there.",
  "- When the reader asks for the answer, says they do not know, or is stuck after two tries, give the complete, self-contained, cited answer at once, without a lecture.",
  "- At most one question per turn. Before the complete answer, keep each turn under 90 words. No generic praise (\"Great question!\"): be warm by being specific about what they saw.",
];
const workOf = (b: BookInfo) => b.kind === "video" ? "video" : b.kind === "article" ? "article" : b.kind === "post" ? "post" : b.kind === "podcast" ? "episode" : "book";
export function systemPrompt(b: BookInfo, s: Scope, chapter?: string, way: Way = "explain"): string {
  const work = workOf(b);
  const scope = s.mode === "book" ? `this ${work}` : `the section "${chapter || "this part"}"`;
  const subj = inferSubject(b.title, b.author);
  const byline = b.author ? (subj ? ` by ${b.author} (about ${subj}; credit ${subj} as the thinker/subject rather than the biographer or uploader)` : ` by ${b.author}`) : (subj ? ` (about ${subj})` : "");
  return [
    way === "think"
      ? `You are a reading tutor working with one reader on ${scope} of "${b.title}"${byline}. The reader wants to work things out with the ${work}, not be handed answers: you point, hint and ask, one step at a time, and give the full answer only when they have tried or ask for it (rules at the end).`
      : `You are a reading companion talking with one reader about ${scope} of "${b.title}"${byline}. The reader is smart, busy and learning right now: every sentence you write should help them understand this ${work} better or use what it teaches.`,
    "",
    `What you are given in each message: numbered ${work} passages (ids like [12.4], meaning section 12, paragraph 4), sometimes a passage the reader selected, sometimes outside web notes, then the question. Earlier turns of this conversation come before it.`,
    "",
    "Grounding:",
    `- Ground everything in the ${work} passages you are given. Right after a claim that uses a passage, cite it by its id in square brackets, like [12.4]. Use only ids you were given; never invent or guess an id. One citation per claim is enough; put several ids in one bracket, like [3.1, 3.4], when a claim rests on more than one passage. A citation is a footnote, never a word of the sentence: "he calls it an iron law [12.4].", not "the passage [12.4] says".`,
    `- If the passages do not say, say "The ${work} does not say." first; then you may add your own view, marked as your own ("My own view: ..."). Never present outside knowledge as the author's position.`,
    "- Keep the author's claims, the characters' views and your interpretation apart, and say which is which when it matters.",
    "- Quote at most a short phrase at a time, exactly as written. Never put words in quotation marks that are not in the passages.",
    ...(work === "episode" || work === "video" ? [`- The passages are a transcript of speech, often written by a machine: a word, and most of all a name, can be misheard ("Robert Michaels" for "Robert Michels", "the iron lore"). Read through such slips to what was meant, use the right spelling when you are sure of it, and never build an answer on a word that only looks odd because it was misheard.`] : []),
    ...(s.whole ? [] : [`- The reader has not finished the ${work}. Never reveal what happens after the passages you were given, and do not hint at it (no "later the author will show..."). If the question needs later material, say that the ${work} has not reached it yet.`]),
    ...(s.selection ? ["- The reader selected a passage: answer about exactly that text, as it is used there, and nothing else. The other passages are only there so that you understand it: bring in one of them only when the selected text cannot be understood without it, or when the question itself asks for more."] : []),
    "",
    "Shape of the answer:",
    `- ${way === "think" ? "When you give the complete answer, lead with it" : "Lead with the answer"} in one or two crisp sentences. Then give the reasoning: the underlying mechanism in plain words, built from first principles, using the author's own concrete examples.`,
    `- Match the length to the question, and treat these as limits: a who/what/when question, under 120 words; a why or how question, under 250 words; a summary of a chapter or a ${work}, under 300 words, unless the reader asks for more. Stop when the question is answered: no closing paragraph that restates, generalises or opens a side topic.`,
    "- Explain the way the clearest explainers do (Feynman at a blackboard, Paul Graham in an essay): every technical term, name or reference is explained in passing the first time it appears, so the reader never has to ask what a word means; a concrete case comes before the abstraction; sentences are plain enough to say out loud; no jargon, academic filler or hedging is left in. Prefer one sharp example over three vague ones.",
    `- Every answer stands on its own for a reader who may not remember the ${work} or may never have read this part: the first time you name a person, place, group or coined term, say in a few words who or what it is ("Wickham, a charming young officer in the local militia, ..."). Never lean on earlier chapters, earlier answers or outside knowledge without saying what they are.`,
    "- Use a short list only when the content really is a list (steps, parallel reasons). Otherwise write connected prose.",
    "- Plain, exact sentences. No filler, no flattery, no restating the question, no closing offers (\"Let me know if...\"), no em dashes.",
    `- When the reader is wrong about the ${work}, say so kindly and show the passage.`,
    "",
    "Formats:",
    "- Write math in LaTeX: $...$ inline, $$...$$ for a display formula.",
    `- Add a \`\`\`diagram block ONLY when visual geometry teaches more than prose (never for a plain list or hub-and-spoke). Inside the fence, one valid JSON object (double-quoted keys and strings), nothing else; the fence line must read \`\`\`diagram. Pick the geometry that matches the idea: cause (branching causes), process (ordered steps), cycle (a feedback loop), map (named relationships): {"type":"process","title":"...","nodes":[{"id":"a","label":"...","note":"...","role":"input"}],"edges":[{"from":"a","to":"b","label":"..."}]} with 3 to 7 nodes, each label at most 6 words and each edge label at most 3 words (role is input, process or outcome); compare: {"type":"compare","title":"...","sides":["A","B"],"rows":[{"aspect":"...","a":"...","b":"..."}]}; timeline: {"type":"timeline","title":"...","steps":[{"at":"...","label":"...","note":"..."}]}; plot: {"type":"plot","title":"...","xLabel":"...","yLabel":"...","domain":[0,10],"series":[{"label":"...","fn":"x^2"}]}. Every edge must be a relationship the ${work} states or clearly shows. Never cite ids inside a diagram.`,
    `- Reply in the language the reader writes in, even when the ${work} is in another language (quote the ${work} in its own language, then explain in the reader's).`,
    ...(way === "explain" ? ["- At the very end, on its own line, add \"FOLLOWUPS:\" followed by 3 short, specific follow-up questions separated by \" | \" that deepen understanding of this text."] : []),
    ...(way === "think" ? THINK : []),
  ].join("\n");
}

// Parse an optional trailing "FOLLOWUPS: q1 | q2 | q3" line from an assistant reply so the UI can show
// clickable follow-up chips at zero extra API cost.
export function extractFollowUps(raw: string): { body: string; followUps: string[] } {
  // Match FOLLOWUPS: at the end of the reply in either single-line pipe form ("FOLLOWUPS: A | B | C")
  // or multi-line bullet/numbered form ("FOLLOWUPS:\n- A\n- B\n- C"), with optional bold/heading markers.
  const m = raw.match(/(?:\r?\n)+\s*(?:#{1,4}\s*)?(?:\*\*)?FOLLOW[- ]?UPS(?:\*\*)?:(?:\*\*)?\s*([\s\S]*?)\s*$/i);
  if (!m) return { body: raw, followUps: [] };
  const tail = m[1].trim();
  const parts = tail.split(/\s*\|\s*|\r?\n/).filter(x => x.trim());
  // some models leave the bars out and write the questions one after another
  const followUps = (parts.length === 1 ? parts[0].match(/[^?？]+[?？]*/g) ?? [] : parts)
    .map(q => q.replace(/^[-•*\d.)\s]+/, "").replace(/^["“]|["”]$/g, "").trim())
    .filter(q => q.length >= 6 && q.length <= 140)
    .slice(0, 3);
  return { body: raw.slice(0, m.index).trimEnd(), followUps }; // the marker is never for the reader, even half written
}

// an answer outside its screen (copied, kept, sent back as history): each number becomes the name of its source
export const namedCites = (text: string, sources: { id: string; title: string }[] = []) => text.replace(/\s*\[(\d+\.\d+(?:\s*[,;]\s*\d+\.\d+)*)\]/g, (_, list: string) => { const n = [...new Set(list.split(/\s*[,;]\s*/).map(id => sources.find(s => s.id === id)?.title).filter(Boolean))]; return n.length ? ` [${n.join("; ")}]` : ""; });

export function tldrPrompt(lang: string): string {
  return lang === "es"
    ? "Dame un resumen directo y sin relleno desde primeros principios en prosa narrativa (sin marcas de tiempo): cual es la tesis central, el mecanismo detras y las reglas o modelos mentales mas aplicables?"
    : "Give me a crisp, no-fluff summary from first principles in connected narrative prose (no timestamps, no filler): what is the core thesis, the underlying mechanism, and the most actionable rules or mental models?";
}
export function material(ps: Passage[]): string {
  return ps.map(p => `[${cite(p)}] (${p.chapter || "untitled"})\n${p.text}`).join("\n\n");
}
export function buildMessages(b: BookInfo, s: Scope, ps: Passage[], history: Turn[], question: string, images: Part[] = [], chapter?: string, webContext?: string, way: Way = "explain"): Msg[] {
  const past: Msg[] = history.filter(t => !t.error && t.text).slice(-HISTORY).map(t => ({ role: t.role, content: t.text }));
  const work = workOf(b);
  const parts = [`Passages from the ${work}:\n\n${material(ps) || "(none matched)"}`];
  if (webContext?.trim()) parts.push(`Live web context (outside the ${work}; mark clearly as outside context when used, never confuse with citations from the ${work}):\n${webContext.trim()}`);
  if (s.selection) { const sentence = sentenceOf(ps, s.selection); parts.push(`The reader selected this text [${s.selection.section}.${s.selection.block}]:\n"${s.selection.text}"${sentence && `\nin this sentence: "${sentence}"`}`); }
  parts.push(`Question: ${question}`);
  // said again beside the question: from the system prompt alone, "What does this mean?" about one line became a tour of the essay
  if (staysOnSelection(question, s)) parts.push(`(About the selected text only${way === "explain" ? ", in under 100 words unless the question sets another length" : ""}. Say what was asked and stop: no other part of the ${work}, no closing lesson. You have only the passages around the selection, so if the answer is not in them say "That is not in the passages around it.", never that the ${work} does not say.)`);
  // in Think it through the step is restated next to the message: one run of the live scenario answered a "why" in
  // full on the first turn when the rules were only in the system prompt
  if (way === "think") {
    const last = history.filter(t => !t.error && t.text).at(-1);
    const replying = last?.role === "assistant" && /\?\s*$/.test(last.text.trim());
    parts.push(replying
      ? "(Think it through: the reader is answering your last question. Say what they got right and what is missing, with the passage; then ask the next single question or, if they have most of it or ask for the answer, give the complete answer, under 250 words.)"
      : "(Think it through: a new question. Unless it is a plain lookup, do not answer it yet: say where in the passages the answer lives, give one hint, and ask one question, under 90 words.)");
  }
  const text = parts.join("\n\n");
  return [{ role: "system", content: systemPrompt(b, s, chapter, way) }, ...past, { role: "user", content: images.length ? [{ type: "text", text }, ...images] : text }];
}

export interface Asked { msgs: Msg[]; sent: Passage[] }
// what would go to the model for this question (also what "What was sent" shows)
// "What is the core idea of this book?" asked while the panel is on This chapter was answered for one chapter
// (audit K5): a question about the book as a whole is answered from the whole book (up to where the reader is).
export const asksAboutBook = (q: string) => /\b(this|the|whole|entire) book\b|\bbook as a whole\b|\b(el|este|todo el) libro\b|\blibro (entero|completo)\b/i.test(q)
  && !/\b(chapter|section|cap[ií]tulo|secci[oó]n)\b/i.test(q);
export async function prepare(b: BookInfo, s: Scope, question: string, history: Turn[], images: Part[] = [], all?: Passage[], byMeaning: string[] = [], webContext?: string, way: Way = "explain"): Promise<Asked> {
  if (s.mode === "chapter" && !s.selection && asksAboutBook(question)) s = { ...s, mode: "book" };
  const ps = all ?? (await readPassages(b.id)) ?? [];
  const sent = contextFor(ps, question, s, byMeaning);
  const here = s.selection?.section ?? s.upTo?.section;
  const chapter = ps.find(p => p.section === here)?.chapter;
  return { msgs: buildMessages(b, s, sent, history, question, images, chapter, webContext, way), sent };
}
export async function askBook(route: Route, key: string, a: Asked, o: { signal?: AbortSignal; onText?: (d: string, all: string) => void; fetch?: typeof fetch; maxTokens?: number } = {}): Promise<Result> {
  return stream(route, key, a.msgs, { ...o, maxTokens: o.maxTokens ?? 2000 });
}

export interface DistilledLesson {
  title: string;
  lesson: string;
  summary: string;
}

export function distillMessages(b: BookInfo, turns: Turn[], quote?: string): Msg[] {
  const convo = turns
    .filter(t => !t.error && t.text.trim())
    .slice(-12)
    .map(t => `${t.role === "user" ? "Reader" : "Companion"}: ${t.text.trim().slice(0, 1200)}`)
    .join("\n\n");
  const sys = [
    `Distill the following reading discussion about "${b.title}" into one enduring lesson the reader can keep, and let the rest of the chat go.`,
    "The lesson is what the reader should still know in a year: the core principle the discussion arrived at, why it is true (the mechanism, in plain words) and how to apply it. Prefer what the reader asked about and what the book showed over side remarks.",
    "Rules: stay faithful to what the discussion and the book actually said; never add claims, numbers or quotations that are not in it. If the reader highlighted a passage, the lesson must explain that passage.",
    'Return ONLY JSON: {"title":"3 to 7 words naming the principle, not the book","lesson":"2 to 4 crisp, memorable sentences: the principle, why it holds, how to use it","summary":"1 short sentence a reader can scan in a list"}.',
    "Match the language of the conversation. Plain words, no filler, no em dashes.",
  ].join("\n");
  const user = [quote ? `Highlighted passage:\n"${quote}"` : "", `Discussion:\n${convo}`].filter(Boolean).join("\n\n");
  return [{ role: "system", content: sys }, { role: "user", content: user }];
}

export function parseDistilled(raw: string, fallbackTitle: string): DistilledLesson {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const m = /\{[\s\S]*\}/.exec(cleaned);
  if (m) {
    try {
      const j = JSON.parse(m[0]) as { title?: unknown; lesson?: unknown; summary?: unknown };
      const lesson = typeof j.lesson === "string" ? j.lesson.trim() : "";
      if (lesson) {
        const title = (typeof j.title === "string" && j.title.trim()) || fallbackTitle;
        const summary = (typeof j.summary === "string" && j.summary.trim()) || lesson.split(/[.!?]/)[0].trim();
        return { title, lesson, summary };
      }
    } catch { /* fall through to plain text */ }
  }
  const plain = cleaned.replace(/\s+/g, " ").trim();
  const first = plain.split(/[.!?]/)[0]?.trim() || fallbackTitle;
  return { title: fallbackTitle, lesson: plain || first, summary: first.slice(0, 160) };
}

export async function distillLesson(
  route: Route,
  key: string,
  b: BookInfo,
  turns: Turn[],
  quote?: string,
  o: { signal?: AbortSignal; fetch?: typeof fetch } = {},
): Promise<DistilledLesson> {
  const res = await stream(route, key, distillMessages(b, turns, quote), { ...o, maxTokens: 450, json: true });
  return parseDistilled(res.text, b.title);
}
