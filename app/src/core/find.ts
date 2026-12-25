// Search inside a book matches where a word starts, as Kindle and Apple Books do: "anger" finds "anger", "angered"
// and "angers", not "stranger" or "danger" (it found those first, 4 of the first 6 hits). A needle that itself starts
// inside a word ("'s") is matched anywhere, and so is text in scripts written without spaces (Chinese, Japanese, Thai).
const WORD = /[\p{L}\p{N}]/u;
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
export function wordHits(text: string, needle: string): number[] {
  const first = needle[0] ?? "", out: number[] = [], anywhere = !WORD.test(first) || UNSPACED.test(first);
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + needle.length)) {
    if (anywhere || i === 0 || !WORD.test(text[i - 1])) out.push(i);
  }
  return out;
}

// Without case, accents and the printer's quotes, which nobody types. The letters are put together again: taken apart, Japanese and Korean text is longer than it
// was, and every place in it lies too far on
export const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u00a0\u2000-\u200a\u202f]/g, " ").toLowerCase();
// Where the needle stands in the text as it is written, which may hold an accent as a sign of its own
export function placesOf(text: string, needle: string): { at: number; end: number }[] {
  const whole = fold(text), n = fold(needle); if (!n) return [];
  if (whole.length === text.length) return wordHits(whole, n).map(at => ({ at, end: at + n.length }));
  let folded = ""; const from: number[] = [];
  for (const m of text.matchAll(/[^\p{M}]\p{M}*|\p{M}+/gu)) { const f = fold(m[0]); for (let k = 0; k < f.length; k++) from.push(m.index); folded += f; }
  from.push(text.length);
  return wordHits(folded, n).map(at => ({ at: from[at], end: from[at + n.length] }));
}
