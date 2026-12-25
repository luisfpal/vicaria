// A highlight is made of whole words. A mouse or a finger lets go in the middle of one, and the piece then reads
// "ercome all passion for boys" wherever it is shown again: Marks, Places, today's thought, a share card.
// Letters join letters and digits join digits, so a note's number glued to a word ("evil24") is not pulled in. Scripts
// written without spaces have no edge to look for: what was selected stays.
const LETTER = /[\p{L}\p{M}\u00AD]/u, DIGIT = /\p{N}/u, UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const kind = (c: string | undefined) => !c || UNSPACED.test(c) ? 0 : LETTER.test(c) || /[\uD800-\uDFFF]/.test(c) ? 1 : DIGIT.test(c) ? 2 : 0;
// one word across i: two letters, two digits, or the apostrophe of "don't" with a letter on each side
const inside = (s: string, i: number) => {
  const a = kind(s[i - 1]), b = kind(s[i]);
  if (a && b) return a === b;
  return /['’]/.test(s[i] ?? "") ? a === 1 && kind(s[i + 1]) === 1 : /['’]/.test(s[i - 1] ?? "") ? b === 1 && kind(s[i - 2]) === 1 : false;
};

// The edges [from, to) of a selection in s, without the spaces around it and with its first and last word whole.
export function wholeWords(s: string, from: number, to: number): [number, number] {
  while (from < to && /\s/.test(s[from])) from++;
  while (to > from && /\s/.test(s[to - 1])) to--;
  if (from >= to) return [from, to];
  while (from > 0 && inside(s, from)) from--;
  while (to < s.length && inside(s, to)) to++;
  return [from, to];
}
