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

  // Translate in clean paragraph batches (~2500 chars) so formatting and paragraph indices match 1:1.
  const out = blocks.slice();
  const nonEmpty: number[] = [];
  blocks.forEach((b, i) => { if (b.trim()) nonEmpty.push(i); });

  let idx = 0;
  while (idx < nonEmpty.length) {
    const batch: number[] = [];
    let chars = 0;
    while (idx < nonEmpty.length && (batch.length === 0 || chars + blocks[nonEmpty[idx]].length < 2400) && batch.length < 12) {
      batch.push(nonEmpty[idx]);
      chars += blocks[nonEmpty[idx]].length;
      idx++;
    }
    const numbered = batch.map((bi, j) => `[${j}] ${blocks[bi]}`).join("\n\n");
    const prompt = `Translate the numbered paragraphs from "${bookTitle}" into natural, fluent ${langName}. Preserve the exact [N] markers and return ONLY the translated numbered paragraphs, nothing else.\n\n${numbered}`;
    let raw = "";
    await stream(r.route, r.key, [{ role: "user", content: prompt }], {
      maxTokens: Math.min(4096, Math.max(800, Math.ceil(chars * 1.4))),
      onText: d => { raw += d; },
    });
    // Parse [N] blocks back into exact block indices.
    const matches = [...raw.matchAll(/\[(\d+)\]\s*([\s\S]*?)(?=\n+\[\d+\]\s*|$)/g)];
    if (matches.length) {
      for (const m of matches) {
        const j = Number(m[1]);
        if (j >= 0 && j < batch.length) out[batch[j]] = m[2].trim();
      }
    } else if (batch.length === 1 && raw.trim()) {
      out[batch[0]] = raw.trim();
    }
    onProgress?.(idx, nonEmpty.length);
  }

  const saved: TranslatedSection = { lang, blocks: out, at: Date.now() };
  await put("kv", saved, keyFor(bookId, section, lang));
  return saved;
}
