// What a neural voice is given to say. Supertonic (and most small neural voices) read characters, not meaning: "1984",
// "Book II", "Dr.", "25%", "$3.50" or "[12]" come out spelled, skipped or garbled. Real TTS systems put a text
// normalisation front end before the voice (NeMo TN, Kokoro's misaki); this is that front end for English and Spanish,
// plus language-neutral clean-up for the other languages. Pure and synchronous: it runs on every sentence.

type L = "en" | "es" | "other";
const langOf = (lang: string): L => { const b = (lang || "en").toLowerCase().slice(0, 2); return b === "en" || b === "es" ? b : "other"; };

// ---- numbers to words ----
const EN_ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
function enBelow1000(n: number): string {
  const h = Math.floor(n / 100), r = n % 100, out: string[] = [];
  if (h) out.push(`${EN_ONES[h]} hundred`);
  if (r) out.push(r < 20 ? EN_ONES[r] : EN_TENS[Math.floor(r / 10)] + (r % 10 ? `-${EN_ONES[r % 10]}` : ""));
  return out.join(" ");
}
export function enCardinal(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  if (n < 0) return `minus ${enCardinal(-n)}`;
  if (n === 0) return "zero";
  const scales = ["", " thousand", " million", " billion", " trillion"], parts: string[] = [];
  let i = 0;
  while (n > 0 && i < scales.length) { const c = n % 1000; if (c) parts.unshift(enBelow1000(c) + scales[i]); n = Math.floor(n / 1000); i++; }
  return parts.join(" ");
}
const EN_ORD_IRREG: Record<string, string> = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };
export function enOrdinal(n: number): string {
  const w = enCardinal(n), m = /([a-z]+)$/.exec(w)!, last = m[1];
  const ord = EN_ORD_IRREG[last] ?? (last.endsWith("y") ? last.slice(0, -1) + "ieth" : last + "th");
  return w.slice(0, m.index) + ord;
}
// 1984 -> nineteen eighty-four, 2005 -> two thousand five, 1900 -> nineteen hundred
export function enYear(n: number): string {
  if (n >= 2000 && n < 2010) return enCardinal(n);
  const hi = Math.floor(n / 100), lo = n % 100;
  if (lo === 0) return `${enCardinal(hi)} hundred`;
  return `${enCardinal(hi)} ${lo < 10 ? `oh ${EN_ONES[lo]}` : enCardinal(lo)}`;
}

const ES_UNITS = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"];
const ES_TENS = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
const ES_HUNDREDS = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];
function esBelow1000(n: number): string {
  if (n === 100) return "cien";
  const h = Math.floor(n / 100), r = n % 100, out: string[] = [];
  if (h) out.push(ES_HUNDREDS[h]);
  if (r) out.push(r < 30 ? ES_UNITS[r] : ES_TENS[Math.floor(r / 10)] + (r % 10 ? ` y ${ES_UNITS[r % 10]}` : ""));
  return out.join(" ");
}
export function esCardinal(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  if (n < 0) return `menos ${esCardinal(-n)}`;
  if (n === 0) return "cero";
  const millions = Math.floor(n / 1e6), thousands = Math.floor((n % 1e6) / 1000), rest = n % 1000, out: string[] = [];
  if (millions) out.push(millions === 1 ? "un millón" : `${esCardinal(millions).replace(/uno$/, "un")} millones`);
  if (thousands) out.push(thousands === 1 ? "mil" : `${esBelow1000(thousands).replace(/uno$/, "un")} mil`);
  if (rest) out.push(esBelow1000(rest));
  return out.join(" ");
}
const ES_ORD = ["", "primero", "segundo", "tercero", "cuarto", "quinto", "sexto", "séptimo", "octavo", "noveno", "décimo", "undécimo", "duodécimo"];
export function esOrdinal(n: number, fem = false): string {
  const w = n < ES_ORD.length ? ES_ORD[n] : esCardinal(n);
  return fem && n < ES_ORD.length ? w.replace(/o$/, "a") : w;
}

const card = (l: L, n: number) => (l === "es" ? esCardinal(n) : enCardinal(n));

// ---- Roman numerals ----
const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
export function fromRoman(s: string): number | null {
  if (!/^[IVXLCDM]+$/.test(s)) return null;
  let total = 0;
  for (let i = 0; i < s.length; i++) { const v = ROMAN[s[i]], nx = ROMAN[s[i + 1]] ?? 0; total += v < nx ? -v : v; }
  // reject non-canonical forms ("IIII", "VX"): only numerals that round-trip are numbers
  return toRoman(total) === s ? total : null;
}
function toRoman(n: number): string {
  const t: [number, string][] = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let out = ""; for (const [v, r] of t) while (n >= v) { out += r; n -= v; } return out;
}
const HEAD_EN = "Book|Chapter|Part|Volume|Vol\\.|Act|Scene|Canto|Section|Letter|Lecture|Psalm|Article|Appendix";
const HEAD_ES = "Libro|Capítulo|Parte|Tomo|Volumen|Acto|Escena|Canto|Sección|Carta|Lección|Artículo|Apéndice";

// ---- abbreviations ----
const ABBR_EN: [RegExp, string][] = [
  [/\bMr\./g, "Mister"], [/\bMrs\./g, "Missus"], [/\bMs\./g, "Miz"], [/\bDr\./g, "Doctor"], [/\bProf\./g, "Professor"],
  [/\bSt\.(?=\s+[A-Z])/g, "Saint"], [/\bJr\./g, "Junior"], [/\bSr\./g, "Senior"], [/\bvs\.?(?=\s)/g, "versus"],
  [/\be\.g\.,?/gi, "for example,"], [/\bi\.e\.,?/gi, "that is,"], [/\betc\./g, "et cetera."], [/\bcf\./g, "compare"],
  [/\bpp\.\s*(?=\d)/g, "pages "], [/\bp\.\s*(?=\d)/g, "page "], [/\bch\.\s*(?=\d)/gi, "chapter "], [/\bvol\.\s*(?=\d)/gi, "volume "],
  [/\bno\.\s*(?=\d)/gi, "number "], [/\bfig\.\s*(?=\d)/gi, "figure "], [/\bapprox\./gi, "approximately"], [/\bed\.(?=\s)/g, "edition"],
];
const ABBR_ES: [RegExp, string][] = [
  [/\bSr\./g, "señor"], [/\bSra\./g, "señora"], [/\bSrta\./g, "señorita"], [/\bDr\./g, "doctor"], [/\bDra\./g, "doctora"],
  [/\bD\.(?=\s+[A-Z])/g, "don"], [/\bDña\./g, "doña"], [/\bUd\./g, "usted"], [/\bUds\./g, "ustedes"], [/\bpág\.\s*(?=\d)/gi, "página "],
  [/\bcap\.\s*(?=\d)/gi, "capítulo "], [/\bp\.\s*ej\.,?/gi, "por ejemplo,"], [/\bes decir\b/g, "es decir"], [/\betc\./g, "etcétera."],
  [/\bnúm\.\s*(?=\d)/gi, "número "], [/\bn\.º\s*(?=\d)/gi, "número "], [/\bvol\.\s*(?=\d)/gi, "volumen "], [/\baprox\./gi, "aproximadamente"],
];

// ---- signs and Greek letters: the voice skips most of the first, and reads the second as sounds ----
const SIGNS: [string, string, string][] = [ // the signs, in English, in Spanish
  ["=", "equals", "igual a"], ["≠", "is not equal to", "distinto de"], ["≈≃≅", "is about", "aproximadamente"], ["≡≜", "is defined as", "se define como"],
  ["≪", "is less than", "menor que"], ["≫", "is greater than", "mayor que"], ["≤⩽≦", "is at most", "menor o igual que"], ["≥⩾≧", "is at least", "mayor o igual que"],
  ["+", "plus", "más"], ["−", "minus", "menos"], ["±", "plus or minus", "más o menos"], ["×⋅", "times", "por"], ["÷", "divided by", "entre"],
  ["∈", "in", "en"], ["∉", "not in", "no en"], ["∼", "follows", "sigue"], ["∝", "is proportional to", "proporcional a"], ["∞", "infinity", "infinito"],
  ["∑", "the sum", "la suma"], ["∏", "the product", "el producto"], ["∫", "the integral", "la integral"], ["∂", "partial", "parcial"], ["∇", "nabla", "nabla"], ["√", "the square root of", "la raíz cuadrada de"],
];
const SIGN = new Map(SIGNS.flatMap(([signs, en, es]) => [...signs].map(c => [c, { en, es }] as const)));
const GREEK = {
  en: "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma sigma tau upsilon phi chi psi omega".split(" "),
  es: "alfa beta gamma delta épsilon dseta eta zeta iota kappa lambda mu nu xi ómicron pi ro sigma sigma tau ípsilon fi ji psi omega".split(" "),
};
// = + and − only between spaces (code and addresses hold them too), − also before a number; a Greek letter only alone or
// with one index ("αt", "θ1"), so that Greek words stay words
function sayMath(s: string, l: "en" | "es"): string {
  return s
    .replace(/(?<=^|\s)[=+−](?=\s|$)|−(?=\d)|[≠≈≃≅≡≜≪≫≤⩽≦≥⩾≧±×⋅÷∈∉∼∝∞∑∏∫∂∇√]/gu, c => ` ${SIGN.get(c)![l]} `)
    .replace(/(?<!\p{L})[α-ωΑ-Ωϑϕϵϱϖϰ](?=[a-zA-Z0-9]?(?!\p{L}))/gu, c => ` ${GREEK[l][c.normalize("NFKC").toLowerCase().charCodeAt(0) - 0x3b1] ?? c} `)
    .replace(/([(\["“])\s+/g, "$1");
}

const parseNum = (s: string, l: L): number => {
  // 1,234.5 (en) or 1.234,5 (es); a lone separator before exactly three digits is a thousands mark
  const t = l === "es" ? s.replace(/\.(?=\d{3}\b)/g, "").replace(",", ".") : s.replace(/,(?=\d{3}\b)/g, "");
  return Number(t);
};
function decimal(l: L, s: string): string {
  const sep = l === "es" ? "," : ".";
  const [a, b] = s.split(sep);
  const whole = card(l, parseNum(a, l));
  if (b === undefined) return whole;
  const digits = [...b].map(d => card(l, +d)).join(" ");
  return `${whole} ${l === "es" ? "coma" : "point"} ${digits}`;
}

export function normalizeForSpeech(text: string, lang = "en"): string {
  const l = langOf(lang);
  let s = text;
  // things a listener never wants read: links, mail addresses, note markers, stray symbols
  s = s.replace(/https?:\/\/\S+|www\.\S+/gi, " ").replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, " ");
  s = s.replace(/\[\s*\d{1,3}(?:\s*[,\u2013-]\s*\d{1,3})*\s*\]|[¹²³⁰-⁹]+/g, "");
  s = s.replace(/(?<=\s)[<>](?=\s)/g, c => c === "<" ? "≪" : "≫"); // between spaces it compares; elsewhere it is a stray mark
  s = s.replace(/[*_#~^|<>{}\\]/g, " ").replace(/[↗→←↑↓•·]/g, " ");
  s = s.replace(/(\d)\s?[\u2013\u2014]\s?(\d)/g, "$1-$2").replace(/\s*[\u2014\u2013]\s*|\s+-\s+/g, ", ").replace(/\u2026|\.{3,}/g, "...");
  if (l === "other") return s.replace(/\s+/g, " ").trim();

  // an all-caps sentence (a heading, a title page) is read in sentence case; Roman numerals and "I" keep their case
  s = s.split(/(?<=[.!?:])\s+/).map(seg => {
    const letters = seg.replace(/[^\p{L}]/gu, "");
    if (letters.length < 6 || letters.replace(/[^\p{Lu}]/gu, "").length / letters.length < 0.8) return seg;
    const low = seg.replace(/\p{L}+/gu, w => (w === "I" || (w.length > 1 && fromRoman(w)) ? w : w.toLowerCase()));
    return low.replace(/^\P{L}*\p{L}/u, c => c.toUpperCase());
  }).join(" ");
  for (const [re, w] of l === "es" ? ABBR_ES : ABBR_EN) s = s.replace(re, w);

  // headings and titles with Roman numerals: "Book II" -> "Book two", "Chapter XIV." -> "Chapter fourteen."
  const heads = l === "es" ? HEAD_ES : HEAD_EN;
  s = s.replace(new RegExp(`\\b(${heads})\\s+([IVXLCDM]+)\\b`, "gi"), (m, h: string, r: string) => { const n = fromRoman(r); return n ? `${h} ${card(l, n)}` : m; });
  // regnal numbers after a capitalised name: "Henry VIII" -> "Henry the Eighth", "Felipe II" -> "Felipe segundo"
  s = s.replace(/\b([A-ZÁÉÍÓÚ][a-záéíóúñ]{2,})\s+([IVX]{2,5}|[VX])\b(?!\.\s*[a-z])/g, (m, name: string, r: string) => {
    const n = fromRoman(r); if (!n || n > 30) return m;
    if (/^(War|Guerra|Mundial)$/.test(name)) return `${name} ${card(l, n)}`; // World War II: "two", not "the Second"
    return l === "es" ? `${name} ${n <= 10 ? esOrdinal(n) : esCardinal(n)}` : `${name} the ${enOrdinal(n).replace(/^./, c => c.toUpperCase())}`;
  });
  // a heading that is only a Roman numeral ("II", "XIV.")
  s = s.replace(/^\s*([IVXLCDM]{1,7})\.?\s*$/, (m, r: string) => { const n = fromRoman(r); return n ? card(l, n) : m; });

  // money and percentages
  s = s.replace(/([$€£])\s?(\d(?:[\d.,]*\d)?)(\s?(?:million|billion|millones|mil millones))?/g, (_m, cur: string, num: string, scale: string | undefined) => {
    const cents = l === "es" ? /^(\d[\d.]*),(\d{2})$/.exec(num) : /^(\d[\d,]*)\.(\d{2})$/.exec(num);
    // one dollar, one euro: the singular when the whole amount is one ("$1.87" was "one dollars")
    const one = !scale && parseNum(cents ? cents[1] : num, l) === 1;
    const unit = l === "es" ? (one ? { $: "dólar", "€": "euro", "£": "libra" } : { $: "dólares", "€": "euros", "£": "libras" })[cur]! : (one ? { $: "dollar", "€": "euro", "£": "pound" } : { $: "dollars", "€": "euros", "£": "pounds" })[cur]!;
    if (cents && !scale) {
      const whole = card(l, parseNum(cents[1], l)), c = +cents[2];
      return c ? `${whole} ${unit} ${l === "es" ? "con" : "and"} ${card(l, c)} ${l === "es" ? "centavos" : "cents"}` : `${whole} ${unit}`;
    }
    return `${decimal(l, num)}${scale ?? ""} ${unit}`;
  });
  s = s.replace(/(\d(?:[\d.,]*\d)?)\s?%/g, (_m, num: string) => `${decimal(l, num)} ${l === "es" ? "por ciento" : "percent"}`);
  // ordinals: 1st 2nd 3rd 21st; 1.º 2.ª 3º
  if (l === "en") s = s.replace(/\b(\d+)(st|nd|rd|th)\b/gi, (_m, n: string) => enOrdinal(+n));
  else s = s.replace(/\b(\d+)\.?\s?([ºª°])(?=\s|$|[,.;:])/g, (_m, n: string, g: string) => esOrdinal(+n, g === "ª"));
  // ranges of years and pages: 1914-1918 -> 1914 to 1918
  s = s.replace(/\b(\d{1,4})\s?[-\u2013]\s?(\d{1,4})\b/g, (_m, a: string, b: string) => `${a} ${l === "es" ? "a" : "to"} ${b}`);
  // times: 10:30
  s = s.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (_m, h: string, m: string) => `${card(l, +h)} ${+m === 0 ? (l === "es" ? "en punto" : "o'clock") : +m < 10 && l === "en" ? `oh ${card(l, +m)}` : card(l, +m)}`);
  // simple fractions
  const FR_EN: Record<string, string> = { "1/2": "one half", "1/3": "one third", "2/3": "two thirds", "1/4": "one quarter", "3/4": "three quarters" };
  const FR_ES: Record<string, string> = { "1/2": "un medio", "1/3": "un tercio", "2/3": "dos tercios", "1/4": "un cuarto", "3/4": "tres cuartos" };
  s = s.replace(/\b([123])\/([234])\b/g, m => (l === "es" ? FR_ES : FR_EN)[m] ?? m);
  // years read as years in English (a 4-digit number from 1100 to 2099 standing alone, not part of a bigger number)
  if (l === "en") s = s.replace(/(?<![\d.,])(1[1-9]\d\d|20\d\d)(?![\d.,]\d)(s)?/g, (_m, y: string, plural: string | undefined) => { const w = enYear(+y); return plural ? w.replace(/y$/, "ie") + "s" : w; });
  // everything else that is a number: 1,234 / 3.5 / 42
  const numRe = l === "es" ? /\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?/g : /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;
  s = s.replace(numRe, m => decimal(l, m));
  // symbols that are words
  s = s.replace(/\s&\s/g, l === "es" ? " y " : " and ").replace(/°\s?C\b/g, l === "es" ? " grados centígrados" : " degrees Celsius").replace(/°/g, l === "es" ? " grados" : " degrees").replace(/§\s?/g, l === "es" ? "sección " : "section ");
  s = sayMath(s, l);
  // ALL-CAPS words (not short acronyms) are read as words, not letter by letter
  s = s.replace(/\b[A-ZÁÉÍÓÚÑ]{5,}\b/g, w => (fromRoman(w) ? w : w[0] + w.slice(1).toLowerCase()));
  // brackets become a short pause
  s = s.replace(/\s*[()[\]]\s*/g, ", ").replace(/,\s*,/g, ",").replace(/^\s*,\s*/, "");
  return tidyPunctuation(s);
}

// Punctuation as a narrator would pause on it: a removed note marker or a dash turned comma must not stack on the
// punctuation beside it ("love.," "stanza;," "outmost,,": 58 such lines in 13 essays, 2026-12-06), runs of dots are an
// ellipsis, and TeX quotes (``like this'') are quotes.
export function tidyPunctuation(text: string): string {
  return text
    .replace(/``|''/g, "\"")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\.{4,}/g, "...")
    .replace(/(^|[^.])\.\.(?!\.)/g, "$1.")
    .replace(/([;:!?])(?:\s*,)+/g, "$1")
    .replace(/(^|[^.])\.(?:\s*,)+/g, "$1,")
    .replace(/,(?:\s*,)+/g, ",")
    .replace(/,([.;:!?])/g, "$1")
    .trim();
}
