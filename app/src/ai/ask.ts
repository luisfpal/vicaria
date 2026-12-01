// One question to the model about a book: which passages go, the messages, the stream, and the conversation kept on
// this device. Conversations are local (IndexedDB "kv", key chat:<book>:<scope>): they are not synced or exported.
import type { Passage } from "../core/types";
import { get, put, del } from "../core/idb";
import { passages as readPassages } from "../core/read";
import { contextFor, cite, type Scope } from "./retrieve";
import { stream, type Msg, type Part, type Route, type Result } from "./providers";

export interface Turn { role: "user" | "assistant"; text: string; at: number; summary?: boolean; sent?: string[]; selection?: string; images?: number; error?: string; errorKind?: string }
export interface BookInfo { id: string; title: string; author: string }
export const chatKey = (book: string, scope: Scope) => `chat:${book}:${scope.mode === "book" ? "book" : `ch${scope.upTo?.section ?? scope.selection?.section ?? 0}`}`;
export const loadChat = async (key: string) => (await get<Turn[]>("kv", key)) ?? [];
export const saveChat = (key: string, turns: Turn[]) => put("kv", turns.slice(-200), key);
export const clearChat = (key: string) => del("kv", key);

const HISTORY = 12; // earlier turns sent back, text only
export function systemPrompt(b: BookInfo, s: Scope, chapter?: string): string {
  const scope = s.mode === "book" ? "the book" : `the chapter "${chapter || "this chapter"}"`;
  return [
    `You are a reading companion talking with one reader about ${scope} of "${b.title}"${b.author ? ` by ${b.author}` : ""}.`,
    "How you answer:",
    "- Ground everything in the book passages you are given. Right after a claim that uses a passage, cite it by its id in square brackets, like [12.4]. Use only ids you were given.",
    "- If the passages do not say, say \"The book does not say.\" first; then you may add your own view, marked as your own.",
    "- Explain from first principles with Feynman-level clarity: lead with the answer in one or two crisp sentences, strip away jargon and academic filler, and explain the underlying causal mechanism in plain words using the author's concrete examples.",
    "- Plain, exact sentences. No filler, no flattery, no restating the question, no em dashes.",
    ...(s.whole ? [] : ["- The reader has not finished the book. Never reveal what happens after the passages you were given."]),
    "- Write math in LaTeX: $...$ inline, $$...$$ for a display formula.",
    "- Add a ```diagram JSON block ONLY when visual geometry teaches more than prose (never for a plain list or hub-and-spoke). Pick the geometry that matches the idea: cause (branching/layered causes), process (ordered steps), cycle (feedback loop), map (named relationships), compare ({type:\"compare\",title,sides:[A,B],rows:[{aspect,a,b}]}), timeline ({type:\"timeline\",title,steps:[{at,label,note}]}), or plot ({type:\"plot\",title,xLabel,yLabel,domain:[min,max],series:[{label,fn:\"x^2\"}],points:[{x,y,label}]}). For cause/process/cycle/map use {type,title,nodes:[{id,label,note?,role?:\"input\"|\"process\"|\"outcome\"}],edges:[{from,to,label,dashed?}]} with 3 to 7 concise labels and concrete terms or equations.",
    "- Reply in the language the reader writes in.",
  ].join("\n");
}
export function material(ps: Passage[]): string {
  return ps.map(p => `[${cite(p)}] (${p.chapter || "untitled"})\n${p.text}`).join("\n\n");
}
export function buildMessages(b: BookInfo, s: Scope, ps: Passage[], history: Turn[], question: string, images: Part[] = [], chapter?: string, webContext?: string): Msg[] {
  const past: Msg[] = history.filter(t => !t.error && t.text).slice(-HISTORY).map(t => ({ role: t.role, content: t.text }));
  const parts = [`Book passages:\n\n${material(ps) || "(none matched)"}`];
  if (webContext?.trim()) parts.push(`Live web context (outside the book; mark clearly as outside context when used, never confuse with book citations):\n${webContext.trim()}`);
  if (s.selection) parts.push(`The reader selected this text [${s.selection.section}.${s.selection.block}]:\n"${s.selection.text}"`);
  parts.push(`Question: ${question}`);
  const text = parts.join("\n\n");
  return [{ role: "system", content: systemPrompt(b, s, chapter) }, ...past, { role: "user", content: images.length ? [{ type: "text", text }, ...images] : text }];
}

export interface Asked { msgs: Msg[]; sent: Passage[] }
// what would go to the model for this question (also what "What was sent" shows)
export async function prepare(b: BookInfo, s: Scope, question: string, history: Turn[], images: Part[] = [], all?: Passage[], byMeaning: string[] = [], webContext?: string): Promise<Asked> {
  const ps = all ?? (await readPassages(b.id)) ?? [];
  const sent = contextFor(ps, question, s, byMeaning);
  const here = s.selection?.section ?? s.upTo?.section;
  const chapter = ps.find(p => p.section === here)?.chapter;
  return { msgs: buildMessages(b, s, sent, history, question, images, chapter, webContext), sent };
}
export async function askBook(route: Route, key: string, a: Asked, o: { signal?: AbortSignal; onText?: (d: string, all: string) => void; fetch?: typeof fetch } = {}): Promise<Result> {
  return stream(route, key, a.msgs, { ...o, maxTokens: 2000 });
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
    `Distill the following reading discussion about "${b.title}" into one enduring lesson the reader can keep and let the rest of the chat go.`,
    'Return ONLY JSON: {"title":"3 to 7 words","lesson":"2 to 4 crisp, memorable sentences capturing the core principle and how to apply it","summary":"1 short sentence"}.',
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
