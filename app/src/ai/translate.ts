// Lazy-loaded chapter & whole-book translation layer.
// Translations are cached per (bookId, section, targetLang) in IndexedDB kv without altering original book bytes or anchors.
import { get, put } from "../core/idb";
import { activeRoute, stream, AiError } from "./providers";

export interface TranslatedSection {
  lang: string;
  title?: string;
  blocks: string[];
  at: number;
  /** fingerprint of the original paragraphs and the prompt version: a changed chapter or prompt is translated anew */
  src?: string;
  v?: number;
  /** paragraphs still in the original language, when a batch failed: the next run fetches only these */
  missing?: number[];
}

export const PROMPT_V = 2;
// FNV-1a over the paragraphs: enough to notice that a chapter's text changed under a cached translation
export function fingerprint(blocks: string[]): string {
  let h = 0x811c9dc5;
  const s = blocks.join("\u0001");
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `${blocks.length}:${h.toString(16)}`;
}

const keyFor = (bookId: string, section: number, lang: string) => `tr:${bookId}:${section}:${lang}`;

// The cached translation of a chapter, if it was made from these very paragraphs with the current prompt.
export async function getCachedTranslation(bookId: string, section: number, lang: string, blocks?: string[]): Promise<TranslatedSection | null> {
  const c = (await get<TranslatedSection>("kv", keyFor(bookId, section, lang))) || null;
  if (!c || !blocks) return c;
  return c.src === fingerprint(blocks) && c.v === PROMPT_V && c.blocks.length === blocks.length ? c : null;
}

// The reader's chosen language for a book, kept so the book opens in it and the next chapter carries on in it
export const savedTranslationLang = (bookId: string) => { try { return localStorage.getItem(`vic:trlang:${bookId}`) || null; } catch { return null; } };
export const saveTranslationLang = (bookId: string, lang: string | null) => { try { if (lang) localStorage.setItem(`vic:trlang:${bookId}`, lang); else localStorage.removeItem(`vic:trlang:${bookId}`); } catch { /* private mode */ } };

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
  const neutralEs = /^(spanish|español)$/i.test(langName.trim())
    ? ["Use neutral Latin American Spanish (as in international Latin American dubbing and publishing: use ustedes instead of vosotros, and avoid Spain-specific or heavy regional slang)."]
    : [];
  return [
    `You are a literary translator. You translate passages of "${bookTitle}" into ${langName} for a reader who reads the translation in place of the original, paragraph by paragraph.`,
    `Translate for meaning and voice, the way a skilled literary translator into ${langName} would: natural, idiomatic ${langName} that a native reader would never take for a translation. Restructure a sentence, choose the idiom ${langName} uses, or reorder clauses whenever the literal form would read stiffly; keep every idea, fact, image and nuance, and the author's tone and register (a formal sentence stays formal, a joke stays a joke, a short sentence stays short).`,
    ...neutralEs,
    "Fidelity: translate everything, in the same order, adding and dropping nothing of substance. Do not summarize, explain, modernize or correct the author.",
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

export interface TranslateOpts {
  /** the paragraph on screen: batches from here on go first, so the reader sees their page change in seconds */
  from?: number;
  /** called with every paragraph so far (translated or still original) each time a batch arrives */
  onBlocks?: (blocks: string[]) => void;
  /** batches in flight at once */
  concurrency?: number;
  /** stops the batches not yet sent and the ones in flight (the reader left the chapter, or chose another language) */
  signal?: AbortSignal;
}

export async function translateSection(
  bookId: string,
  section: number,
  blocks: string[],
  lang: string,
  langName: string,
  bookTitle: string,
  onProgress?: (done: number, total: number) => void,
  opts: TranslateOpts = {},
): Promise<TranslatedSection> {
  const src = fingerprint(blocks);
  const existing = await getCachedTranslation(bookId, section, lang, blocks);
  if (existing && !existing.missing?.length) return existing;
  const r = activeRoute();
  if (!r) throw new AiError("Add an AI key in Settings to translate chapters.", "key");

  const send: Translator = async (prompt, maxTokens) => {
    let raw = "";
    await stream(r.route, r.key, [{ role: "system", content: translateRules(langName, bookTitle) }, { role: "user", content: prompt }], { maxTokens, signal: opts.signal, onText: d => { raw += d; } });
    return raw;
  };
  // what a partial run already did is kept; only the paragraphs still missing are asked for
  const out = existing ? existing.blocks.slice() : blocks.slice();
  const todo = new Set(existing?.missing ?? blocks.map((_, i) => i));
  const from = opts.from ?? 0;
  const batches = planBatches(blocks.map((b, i) => (todo.has(i) ? b : "")))
    .sort((a, b) => Number(a[a.length - 1] < from) - Number(b[b.length - 1] < from)); // stable: from the page on, then the rest
  const total = batches.reduce((n, b) => n + b.length, 0);
  let seen = 0, firstError: unknown = null, fatal: unknown = null, next = 0;
  const missing = new Set<number>();
  // a few batches at a time: the page fills in seconds instead of one batch after another
  const worker = async () => {
    while (next < batches.length && !fatal && !opts.signal?.aborted) {
      const batch = batches[next++];
      try {
        const got = await translateBatch(blocks, batch, send, langName, bookTitle);
        for (const [bi, text] of got) out[bi] = text;
        for (const bi of batch) if (!got.has(bi)) missing.add(bi);
      } catch (e) {
        if (e instanceof AiError && (e.kind === "key" || e.kind === "cancelled")) { fatal = e; return; }
        firstError ??= e; for (const bi of batch) missing.add(bi);
      }
      seen += batch.length;
      onProgress?.(seen, total);
      opts.onBlocks?.(out.slice());
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 3, batches.length) }, worker));
  if (fatal) throw fatal;
  if (opts.signal?.aborted) throw new AiError("Translation stopped.", "cancelled");
  if (missing.size === total && total > 0) throw firstError instanceof Error ? firstError : new AiError("The translation came back empty. Try again.", "provider");

  // kept even when part failed, marked with what is missing, so trying again costs only the gaps
  const saved: TranslatedSection = { lang, blocks: out, at: Date.now(), src, v: PROMPT_V, ...(missing.size ? { missing: [...missing].sort((a, b) => a - b) } : {}) };
  await put("kv", saved, keyFor(bookId, section, lang));
  return saved;
}
