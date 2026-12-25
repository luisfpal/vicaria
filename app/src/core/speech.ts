// Reading aloud, the parts that need no browser: sentences of a block, and which installed voice to use first.

const MAX_CLAUSE = 300;
const CLAUSE_WORD = /[ \t]+(?=(?:and|but|or|nor|as|which|who|whom|whose|because|while|when|where|although|though|whereas|if|unless|until|since|so|than|that|y|pero|o|como|que|porque|cuando|donde|aunque|mientras|si)\b)/g; // the voices read up to ~300 characters well; only longer sentences are cut, at a clause

// Split very long sentences (>300 chars) at natural clause boundaries (semicolon, colon, comma) so the first
// spoken chunk starts immediately and cadence stays natural. Preserves exact character offsets.
// Every piece but the last is marked `cont`: the sentence goes on, so the player pauses as for a comma, not a stop.
function splitLong(text: string, start: number, end: number): Piece[] {
  const seg = text.slice(start, end);
  if (seg.length <= MAX_CLAUSE) return [{ start, end, text: seg }];
  const out: Piece[] = [];
  let cur = start;
  while (end - cur > MAX_CLAUSE) {
    const slice = text.slice(cur, cur + MAX_CLAUSE);
    // Prefer semicolon/colon, then comma, then the space before a conjunction or relative word (where a narrator
    // breathes: "...in exchange for his salary | and how much he will yield"), then any space, after 60 characters
    let cut = -1;
    for (const re of [/[;:][ \t]+/g, /,[ \t]+/g, CLAUSE_WORD, /[ \t]+/g]) {
      let m: RegExpExecArray | null;
      while ((m = re.exec(slice))) {
        const at = m.index + m[0].length;
        if (at >= 60) cut = at;
      }
      if (cut >= 60) break;
    }
    if (cut < 60) break;
    out.push({ start: cur, end: cur + cut, text: text.slice(cur, cur + cut), cont: true });
    cur += cut;
  }
  if (cur < end) out.push({ start: cur, end, text: text.slice(cur, end) });
  return out;
}

// The first thing said is synthesised whole before any sound, and synthesis time grows with its length (an Ask answer's
// 170-character opening took 2 s on a phone). So a long opening sentence starts at its first natural pause: a colon or
// semicolon after 12 characters, or a comma or clause word after 24, within the first 110. The rest follows while the
// opening plays; if the rest is long too it is split once more, so the voice never waits on the synthesiser.
// `minRest`: what must follow the cut (0 while an answer is still streaming in: the rest is on its way).
export function quickStart(sentence: string, minRest = 20): string[] {
  const cutAt = (t: string, min: number): number => {
    if (t.length <= 70) return -1;
    let best = -1;
    for (const [re, lo] of [[/[;:][ \t]+/g, Math.max(12, min)], [/,[ \t]+/g, Math.max(24, min)], [CLAUSE_WORD, Math.max(24, min)]] as const) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(t))) { const at = m.index + m[0].length; if (at >= lo && at <= 110 && t.length - at >= minRest) { if (best < 0 || at < best) best = at; break; } }
    }
    return best;
  };
  const a = cutAt(sentence, 12);
  if (a < 0) return [sentence];
  const head = sentence.slice(0, a).trimEnd(), rest = sentence.slice(a);
  const b = rest.length > 120 ? cutAt(rest, 40) : -1;
  return b < 0 ? [head, rest] : [head, rest.slice(0, b).trimEnd(), rest.slice(b)];
}

// A full stop that ends no sentence: a title before a name, an initial, "e.g.", "U.S.". The voice stopped after every
// "Mr." of a novel. A word that begins sentences after it ("in the U.S. He was") says that it did end one; a title never does.
const TITLE = /(?:^|[\s("'“‘«[\u2014])(?:Mrs?|Ms|Mx|Dr|Prof|Rev|Hon|Capt|Col|Gen|Lt|Sgt|Maj|Sen|Gov|Messrs|Mme|Mlle|Srta|Dra|Dña|Dott|cf|vs|viz|e\.g|i\.e)\.\s*$/;
const SHORTENED = /(?:^|[\s("'“‘«[\u2014])(?:Ste?|Sra?|Sig|Hr|et al|\p{Lu}|(?:\p{L}\.)+\p{L})\.\s*$/u;
const BEGINS = /^["'“‘«([]*(?:[¿¡]|(?!\p{Lu}\.)(?:The|An?|It|He|She|They|We|I|You|This|That|These|Those|There|In|On|At|But|And|So|Then|If|When|What|How|Why|As|For|My|His|Her|Its|Our|Their|No|Not|El|La|L[oa]s|Una?|En|Se|Pero|Y|Su|Al|Esta?|Il|Le|Les|Der|Die|Das|Er|Sie|Es)\b)/u;
const HOUR = /\b[ap]\.\s?m\.\s*$/i, ZONE = /^(?:[A-Z]{2,4}\b|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b)/; // "5 p.m. EST", and else "5 p.m." ends it
const MARK = /\b(?:an|plan|vitamin|type|grade|class|group|option|appendix|hepatitis|exhibit)\s\p{Lu}\.\s*$/iu, A_MARK = /\ba\s\p{Lu}\.\s*$/u; // "She got an A."; in Spanish "a J. Pérez" is a person
const goesOn = (was: string, next: string, lang: string) => TITLE.test(was)
  || SHORTENED.test(was) && !MARK.test(was) && !(lang.startsWith("en") && A_MARK.test(was)) && (HOUR.test(was) ? ZONE.test(next) : !BEGINS.test(next));

// Sentences of a text with their offsets. Very short pieces ("Mr.", "I.", a lone quote) join the next sentence,
// so the voice does not stop after them.
export interface Piece { start: number; end: number; text: string; cont?: boolean }
export function sentences(text: string, lang = "en"): Piece[] {
  const out: Piece[] = [];
  const Seg = (Intl as unknown as { Segmenter?: new (l: string, o: { granularity: string }) => { segment(t: string): Iterable<{ segment: string; index: number }> } }).Segmenter;
  const parts = Seg ? [...new Seg(lang, { granularity: "sentence" }).segment(text)].map(s => ({ start: s.index, end: s.index + s.segment.length }))
    : [...text.matchAll(/[^.!?]+[.!?]*["'”’)]*\s*/g)].map(m => ({ start: m.index!, end: m.index! + m[0].length }));
  let carry: number | null = null;
  for (const p of parts) {
    const start: number = carry ?? p.start; carry = null;
    // a short line of its own ("Discipline", "1. Trust") is a label to pause after, not an abbreviation to join
    if (text.slice(start, p.end).trim().length < 12 && !/\n\s*$/.test(text.slice(start, p.end)) && p !== parts[parts.length - 1]) { carry = start; continue; }
    if (p !== parts[parts.length - 1] && !/\n\s*$/.test(text.slice(start, p.end)) && goesOn(text.slice(start, p.end), text.slice(p.end), lang)) { carry = start; continue; }
    out.push(...splitLong(text, start, p.end));
  }
  if (carry != null) out.push(...splitLong(text, carry, text.length));
  return out.filter(s => /[\p{L}\p{N}]/u.test(s.text));
}

export interface VoiceInfo { name: string; lang: string; localService?: boolean; default?: boolean }
const GOOD = /natural|enhanced|premium|neural|siri|google|wavenet|online/i;
const BAD = /compact|espeak|robot|whisper|bells|bad news|zarvox|trinoids|novelty/i;
const NEUTRAL_ES = /^es-(419|us|mx)$/i;
const SPAIN_ES = /^es-es$/i;
const SPAIN_NAME = /\b(spain|españa|castilian|castellano)\b/i;

// Normalize the language tag passed to SpeechSynthesisUtterance: Spanish always defaults to neutral Latin American
// (es-MX / dubbed-movie neutral), never Spain Spanish (es-ES), even when an EPUB header tags itself "es-ES".
export function speechLang(lang: string): string {
  const norm = (lang || "en").toLowerCase().replace("_", "-");
  if (norm === "es" || SPAIN_ES.test(norm)) return "es-MX";
  return lang || "en";
}

// The installed voices for a language, best first: names that mark a high quality voice count most, then the
// book's own variant (en-GB for a British book), voices on the device (they work offline), the system default.
// For Spanish, only neutral dubbed-movie voices (es-419, es-US, es-MX) are offered whenever any are installed.
export function rankVoices<V extends VoiceInfo>(voices: V[], lang: string): V[] {
  const want = lang.toLowerCase().replace("_", "-"), base = want.slice(0, 2);
  let fit = voices.filter(v => v.lang.toLowerCase().replace("_", "-").slice(0, 2) === base);
  if (base === "es") {
    const neutral = fit.filter(v => {
      const vl = v.lang.toLowerCase().replace("_", "-");
      return NEUTRAL_ES.test(vl) && !SPAIN_NAME.test(v.name);
    });
    if (neutral.length) fit = neutral;
  }
  const score = (v: V) => {
    const vl = v.lang.toLowerCase().replace("_", "-");
    let s = (GOOD.test(v.name) ? 4 : 0) - (BAD.test(v.name) ? 6 : 0) + (v.localService ? 2 : 0) + (v.default ? 0.5 : 0);
    if (base === "es") {
      if (NEUTRAL_ES.test(vl)) s += 14;
      else if (SPAIN_ES.test(vl) || SPAIN_NAME.test(v.name)) s -= 12;
    } else if (vl === want) {
      s += 3;
    }
    return s;
  };
  return fit.map(v => [score(v), v] as const).sort((a, b) => b[0] - a[0]).map(([, v]) => v);
}

const LANG_STOPWORDS: Record<string, Set<string>> = {
  en: new Set(["the", "and", "that", "with", "this", "from", "have", "they", "would", "there", "which", "their", "about", "what", "when", "your", "into", "more", "of", "to", "in", "is", "it", "for", "on", "are", "was", "be", "you", "not"]),
  es: new Set(["que", "los", "las", "para", "con", "una", "por", "como", "pero", "sus", "este", "esta", "cuando", "todo", "donde", "entre", "desde", "tiene", "puede", "solo", "el", "la", "de", "del", "es", "en", "un", "al", "sin", "mas", "muy", "tambien", "si", "claro", "sobre", "esto", "eso", "dime", "hola", "gracias", "quiero", "puedo", "cual", "quien", "aqui", "bueno", "creo", "mejor", "ahora"]),
  fr: new Set(["les", "des", "une", "que", "pour", "dans", "avec", "sur", "pas", "plus", "vous", "nous", "mais", "cette", "comme", "tout", "sont", "leur", "etre", "le", "la", "de", "du", "et", "est", "au", "ne", "qui", "par"]),
  de: new Set(["der", "die", "das", "und", "den", "von", "mit", "sich", "des", "auf", "fur", "ist", "nicht", "ein", "eine", "auch", "als", "werden", "oder", "aber", "zu", "im", "am", "er", "sie", "wir", "aus", "dem", "bei"]),
  pt: new Set(["que", "com", "uma", "para", "por", "mais", "como", "mas", "dos", "das", "isso", "este", "esta", "voce", "quando", "muito", "sobre", "tambem", "entre", "em", "um", "os", "as", "ao", "ou", "nao", "seu", "sua", "do", "da"]),
  it: new Set(["che", "non", "per", "una", "con", "del", "della", "sono", "come", "anche", "piu", "questo", "questa", "tutto", "nella", "dalla", "essere", "suoi", "il", "lo", "la", "di", "da", "in", "su", "un", "gli", "nel", "dei"]),
};

// Lightweight language detector so narration speaks in the language the text is actually written in
// (e.g. a Spanish lesson inside an English UI, or an English essay after switching back from Spanish,
// or switching languages sentence-by-sentence inside a bilingual conversation).
export function detectTextLang(text: string, fallback = "en"): string {
  const baseFallback = (fallback || "en").toLowerCase().slice(0, 2) || "en";
  const s = (text || "").trim();
  if (s.length < 4) return baseFallback;
  if (/[\u3040-\u30ff]/.test(s)) return "ja";
  if (/[\uac00-\ud7af]/.test(s)) return "ko";
  if (/[\u4e00-\u9fff]/.test(s)) return "zh";
  if (/[\u0600-\u06ff]/.test(s)) return "ar";
  if (/[\u0400-\u04ff]/.test(s)) return "ru";
  if (/[\u0370-\u03ff]/.test(s)) return "el";
  if (/[\u0900-\u097f]/.test(s)) return "hi";
  if (/[¿¡ñ]/i.test(s) && s.length < 18) return "es";
  if (s.length < 14) return baseFallback;

  const words = s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").match(/[a-z]{2,}/g) || [];
  if (words.length < 3) return baseFallback;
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
  const threshold = words.length < 6 ? 2 : 3;
  return bestScore >= threshold ? best : baseFallback;
}
