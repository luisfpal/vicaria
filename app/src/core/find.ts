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
