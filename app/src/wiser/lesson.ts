// Writing a lesson, and the follow-up chat on it. The chat is Ask's: the same Turn records, the same storage under the
// key chat:lesson:<id> and the same streaming call. A long thread folds its older part into one summary turn.
import { stream, type Route, type Msg } from "../ai/providers";
import { loadChat, saveChat, type Turn } from "../ai/ask";
import { searchWeb, formatWebContext } from "../ai/web-rag";
import { LESSON_MAX_OUT, SUMMARY_MAX_OUT, estimate, room, spent, loadSpend, saveSpend, dayOf } from "./budget";
import { lessonMessages, parseLesson, LANG_NAME } from "./prompts";
import { pickLens, pickReminder, pickThinkers, pickTopic } from "./rotate";
import { sample, spread, rng, type Source } from "./pick";
import { memoryFor, putLesson, type Lesson, type Prefs } from "./data";

export class LimitError extends Error { constructor() { super("daily limit"); } }
export class UnreadableError extends Error { constructor() { super("unreadable"); } }
export interface LessonDeps {
  prefs: Prefs; lessons: Lesson[]; load: () => Promise<Source>; lang: string; ai: { route: Route; key: string };
  topic?: string; people?: string[]; now?: number; signal?: AbortSignal; fetch?: typeof fetch;
}
const chars = (ms: Msg[]) => ms.reduce((n, m) => n + (typeof m.content === "string" ? m.content.length : 0), 0);

export async function makeLesson(d: LessonDeps): Promise<Lesson> {
  const now = d.now ?? Date.now(), day = dayOf(now), src = await d.load(), seed = `lesson:${day}:${now}`;
  const items = spread(sample(src.items, {}, 4, now, rng(seed)));
  const memory = memoryFor(d.lessons);
  const lens = pickLens(d.prefs.lens, memory, seed);
  const chosenPeople = d.people?.length
    ? d.people
    : pickThinkers(d.prefs.people, memory, lens === "truth" ? 3 : 2, now, seed);
  const chosenTopic = d.topic?.trim() || pickTopic(d.prefs.topics, memory, seed) || undefined;
  const reminder = d.topic?.trim() ? null : pickReminder(d.prefs.reminders ?? [], memory, seed);
  // Enrich on-demand lessons with live ad-free web context (Wikipedia / DuckDuckGo) for THIS lesson's rotated thinkers/topic
  let webContext = "";
  if (!d.fetch) {
    const query = [chosenTopic, ...chosenPeople.slice(0, 2)].filter(Boolean).join(" ").trim();
    if (query) {
      const hits = await searchWeb(query, d.lang, 3).catch(() => []);
      webContext = formatWebContext(hits);
    }
  }
  const msgs = lessonMessages({ prefs: d.prefs, lang: d.lang, library: src.books, memory, items, topic: d.topic?.trim() || undefined, focusTopic: d.topic?.trim() ? undefined : chosenTopic, people: chosenPeople, webContext, lens, reminder });
  const need = estimate(chars(msgs)) + LESSON_MAX_OUT;
  if (!room(loadSpend(), day, need)) throw new LimitError();
  const r = await stream(d.ai.route, d.ai.key, msgs, { json: true, maxTokens: LESSON_MAX_OUT, signal: d.signal, fetch: d.fetch });
  saveSpend(spent(loadSpend(), day, r.usage ? r.usage.input + r.usage.output : need));
  const p = parseLesson(r.text); if (!p) throw new UnreadableError();
  const lesson: Lesson = { id: `les-${now.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`, ...p, topics: chosenTopic ? [chosenTopic] : d.prefs.topics.slice(0, 4), lang: d.lang, src: "ai", lens, made: now };
  await putLesson(lesson);
  return lesson;
}

// ---- follow-up chat ----
export const lessonChatKey = (id: string) => `chat:lesson:${id}`;
export const THREAD_MAX = 20, THREAD_KEEP = 8;
const HISTORY = 12;
export function chatMessages(l: Lesson, turns: Turn[], question: string, lang: string): Msg[] {
  const sys = [`You are a teacher talking with one reader about this lesson you wrote. Answer in ${LANG_NAME[lang] ?? "English"}.`,
    "Stay with the lesson's model and the people in it. Answer the question asked first, in one or two sentences, then the reasoning from first principles with one concrete case. If the reader pushes back, take the objection seriously: concede what is right, then show where the model still holds or where it breaks.",
    "If the reader asks how to apply it, give one specific move for their situation, not a list of generic tips. If a question goes beyond what the lesson and well-established facts support, say so plainly.",
    "Plain, exact sentences, no filler, no flattery, no em dashes. Usually under 150 words unless the reader asks for depth. Say \"paraphrase\" when you paraphrase and never invent a quotation, a date or a number. Math in LaTeX.",
    `Lesson: ${l.title}\n${l.body}`].join("\n\n");
  const past: Msg[] = turns.filter(t => !t.error && t.text).slice(-HISTORY).map(t => ({ role: t.role, content: t.summary ? `(Summary of the earlier conversation) ${t.text}` : t.text }));
  return [{ role: "system", content: sys }, ...past, { role: "user", content: question }];
}
export const needsSummary = (turns: Turn[]) => turns.length > THREAD_MAX;
// Fold everything but the newest THREAD_KEEP turns into one summary turn; `summary` is what the model said about them.
export function foldThread(turns: Turn[], summary: string): Turn[] {
  const cut = Math.max(0, turns.length - THREAD_KEEP);
  return cut ? [{ role: "assistant", text: summary, at: turns[cut - 1].at, summary: true }, ...turns.slice(cut)] : turns;
}
export async function summarize(route: Route, key: string, turns: Turn[], f?: typeof fetch): Promise<string> {
  const cut = Math.max(0, turns.length - THREAD_KEEP);
  const text = turns.slice(0, cut).filter(t => !t.error && t.text).map(t => `${t.role === "user" ? "Reader" : "Teacher"}: ${t.text.slice(0, 600)}`).join("\n");
  const r = await stream(route, key, [{ role: "system", content: "Summarize the earlier part of this conversation between a reader and a teacher, so the teacher can continue it without the full text. Under 120 words, in the language of the conversation. Cover: what the reader asked and why, what was settled (with any concrete examples, numbers or decisions the reader made), and what is still open. Keep the reader's own words for their goals and objections. Plain sentences, no commentary." }, { role: "user", content: text }], { maxTokens: SUMMARY_MAX_OUT, fetch: f });
  saveSpend(spent(loadSpend(), dayOf(), r.usage ? r.usage.input + r.usage.output : estimate(text.length) + SUMMARY_MAX_OUT));
  return r.text.trim();
}
export const loadThread = (id: string) => loadChat(lessonChatKey(id));
export const saveThread = (id: string, turns: Turn[]) => saveChat(lessonChatKey(id), turns);
