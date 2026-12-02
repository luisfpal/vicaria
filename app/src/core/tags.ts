// Tags are free text shared by highlights, bookmarks, notes and saved thoughts. Pure helpers only: the same word in
// another case or with accents is one tag, shown in the spelling the reader uses most.
export const TAG_MAX = 64;
export const TAGS_PER_ITEM = 8;
export interface TagCount { tag: string; count: number }

const strip = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
// trimmed, single-spaced, no leading #, at most 64 characters
export const normTag = (s: string): string => s.trim().replace(/^#+/, "").replace(/\s+/g, " ").trim().slice(0, TAG_MAX).trim();
// what two spellings of one tag share
export const tagKey = (s: string): string => strip(normTag(s)).toLowerCase();

// Every tag in use with how many items carry it, most used first. `seed` adds suggested tags that nothing uses yet.
export function buildVocab(lists: Iterable<readonly string[] | undefined>, seed: readonly string[] = []): TagCount[] {
  const by = new Map<string, { spell: Map<string, number>; count: number }>();
  const add = (raw: string, n: number) => {
    const tag = normTag(raw), k = tagKey(raw); if (!k) return;
    const e = by.get(k) ?? by.set(k, { spell: new Map(), count: 0 }).get(k)!;
    e.count += n; e.spell.set(tag, (e.spell.get(tag) ?? 0) + Math.max(n, 0.001));
  };
  for (const s of seed) add(s, 0);
  for (const l of lists) { const once = new Set<string>(); for (const raw of l ?? []) { const k = tagKey(raw); if (k && !once.has(k)) { once.add(k); add(raw, 1); } } }
  return [...by.values()].map(e => ({ tag: [...e.spell.entries()].sort((a, b) => b[1] - a[1])[0][0], count: Math.round(e.count) }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}
// the spelling the vocabulary already uses for this tag, or the cleaned input when it is new
export function canon(raw: string, vocab: readonly TagCount[]): string {
  const k = tagKey(raw); return vocab.find(v => tagKey(v.tag) === k)?.tag ?? normTag(raw);
}
// vocabulary tags that start with, or contain, what is typed (starts first)
export function suggest(vocab: readonly TagCount[], q: string, limit = 6): TagCount[] {
  const k = tagKey(q); if (!k) return vocab.slice(0, limit);
  const starts = vocab.filter(v => tagKey(v.tag).startsWith(k)), has = vocab.filter(v => !tagKey(v.tag).startsWith(k) && tagKey(v.tag).includes(k));
  return [...starts, ...has].slice(0, limit);
}
// a clean list: normalised, unique by key, at most 8
export function cleanTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>(), out: string[] = [];
  for (const x of raw) { if (typeof x !== "string") continue; const t = normTag(x), k = tagKey(t); if (k && !seen.has(k)) { seen.add(k); out.push(t); } }
  return out.slice(0, TAGS_PER_ITEM);
}
export const hasTag = (list: readonly string[], tag: string): boolean => { const k = tagKey(tag); return !!k && list.some(x => tagKey(x) === k); };
// add the tag when absent, remove it when present (never more than 8)
export function toggled(list: readonly string[], tag: string): string[] {
  const k = tagKey(tag); if (!k) return [...list];
  return hasTag(list, tag) ? list.filter(x => tagKey(x) !== k) : cleanTags([...list, tag]);
}
