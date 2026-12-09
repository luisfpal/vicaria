// Read along: the reader reads a sentence aloud, the app listens and says which words it heard. After CMU's Project
// LISTEN Reading Tutor (Mostow), which followed children reading real text and helped with the words they stumbled
// on. Pure: the words expected, the words a recognizer heard, and the alignment between them (word-level edit
// distance, with folding so "Don't" matches "dont" and "1984" matches "nineteen eighty-four" is left to the
// recognizer's own spelling of numbers: numbers count as read when the recognizer wrote any number there).

import { normalizeForSpeech } from "./tts-normalize";

export type WordState = "read" | "missed";
export interface ReadWord { word: string; start: number; end: number; state: WordState }
export interface ReadResult { words: ReadWord[]; accuracy: number; firstMissed: number }

const fold = (w: string) => w.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const isNum = (w: string) => /\d/.test(w);

// the words of a sentence with their offsets in it
export function wordsOf(text: string): { word: string; start: number; end: number }[] {
  return [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’]*/gu)].map(m => ({ word: m[0], start: m.index!, end: m.index! + m[0].length }));
}

// a recognizer's word matches an expected one when they fold to the same letters, when one is a number and the
// other a number word or number, or when a long word is off by one letter (accents, a dropped plural s)
function same(expected: string, heard: string): boolean {
  const a = fold(expected), b = fold(heard);
  if (!a) return true;
  if (a === b) return true;
  if (isNum(expected) && (isNum(heard) || /^(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand|nineteen|eighteen|seventeen|sixteen|fifteen|fourteen|thirteen|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|cien|mil)/.test(b))) return true;
  if (a.length >= 5 && Math.abs(a.length - b.length) <= 1) { let d = 0; for (let i = 0, j = 0; i < a.length && j < b.length; i++, j++) if (a[i] !== b[j]) { d++; if (a.length > b.length) j--; else if (b.length > a.length) i--; } return d <= 1; }
  return false;
}

// align expected words with heard words (minimum edits); an expected word is read when it is matched
// Recognizers write what they hear the way a typist would ("$1.87" for "one dollar and eighty-seven cents"): the
// heard text is spelled out as speech first, so it meets the sentence in words.
export function alignReading(sentence: string, heard: string, lang = "en"): ReadResult {
  const exp = wordsOf(sentence), got = wordsOf(normalizeForSpeech(heard, lang)).map(w => w.word);
  const n = exp.length, m = got.length;
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (same(exp[i - 1].word, got[j - 1]) ? 0 : 1));
  const state: WordState[] = new Array(n).fill("missed");
  for (let i = n, j = m; i > 0 && j > 0;) {
    if (d[i][j] === d[i - 1][j - 1] + (same(exp[i - 1].word, got[j - 1]) ? 0 : 1)) { if (same(exp[i - 1].word, got[j - 1])) state[i - 1] = "read"; i--; j--; }
    else if (d[i][j] === d[i - 1][j] + 1) i--;
    else j--;
  }
  const words = exp.map((w, i) => ({ ...w, state: state[i] }));
  const read = words.filter(w => w.state === "read").length;
  return { words, accuracy: n ? read / n : 1, firstMissed: words.findIndex(w => w.state === "missed") };
}
