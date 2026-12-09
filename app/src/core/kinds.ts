// What an item of the library is: a book, an article, a PDF, a video's or an episode's transcript, a post. Every
// screen names items through here, so a library of 40 books and 5 articles is never "45 books" (Ideas said so until
// 2026-12-08), and a label is never English in a Spanish interface.
import type { ContentKind } from "./types";
import { t, type Key } from "./i18n";

export const KINDS: ContentKind[] = ["book", "article", "pdf", "video", "podcast", "post"];
export const kindOf = (b: { kind?: ContentKind; format?: string }): ContentKind => b.kind ?? (b.format === "pdf" ? "pdf" : "book");

// the kinds present, most first (ties in KINDS order), with how many of each
export function kindCounts(bs: { kind?: ContentKind; format?: string }[]): [ContentKind, number][] {
  const c = new Map<ContentKind, number>();
  for (const b of bs) { const k = kindOf(b); c.set(k, (c.get(k) ?? 0) + 1); }
  return [...c].sort((x, y) => y[1] - x[1] || KINDS.indexOf(x[0]) - KINDS.indexOf(y[0]));
}
const count = (k: ContentKind, n: number) => t(`kind.n.${k}` as Key, { n });
// "45 books", "40 books and 5 articles", "52 items"
export function howMany(bs: { kind?: ContentKind; format?: string }[]): string {
  const c = kindCounts(bs);
  if (c.length <= 1) return count(c[0]?.[0] ?? "book", bs.length);
  if (c.length === 2) return t("kind.two", { a: count(...c[0]), b: count(...c[1]) });
  return t("kind.n.item", { n: bs.length });
}
// "Article", "Video"; plural for a filter: "Articles"
export const kindName = (k: ContentKind) => t("kind.one", { k });
export const kindNames = (k: ContentKind) => t("kind.many", { k });
