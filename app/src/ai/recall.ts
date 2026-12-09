// The chapter close: the reader says what a chapter said, in one sentence, without looking back; the model compares
// that with the chapter. Retrieval before feedback is the best-supported way to remember what one reads (Roediger and
// Karpicke 2006): the reader's own attempt comes first, the book's answer second, and the gap is what is learned.
import type { Passage } from "../core/types";
import { passages as readPassages } from "../core/read";
import { material, type BookInfo } from "./ask";
import { stream, type Msg, type Route, type Result } from "./providers";

const CAP = 18000; // characters of the chapter sent: every k-th passage of a long chapter, so all of it is seen
export function chapterSample(all: Passage[], section: number): Passage[] {
  const ps = all.filter(p => p.section === section), size = ps.reduce((n, p) => n + p.text.length, 0);
  const k = Math.max(1, Math.ceil(size / CAP));
  return ps.filter((_, i) => i % k === 0);
}

export function recallMessages(b: BookInfo, chapter: string, ps: Passage[], attempt: string): Msg[] {
  const sys = [
    `You help one reader check what they understood of the chapter "${chapter}" of "${b.title}"${b.author ? ` by ${b.author}` : ""}. They have just finished it and, without looking back, wrote in one sentence what it said.`,
    "Reply in three short parts, in the language the reader wrote in, under 110 words in all, plain prose with no headings or lists:",
    "First, what they got right, in one sentence that uses their own words.",
    "Second, the single most important thing the chapter says that their sentence misses or gets wrong, explained so it stands on its own (say who or what any name is), with the passage id in square brackets, like [3.4].",
    "Third, one question to carry into the next chapter, about a cause, a consequence or an assumption, never a detail.",
    "If their sentence is empty or off the subject, skip the first part and give the chapter's main point in two sentences instead.",
    "Use only passage ids you were given. No praise words, no filler, no em dashes.",
  ].join("\n");
  return [{ role: "system", content: sys }, { role: "user", content: `Chapter passages:\n\n${material(ps)}\n\nThe reader's sentence: ${attempt.trim()}` }];
}

export async function compareRecall(route: Route, key: string, b: BookInfo, section: number, chapter: string, attempt: string, o: { signal?: AbortSignal; onText?: (d: string, all: string) => void } = {}): Promise<Result & { sent: string[] }> {
  const ps = chapterSample((await readPassages(b.id)) ?? [], section);
  const res = await stream(route, key, recallMessages(b, chapter, ps, attempt), { ...o, maxTokens: 400 });
  return { ...res, sent: ps.map(p => `${p.section}.${p.b0}`) };
}
