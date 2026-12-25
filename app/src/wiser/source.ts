// What the features may draw from, built from the folded marks and the library: the reader's highlights and notes
// (clipped, newest 3,000) and, per book, its tags and its cluster in the Ideas graph. Runs in the books worker.
import type { Mark } from "../core/marks";
import type { LibraryBook } from "../core/read";
import { wholeWords } from "../core/whole-words";
import { bookStats, ideaBooks, graphOf } from "../core/ideas";
import { withoutNoteMarks } from "./note-marks";
import type { Source } from "./pick";

export const MAX_ITEMS_KEPT = 3000;
const clip = (s: string, n: number) => s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…";
// a mark made before highlights kept whole words is shown with them: the page's text around it was saved with it
export function whole(at: { exact: string; prefix?: string; suffix?: string }): string {
  const before = at.prefix || "", s = before + at.exact + (at.suffix || "");
  const [from, to] = wholeWords(s, before.length, before.length + at.exact.length);
  return s.slice(from, to);
}
export function sourceOf(marks: Mark[], lib: LibraryBook[]): Source {
  const by = new Map(lib.map(b => [b.id, b])), live = marks.filter(m => !m.gone && by.has(m.book));
  const items = live.filter(m => m.at && ((m.at.exact && (m.color || m.note)) || m.note)).map(m => {
    const b = by.get(m.book)!, quote = m.at!.exact ? whole(m.at!) : "";
    return { id: m.id, book: m.book, title: b.title, author: b.author, text: clip(withoutNoteMarks((quote || m.note || "").replace(/\s+/g, " ").trim()), 400), note: quote ? clip((m.note || "").replace(/\s+/g, " ").trim(), 300) : "", tags: m.tags.slice(0, 6), made: m.made, at: { s: m.at!.section, b: m.at!.block } };
  }).filter(c => c.text).sort((a, b) => b.made - a.made || (a.id < b.id ? -1 : 1)).slice(0, MAX_ITEMS_KEPT);
  const ib = ideaBooks(lib, bookStats(marks)), g = graphOf(ib);
  return { items, books: ib.map((b, i) => ({ id: b.id, title: b.title, author: b.author, tags: b.tags, marks: b.marks, cluster: g.cluster[i] ?? 0 })) };
}
