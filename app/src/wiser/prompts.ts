// The words that go to the model. The thought prompt and the lesson blueprint (structure, quality rules and the JSON the
// app reads) are fixed here; only the voice template, people, tone, length and topics come from Settings. Pure.
import type { Msg } from "../ai/providers";
import type { Cand } from "./pick";
import type { Length, Prefs, Tone } from "./data";
import type { ActiveLens, MemoryItem } from "./rotate";

export const LANG_NAME: Record<string, string> = { en: "English", es: "Spanish" };
export const ITEM_CHARS = 280, MAX_ITEMS = 6, MAX_TAGS = 4, MAX_RECENT_THOUGHTS = 10;
const clip = (s: string, n: number) => s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…";

export const THOUGHT_RULES = [
  "You write one short thought for a reader, so they see one mechanism or truth more clearly today.",
  "- One or two sentences, at most 55 words. Continuous plain prose, no headers, no bullets.",
  "- Show one concrete mechanism, inversion, or reframe the reader can actually test or notice in real life. Do NOT fall back on generic timer advice (like 'take 10 minutes to review a decision you have been putting off').",
  "- Draw naturally from the reader's highlights, notes, tags, or thinkers below when they strengthen the idea. Never quote more than six words in a row and never invent a quotation or attribute words to anyone.",
  "- No platitudes (\"believe in yourself\", \"you've got this\"), no flattery, no buzzwords, no em dashes, no emoji, no hashtags.",
  "- Idea over source: name a thinker or book only when it sharpens the point.",
];
export interface ThoughtExtras {
  people?: string[];
  topic?: string;
  reminder?: string;
  angle?: string;
}
export function thoughtMessages(items: Cand[], tags: string[], recent: string[], lang: string, extra?: ThoughtExtras): Msg[] {
  const sys = [...THOUGHT_RULES, `- Write in ${LANG_NAME[lang] ?? "English"}.`, "Reply with JSON only: {\"text\": \"the thought\", \"uses\": [numbers of the items you used]}."].join("\n");
  const lines = items.slice(0, MAX_ITEMS).map((c, i) => `[${i + 1}] (${clip(c.title, 80)}${c.author ? `, ${clip(c.author, 60)}` : ""}) "${clip(c.text, ITEM_CHARS)}"${c.note ? ` Reader's note: ${clip(c.note, 160)}` : ""}`);
  const user = [
    lines.length ? `The reader's highlights and notes:\n${lines.join("\n")}` : "",
    extra?.people?.length ? `Thinkers in today's rotation (optional lens, do not force): ${extra.people.join(", ")}` : "",
    extra?.topic ? `Focus area today: ${extra.topic}` : "",
    tags.length ? `Topics the reader tags: ${tags.slice(0, MAX_TAGS).join(", ")}` : "",
    extra?.angle ? `Angle for today (vary from past days): ${extra.angle}` : "",
    extra?.reminder ? `Standing principle to illuminate freshly (explain the mechanism, never quote-dump): ${extra.reminder}` : "",
    recent.length ? `Do not repeat these recent thoughts or reuse their phrasing or habit template: ${recent.slice(0, MAX_RECENT_THOUGHTS).map(r => clip(r, 120)).join(" | ")}` : "",
  ].filter(Boolean).join("\n\n");
  return [{ role: "system", content: sys }, { role: "user", content: user || "No highlights yet. Write a sharp thought about thinking clearly." }];
}
function jsonOf(text: string): Record<string, unknown> | null {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { const j = JSON.parse(t.slice(a, b + 1)); return j && typeof j === "object" && !Array.isArray(j) ? j : null; } catch { return null; }
}
export function parseThought(raw: string): { text: string; uses: number[] } | null {
  const j = jsonOf(raw);
  const base = typeof j?.text === "string" ? j.text.trim() : j ? "" : raw.trim();
  // Strip accidental markdown headings, bold/italic wrappers, or follow-up markers if a model ignores plain-text rules.
  const text = base
    .replace(/\s*FOLLOWUPS\s*:[\s\S]*$/i, "")
    .replace(/^#{1,4}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.length > 600) return null;
  return { text, uses: Array.isArray(j?.uses) ? (j!.uses as unknown[]).filter((n): n is number => Number.isInteger(n)) : [] };
}

// ---- lessons ----
export const TONE_WORDS: Record<Tone, string> = { plain: "plain and exact, like a good teacher talking to an adult", warm: "warm and encouraging, never sugary", blunt: "blunt and brisk, no cushioning" };
export const LENGTH_WORDS: Record<Length, [number, number]> = { short: [150, 200], medium: [200, 260], long: [250, 300] };
export const DEFAULT_TEMPLATE = [
  "You are a teacher who explains one mental model through the people who found it. You write a lesson for one reader.",
  "Voice: {tone}.",
  "People to draw from: {people}",
  "Topics the reader cares about: {topics}",
  "Length: about {length} words.",
  "{avoid}",
].join("\n");
export const SLOTS = ["tone", "people", "topics", "length", "avoid"] as const;
// The fixed quality bar and output contract. Never editable: keeps lessons sharp, continuous, honest, and parseable.
export const BLUEPRINT = [
  "Structure of the lesson:",
  "- Start from first principles, not slogans; write continuous prose where each sentence forces the next (a section that could be moved without breaking the logic is a topic list, remove it).",
  "- Define any hard term with a concrete example before using it; never write 'obviously', 'clearly', or 'simply'; be concrete with real names, numbers, or a specific scene.",
  "- No filler, no flattery, no platitudes, no buzzwords, no em dashes; never invent a quotation, and mark paraphrases plainly; end honestly with the constraint or hardest truth.",
  "Reply with JSON only: {\"title\": \"...\", \"body\": \"...\", \"people\": [\"...\"], \"models\": [\"...\"], \"summary\": \"one or two sentences\"}.",
].join("\n");
export const LENS_GUIDE: Record<ActiveLens, string> = {
  mechanism: "Mode: Concrete mechanism to copy. Write as a tight causal chain: the problem forced the move, the move produced the result, and the result is what the reader can copy this week. Name the source in a sentence. No labeled blocks or bullet lists. End with one sentence on the real constraint, then one identity sentence starting with 'This week, be the person who...' (or its natural equivalent in the lesson's language).",
  ground: "Mode: Grounding reset (feet on the ground, mind on the stars). Write in continuous prose with ZERO labeled blocks, ZERO bold headers, and ZERO bullet points. Structure it as a chain of questions where answering one forces the next. Weave naturally into the prose: why the practice existed, one concrete real instance, one specific action tonight, and what is worth wanting versus what is mere agitation.",
  truth: "Mode: Universal truth across minds. State one sharp universal law clearly, then show how two or three independent thinkers from different domains or eras ran into the exact same mechanism. Explain why it holds from first principles, contrast it with what people usually do, give one concrete worked move with numbers or a scene, and end with the hardest truth embedded in the lesson.",
};
export function fill(tpl: string, slots: Record<(typeof SLOTS)[number], string>): string {
  return tpl.replace(/\{(\w+)\}/g, (m, k: string) => (slots as Record<string, string>)[k] ?? m);
}
export interface LessonInput {
  prefs: Prefs; lang: string; library: { author: string; title: string }[];
  memory: MemoryItem[];
  items: Cand[]; topic?: string; focusTopic?: string; people?: string[]; webContext?: string;
  lens?: ActiveLens; reminder?: string | null;
}
export function lessonMessages(i: LessonInput): Msg[] {
  const [lo, hi] = LENGTH_WORDS[i.prefs.length];
  const authors = [...new Set(i.library.map(b => b.author).filter(Boolean))].slice(0, 30);
  const chosen = i.people?.length ? i.people : i.prefs.people;
  const people = (chosen.length ? `${chosen.join(", ")}.` : "your choice.") + (i.prefs.outside || !chosen.length ? ` You may bring in one outside thinker the reader has not read yet if their mechanism sharpens the chain${authors.length ? ` (already in library: ${authors.join(", ")})` : ""}.` : ` Stay with these people.`);
  const topics = (i.topic ? [i.topic] : i.prefs.topics).join(", ") || "any that fits";
  const focusBlock = !i.topic && i.focusTopic ? `Spotlight topic for this lesson: ${i.focusTopic}.` : "";
  const avoid = i.memory.length ? `Earlier lessons for this reader (do not repeat a model or reuse the same thinkers back-to-back; you may build on one):\n${i.memory.map(m => `- ${m.title} (${m.models.join(", ")}; ${m.people.join(", ")}): ${m.summary}`).join("\n")}` : "";
  const tpl = i.prefs.template.trim() || DEFAULT_TEMPLATE;
  const lensBlock = i.lens ? LENS_GUIDE[i.lens] : LENS_GUIDE.mechanism;
  const remBlock = i.reminder ? `Standing principle to revisit in this lesson (explain it freshly through a real mechanism and concrete scene, never quote-dump): ${i.reminder}` : "";
  const sys = [fill(tpl, { tone: TONE_WORDS[i.prefs.tone], people, topics, length: `${lo} to ${hi}`, avoid }), focusBlock, lensBlock, remBlock, BLUEPRINT, `Write the lesson in ${LANG_NAME[i.lang] ?? "English"}.`].filter(Boolean).join("\n\n");
  const mats = i.items.slice(0, MAX_ITEMS).map((c, n) => `[${n + 1}] (${clip(c.title, 80)}${c.author ? `, ${clip(c.author, 60)}` : ""}) "${clip(c.text, ITEM_CHARS)}"${c.note ? ` Reader's note: ${clip(c.note, 160)}` : ""}`);
  const parts = [mats.length ? `Things the reader marked, for a connection if one is natural (never required):\n${mats.join("\n")}` : "The reader has no marks yet. Pick a mechanism that serves everyday life."];
  if (i.webContext?.trim()) parts.push(`Live web research notes (use concrete facts, dates, or cases where helpful; never fabricate):\n${i.webContext.trim()}`);
  return [{ role: "system", content: sys }, { role: "user", content: parts.join("\n\n") }];
}
export interface Parsed { title: string; body: string; people: string[]; models: string[]; summary: string }
export function parseLesson(raw: string): Parsed | null {
  const j = jsonOf(raw); if (!j) return null;
  const s = (x: unknown) => typeof x === "string" ? x.trim() : "";
  const arr = (x: unknown) => Array.isArray(x) ? x.filter((y): y is string => typeof y === "string").map(y => y.trim()).filter(Boolean).slice(0, 8) : [];
  const title = s(j.title), body = s(j.body);
  if (!title || body.split(/\s+/).length < 40) return null;
  return { title, body, people: arr(j.people), models: arr(j.models), summary: s(j.summary) || body.slice(0, 160) };
}
export const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
