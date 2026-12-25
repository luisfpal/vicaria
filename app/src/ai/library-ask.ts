// Before the library is searched, a broad question becomes what to look for. "Where do they disagree?" holds no word
// that is written in any source, "what does he say about it?" points at the last answer, and a question in Spanish must
// also find an English episode. One short call names the questions the sources share and writes the searches.
import type { Item } from "./library-search";
import { stream, type Route } from "./providers";

export interface Plan { kind: "find" | "compare" | "overview"; queries: string[]; items: string[] }
export function planPrompt(items: Item[]): string {
  const langs = [...new Set(items.map(b => (b.language || "en").slice(0, 2).toLowerCase()))].slice(0, 4).join(", ");
  return [
    "You prepare a search over a reader's own library: books, essays, posts, PDFs, and the words of videos and podcasts. You do not answer the question.",
    'Reply with JSON only: {"kind":"find"|"compare"|"overview","queries":["..."],"items":[1]}',
    'kind: "compare" when the answer must set sources against each other (where they agree, differ or clash), "overview" when it is about the library as a whole (main ideas, a plan from everything), otherwise "find".',
    `queries: 3 to 6 short searches, 2 to 6 words each, with the concrete words a source would really use, synonyms included. For compare and overview, first think of the specific questions at least two of the listed sources would both answer (how to start, what to fear, whether luck matters), and write one search for each. Write the searches only in the languages of this library (${langs}); when it holds two, cover both.`,
    "items: the numbers of the sources the question names or means (also from the conversation), at most 6; [] when it names none.",
    "The library:",
    items.slice(0, 200).map((b, i) => `${i + 1}. ${b.title}${b.author ? ` (${b.author})` : ""}${b.kind && b.kind !== "book" ? `, ${b.kind}` : ""}${b.tags?.length ? ` #${b.tags.slice(0, 5).join(" #")}` : ""}`).join("\n"),
  ].join("\n");
}
export function parsePlan(text: string, question: string, items: Item[]): Plan {
  const plain: Plan = { kind: "find", queries: [question], items: [] };
  try {
    const j = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] ?? "") as { kind?: string; queries?: unknown[]; items?: unknown[] };
    const queries = (Array.isArray(j.queries) ? j.queries : []).filter((q): q is string => typeof q === "string" && !!q.trim()).map(q => q.slice(0, 120)).slice(0, 6);
    const kind = j.kind === "compare" || j.kind === "overview" ? j.kind : "find";
    const ids = (Array.isArray(j.items) ? j.items : []).map(n => items[Number(n) - 1]?.id).filter((x): x is string => !!x);
    // the reader's own words are searched too, unless the question is about everything and holds none worth finding
    return { kind, queries: kind === "find" || !queries.length ? [question, ...queries] : queries, items: [...new Set(ids)].slice(0, 6) };
  } catch { return plain; }
}
export async function planSearch(route: Route, key: string, items: Item[], history: { role: "user" | "assistant"; content: string }[], question: string, signal?: AbortSignal): Promise<Plan> {
  const before = history.slice(-4).map(h => `${h.role === "user" ? "Reader" : "Answer"}: ${h.content.slice(0, 500)}`).join("\n");
  try {
    const r = await stream(route, key, [{ role: "system", content: planPrompt(items) }, { role: "user", content: `${before ? `The conversation so far:\n${before}\n\n` : ""}The question: ${question}` }], { maxTokens: 400, signal });
    return parsePlan(r.text, question, items);
  } catch (e) { if (signal?.aborted) throw e; console.warn("the search was not planned:", e); return parsePlan("", question, items); } // the search still runs on the question's own words
}
