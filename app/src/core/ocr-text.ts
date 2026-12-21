// Pure helpers for reading text out of pictures (slides, carousels): the threshold that separates ink from page,
// and the cleanup that turns recognised paragraphs into prose a reader can listen to, search and mark.

// Otsu's threshold over a 256-bin luminance histogram: the cut that best separates two populations (ink and page).
export function otsu(hist: ArrayLike<number>): number {
  let total = 0, sum = 0;
  for (let i = 0; i < 256; i++) { total += hist[i]; sum += i * hist[i]; }
  let wB = 0, sumB = 0, best = 0, at = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; at = t; }
  }
  return at;
}

// Ink is the minority: on a dark slide with light letters the picture is inverted so letters come out dark.
export function inkIsLight(hist: ArrayLike<number>, cut: number): boolean {
  let dark = 0, light = 0;
  for (let i = 0; i < 256; i++) (i <= cut ? (dark += hist[i]) : (light += hist[i]));
  return dark > light;
}

export interface OcrParagraph { text: string; confidence: number }

// Joins a paragraph's lines, mends words split at a line end ("fol-\nlow"), drops what the recogniser was unsure
// of (stray marks in drawings) and running headers such as "PAGE 2 / 6".
export function slideText(paras: OcrParagraph[]): string {
  const out: string[] = [];
  for (const p of paras) {
    if (p.confidence < 60) continue;
    let s = p.text.replace(/(\p{Ll})[-\u00ad]\s*\n\s*(\p{Ll})/gu, "$1$2").replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ").trim();
    s = s.replace(/^[|!¡:;~=_*\u2014-]+\s*|\s*[|!:;~=_*\u2014-]+$/g, "").trim();
    // box borders read as lone marks ("H | to a late project ; later."), and page markers inside a line
    s = s.replace(/(^|\s)[|:;!¦]+(?=\s|$)/g, "$1").replace(/\b(page|pace|p[aá]gina)\s*\d+\s*\/\s*\d+\b/gi, "").replace(/^[A-Z]\s+(?=\S)|\s+[A-Z]$/g, "").replace(/\s+/g, " ").trim();
    // a pointing hand or bullet read as "13°" or "©": a leading token of symbols and digits with no letters
    s = s.replace(/^(?=\S*[°©®™¢§¶•☞►▪■])[^\p{L}\s]+\s+/u, "").trim();
    const words = s.split(" ").filter(w => /\p{L}{2,}/u.test(w));
    if (words.length < 2 && !/\p{L}{4,}/u.test(s)) continue;
    if (/^(page|p[aá]gina)\s*\d+\s*(\/|of|de)\s*\d+$/i.test(s) || /^[\u2013\u2014-]?\s*\d+\s*[\u2013\u2014-]?$/.test(s)) continue;
    // a sentence that runs on into the next column or box: the line before has no closing mark, the next goes on in
    // lower case
    const prev = out[out.length - 1];
    if (prev && !/[.!?:;"”)\]]$/.test(prev) && /^\p{Ll}/u.test(s)) out[out.length - 1] = `${prev} ${s}`;
    else out.push(s);
  }
  return out.join("\n\n");
}

// The same across pictures: a slide that stops mid-sentence ("After three") goes on at the top of the next one.
export function joinAcrossSlides(texts: string[]): string[] {
  // the header and footer every slide repeats ("GENIUS THINKING", "@GENIUSGTX") are said once, on the first
  const norm = (x: string) => x.toLowerCase().replace(/[\d\s/|.:-]+/g, " ").trim();
  const seen = new Map<string, number>();
  for (const tx of texts) for (const k of new Set(tx.split("\n\n").map(norm).filter(Boolean))) seen.set(k, (seen.get(k) || 0) + 1);
  const many = texts.length >= 3 ? new Set([...seen].filter(([, n]) => n >= Math.max(3, texts.length / 2)).map(([k]) => k)) : new Set<string>();
  const out = texts.map((tx, i) => i === 0 ? tx : tx.split("\n\n").filter(p => !many.has(norm(p))).join("\n\n"));
  for (let i = 0; i + 1 < out.length; i++) {
    const a = out[i].split("\n\n"), b = out[i + 1].split("\n\n");
    const last = a[a.length - 1], first = b[0];
    if (last && first && !/[.!?:;"”)\]]$/.test(last) && /^\p{Ll}/u.test(first)) {
      a[a.length - 1] = `${last} ${first}`;
      out[i] = a.join("\n\n"); out[i + 1] = b.slice(1).join("\n\n");
    }
  }
  return out;
}
