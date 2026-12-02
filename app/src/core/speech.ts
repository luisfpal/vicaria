// Reading aloud, the parts that need no browser: sentences of a block, and which installed voice to use first.

const MAX_CLAUSE = 180;

// Split very long sentences (>180 chars) at natural clause boundaries (semicolon, colon, comma) so the first
// spoken chunk starts immediately and cadence stays natural. Preserves exact character offsets.
function splitLong(text: string, start: number, end: number): { start: number; end: number; text: string }[] {
  const seg = text.slice(start, end);
  if (seg.length <= MAX_CLAUSE) return [{ start, end, text: seg }];
  const out: { start: number; end: number; text: string }[] = [];
  let cur = start;
  while (end - cur > MAX_CLAUSE) {
    const slice = text.slice(cur, cur + MAX_CLAUSE);
    // Prefer semicolon/colon, then comma, then space after at least 60 chars
    let cut = -1;
    for (const re of [/[;:][ \t]+/g, /,[ \t]+/g, /[ \t]+/g]) {
      let m: RegExpExecArray | null;
      while ((m = re.exec(slice))) {
        const at = m.index + m[0].length;
        if (at >= 60) cut = at;
      }
      if (cut >= 60) break;
    }
    if (cut < 60) break;
    out.push({ start: cur, end: cur + cut, text: text.slice(cur, cur + cut) });
    cur += cut;
  }
  if (cur < end) out.push({ start: cur, end, text: text.slice(cur, end) });
  return out;
}

// Sentences of a text with their offsets. Very short pieces ("Mr.", "I.", a lone quote) join the next sentence,
// so the voice does not stop after them.
export function sentences(text: string, lang = "en"): { start: number; end: number; text: string }[] {
  const out: { start: number; end: number; text: string }[] = [];
  const Seg = (Intl as unknown as { Segmenter?: new (l: string, o: { granularity: string }) => { segment(t: string): Iterable<{ segment: string; index: number }> } }).Segmenter;
  const parts = Seg ? [...new Seg(lang, { granularity: "sentence" }).segment(text)].map(s => ({ start: s.index, end: s.index + s.segment.length }))
    : [...text.matchAll(/[^.!?]+[.!?]*["'”’)]*\s*/g)].map(m => ({ start: m.index!, end: m.index! + m[0].length }));
  let carry: number | null = null;
  for (const p of parts) {
    const start: number = carry ?? p.start; carry = null;
    if (text.slice(start, p.end).trim().length < 12 && p !== parts[parts.length - 1]) { carry = start; continue; }
    out.push(...splitLong(text, start, p.end));
  }
  if (carry != null) out.push(...splitLong(text, carry, text.length));
  return out.filter(s => /[\p{L}\p{N}]/u.test(s.text));
}

export interface VoiceInfo { name: string; lang: string; localService?: boolean; default?: boolean }
const GOOD = /natural|enhanced|premium|neural|siri|google|wavenet|online/i;
const BAD = /compact|espeak|robot|whisper|bells|bad news|zarvox|trinoids|novelty/i;
// The installed voices for a language, best first: names that mark a high quality voice count most, then the
// book's own variant (en-GB for a British book), voices on the device (they work offline), the system default.
export function rankVoices<V extends VoiceInfo>(voices: V[], lang: string): V[] {
  const want = lang.toLowerCase().replace("_", "-"), base = want.slice(0, 2);
  const fit = voices.filter(v => v.lang.toLowerCase().replace("_", "-").slice(0, 2) === base);
  const score = (v: V) => (v.lang.toLowerCase().replace("_", "-") === want ? 3 : 0) + (GOOD.test(v.name) ? 4 : 0) - (BAD.test(v.name) ? 6 : 0) + (v.localService ? 2 : 0) + (v.default ? 0.5 : 0);
  return fit.map(v => [score(v), v] as const).sort((a, b) => b[0] - a[0]).map(([, v]) => v);
}

const LANG_STOPWORDS: Record<string, Set<string>> = {
  en: new Set(["the", "and", "that", "with", "this", "from", "have", "they", "would", "there", "which", "their", "about", "what", "when", "your", "into", "more", "of", "to", "in", "is", "it", "for", "on", "are", "was", "be", "you", "not"]),
  es: new Set(["que", "los", "las", "para", "con", "una", "por", "como", "pero", "sus", "este", "esta", "cuando", "todo", "donde", "entre", "desde", "tiene", "puede", "solo", "el", "la", "de", "del", "es", "en", "un", "al", "sin", "mas", "muy", "tambien"]),
  fr: new Set(["les", "des", "une", "que", "pour", "dans", "avec", "sur", "pas", "plus", "vous", "nous", "mais", "cette", "comme", "tout", "sont", "leur", "etre", "le", "la", "de", "du", "et", "est", "au", "ne", "qui", "par"]),
  de: new Set(["der", "die", "das", "und", "den", "von", "mit", "sich", "des", "auf", "fur", "ist", "nicht", "ein", "eine", "auch", "als", "werden", "oder", "aber", "zu", "im", "am", "er", "sie", "wir", "aus", "dem", "bei"]),
  pt: new Set(["que", "com", "uma", "para", "por", "mais", "como", "mas", "dos", "das", "isso", "este", "esta", "voce", "quando", "muito", "sobre", "tambem", "entre", "em", "um", "os", "as", "ao", "ou", "nao", "seu", "sua", "do", "da"]),
  it: new Set(["che", "non", "per", "una", "con", "del", "della", "sono", "come", "anche", "piu", "questo", "questa", "tutto", "nella", "dalla", "essere", "suoi", "il", "lo", "la", "di", "da", "in", "su", "un", "gli", "nel", "dei"]),
};

// Lightweight language detector so narration speaks in the language the text is actually written in
// (e.g. a Spanish lesson inside an English UI, or an English essay after switching back from Spanish).
export function detectTextLang(text: string, fallback = "en"): string {
  const baseFallback = (fallback || "en").toLowerCase().slice(0, 2) || "en";
  const s = (text || "").trim();
  if (s.length < 18) return baseFallback;
  if (/[\u3040-\u30ff]/.test(s)) return "ja";
  if (/[\uac00-\ud7af]/.test(s)) return "ko";
  if (/[\u4e00-\u9fff]/.test(s)) return "zh";
  if (/[\u0600-\u06ff]/.test(s)) return "ar";
  if (/[\u0400-\u04ff]/.test(s)) return "ru";
  if (/[\u0370-\u03ff]/.test(s)) return "el";
  if (/[\u0900-\u097f]/.test(s)) return "hi";

  const words = s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").match(/[a-z]{2,}/g) || [];
  if (words.length < 5) return baseFallback;
  const scores: Record<string, number> = { en: 0, es: 0, fr: 0, de: 0, pt: 0, it: 0 };
  for (const w of words.slice(0, 120)) {
    for (const code of Object.keys(LANG_STOPWORDS)) {
      if (LANG_STOPWORDS[code].has(w)) scores[code]++;
    }
  }
  // Unambiguous punctuation/diacritics boost
  if (/[¿¡ñ]/i.test(s)) scores.es += 4;
  if (/[ßäöü]/i.test(s)) scores.de += 4;
  if (/[ãõç]/i.test(s)) scores.pt += 3;
  if (/[œæ]/i.test(s)) scores.fr += 3;

  let best = baseFallback;
  let bestScore = scores[baseFallback] ?? 0;
  for (const [code, sc] of Object.entries(scores)) {
    if (sc > bestScore) { bestScore = sc; best = code; }
  }
  return bestScore >= 3 ? best : baseFallback;
}
