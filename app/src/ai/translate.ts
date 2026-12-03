// Lazy-loaded chapter & whole-book translation layer.
// Translations are cached per (bookId, section, targetLang) in IndexedDB kv without altering original book bytes or anchors.
import { get, put } from "../core/idb";
import { activeRoute, stream, AiError } from "./providers";

export interface TranslatedSection {
  lang: string;
  title?: string;
  blocks: string[];
  at: number;
}

const keyFor = (bookId: string, section: number, lang: string) => `tr:${bookId}:${section}:${lang}`;

export async function getCachedTranslation(bookId: string, section: number, lang: string): Promise<TranslatedSection | null> {
  return (await get<TranslatedSection>("kv", keyFor(bookId, section, lang))) || null;
}

export const BATCH_CHARS = 2400;
export const BATCH_MAX = 12;

// Group the non-empty blocks into ordered batches of at most BATCH_MAX paragraphs and about BATCH_CHARS characters.
// A single paragraph longer than the limit still gets a batch of its own, so no block is ever left out.
export function planBatches(blocks: string[], maxChars = BATCH_CHARS, maxCount = BATCH_MAX): number[][] {
  const batches: number[][] = [];
  let cur: number[] = [], chars = 0;
  blocks.forEach((b, i) => {
    if (!b.trim()) return;
    if (cur.length && (cur.length >= maxCount || chars + b.length > maxChars)) { batches.push(cur); cur = []; chars = 0; }
    cur.push(i); chars += b.length;
  });
  if (cur.length) batches.push(cur);
  return batches;
}

// Read "[N] text" paragraphs back. Markers count only at the start of a line, so a "[2]" footnote number inside a
// paragraph never splits it. Returns the translated text by marker number.
export function parseNumbered(raw: string, count: number): Map<number, string> {
  const out = new Map<number, string>();
  const marks = [...raw.matchAll(/^[ \t]*\[(\d+)\][ \t]*/gm)];
  marks.forEach((m, k) => {
    const j = Number(m[1]);
    const end = k + 1 < marks.length ? marks[k + 1].index! : raw.length;
    const text = raw.slice(m.index! + m[0].length, end).trim();
    if (j >= 0 && j < count && text && !out.has(j)) out.set(j, text);
  });
  if (!out.size && count === 1 && raw.trim()) out.set(0, raw.replace(/^\s*\[0\]\s*/, "").trim());
  return out;
}

export type Translator = (prompt: string, maxTokens: number) => Promise<string>;

// The rules every translation call carries (sent as the system message). The numbered-marker contract is what
// parseNumbered reads back, so it is restated in every prompt as well.
export function translateRules(langName: string, bookTitle: string): string {
  return [
    `You are a literary translator. You translate passages of "${bookTitle}" into ${langName} for a reader who reads the translation in place of the original, paragraph by paragraph.`,
    "Fidelity: translate everything, in the same order, adding and dropping nothing. Keep the author's meaning, tone, register and rhythm: a formal sentence stays formal, a joke stays a joke, a short sentence stays short. Do not summarize, explain, modernize or correct the author.",
    "Names and terms: keep personal names and places as they are unless a well-established form exists in the target language. Keep a term the book coins or defines consistent from paragraph to paragraph. Keep numbers, dates, units, formulas and code exactly as written.",
    "Form: keep quotation marks, dialogue, emphasis and line breaks inside a paragraph. Use the target language's own punctuation conventions.",
    "If a paragraph is already in the target language, return it unchanged.",
    "Output contract: every paragraph starts with its marker exactly as given, like [3], at the start of a line, one paragraph per marker, nothing before the first marker and nothing after the last paragraph. No notes, no comments.",
  ].join("\n");
}

// Translate one batch; paragraphs the model dropped or garbled are asked for again once, one batch at a time.
export async function translateBatch(blocks: string[], batch: number[], send: Translator, langName: string, bookTitle: string): Promise<Map<number, string>> {
  const done = new Map<number, string>();
  let todo = batch;
  for (let attempt = 0; attempt < 2 && todo.length; attempt++) {
    const chars = todo.reduce((n, bi) => n + blocks[bi].length, 0);
    const numbered = todo.map((bi, j) => `[${j}] ${blocks[bi]}`).join("\n\n");
    const prompt = `Translate these ${todo.length} numbered paragraphs from "${bookTitle}" into natural, fluent ${langName}. Keep the exact [N] markers, one paragraph per marker, and return ONLY the translated numbered paragraphs.\n\n${numbered}`;
    let raw = "";
    try { raw = await send(prompt, Math.min(8192, Math.max(800, Math.ceil(chars * 1.6)))); }
    catch (e) { if (attempt === 1 || (e instanceof AiError && (e.kind === "key" || e.kind === "cancelled"))) throw e; continue; }
    const got = parseNumbered(raw, todo.length);
    for (const [j, text] of got) done.set(todo[j], text);
    todo = todo.filter(bi => !done.has(bi));
  }
  return done;
}

export async function translateSection(
  bookId: string,
  section: number,
  blocks: string[],
  lang: string,
  langName: string,
  bookTitle: string,
  onProgress?: (done: number, total: number) => void,
): Promise<TranslatedSection> {
  const existing = await getCachedTranslation(bookId, section, lang);
  if (existing && existing.blocks.length === blocks.length) return existing;
  const r = activeRoute();
  if (!r) throw new AiError("Add an AI key in Settings to translate chapters.", "key");

  // Batches run one after another, so a long essay of 100+ paragraphs never floods the provider. A batch that fails
  // after its retry keeps the original paragraphs, and the rest of the chapter carries on.
  const send: Translator = async (prompt, maxTokens) => {
    let raw = "";
    await stream(r.route, r.key, [{ role: "system", content: translateRules(langName, bookTitle) }, { role: "user", content: prompt }], { maxTokens, onText: d => { raw += d; } });
    return raw;
  };
  const out = blocks.slice();
  const batches = planBatches(blocks);
  const total = batches.reduce((n, b) => n + b.length, 0);
  let seen = 0, missing = 0, firstError: unknown = null;
  for (const batch of batches) {
    try {
      const got = await translateBatch(blocks, batch, send, langName, bookTitle);
      for (const [bi, text] of got) out[bi] = text;
      missing += batch.length - got.size;
    } catch (e) {
      if (e instanceof AiError && (e.kind === "key" || e.kind === "cancelled")) throw e;
      firstError ??= e; missing += batch.length;
    }
    seen += batch.length;
    onProgress?.(seen, total);
  }
  if (missing === total && total > 0) throw firstError instanceof Error ? firstError : new AiError("The translation came back empty. Try again.", "provider");

  const saved: TranslatedSection = { lang, blocks: out, at: Date.now() };
  // a partly translated chapter is shown, but not cached, so the next try fills the gaps
  if (!missing) await put("kv", saved, keyFor(bookId, section, lang));
  return saved;
}
