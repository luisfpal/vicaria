// Spoken words made readable: the words of a transcript written on the device become sentences with their times,
// and the ad reads of podcasts and videos are left out of the text (the audio keeps them; the reader skips them).
import type { Cue } from "./podcast-source";

const ENDS = /[.?!…]["”’)]*$/;

// A pause of 1.5 s or more before a sentence (from one word's start to the next) starts a new paragraph: in a
// conversation that is usually the other person speaking.
export function wordsToCues(words: [number, string][]): Cue[] {
  const out: Cue[] = [];
  let buf: string[] = [];
  let at = 0, prev = -Infinity, para = true;
  for (const [t, w] of words) {
    if (!buf.length) { at = t; para = para || t - prev >= 1.5; }
    buf.push(w);
    prev = t;
    if (ENDS.test(w)) {
      out.push({ at, text: buf.join(" "), ...(para ? { para: true } : {}) });
      buf = []; para = false;
    }
  }
  if (buf.length) out.push({ at, text: buf.join(" "), ...(para ? { para: true } : {}) });
  return out;
}

// "This episode is brought to you by X": where a read begins
const OPENS = /\b(brought to you by|sponsored by|(is|are) supported by|thanks? to (our|this (week|episode)'?s?) sponsors?|today'?s sponsor|a (quick )?word from our sponsors?|mention of (each|our) sponsors?|(check out|support) (our|the) sponsors|ad reads?)\b/i;
// "go to x.com/lex and use code LEX": where it ends
const CALLS = /\b(promo code|(use|enter|with) (the )?code|offer code|free trial|\d+ ?(%|percent) off|first (order|month|box|purchase)|(dot ?com|\.com|\.co|\.io)( ?slash| ?\/) ?\w+|(go|head) (on )?(over )?to \S+ ?(dot|\.) ?(com|co|io|org)|terms (and conditions )?apply|link in the (description|show notes)|in the (description|show notes)|for a limited time)\b/i;

// "behive.com", "incogni.com slash big deal": the brand a call sells, folded so "Beehive" and "behive" meet. The
// places a show sends people to on any day are not a sale.
const URLS = /\b([a-z][a-z0-9-]{2,})(?: ?dot ?|\.)(?:com|co|io|org|net|ai|app|fm|tv)\b/gi;
const PLACES = new Set(["youtube", "spotify", "apple", "instagram", "twitter", "facebook", "linkedin", "tiktok", "patreon", "substack", "google", "amazon", "wikipedia"]);
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "").replace(/(.)\1+/g, "$1");
const brandsIn = (text: string) => [...text.matchAll(URLS)].map(m => fold(m[1])).filter(b => b.length >= 4 && !PLACES.has(b));
const names = (text: string, brand: string) => text.split(/\s+/).some(w => { const f = fold(w); return f.length >= 4 && (f.startsWith(brand) || brand.startsWith(f)); });

// Drops each ad read, two ways. From a sentence that opens one ("brought to you by") to the last call to action
// within two and a half minutes; an opening with nothing to buy after it is talk ("the stadium was sponsored by a
// bank") and stays. And a host's own read with no such opening ("that is why I'm obsessed with Beehive ... go to
// behive.com and use code X"): from the first sentence that names the brand of the call's address, at most two and a
// half minutes before it. A read that warms up before it names the brand keeps its warm-up: losing a sentence of the
// conversation is worse than keeping one of the ad. Times of the kept sentences do not change.
export function dropAdReads(cues: Cue[]): Cue[] {
  const drop = new Set<number>();
  const at = (k: number) => cues[k].at ?? 0;
  // captions cut a sentence into pieces of a few words: a short piece is read with the one right after it
  const short = (k: number) => cues[k].text.split(" ").length < 8 && !ENDS.test(cues[k].text);
  const next = (k: number) => k + 1 < cues.length && at(k + 1) - at(k) < 6;
  const joined = (k: number) => short(k) && next(k) ? `${cues[k].text} ${cues[k + 1].text}` : cues[k].text;
  const has = (re: RegExp, k: number) => re.test(cues[k].text) || re.test(joined(k));
  const cut = (i: number, from: number) => {
    let end = -1;
    for (let j = from; j < cues.length && at(j) - at(i) <= 150; j++) {
      if (has(CALLS, j)) end = CALLS.test(cues[j].text) ? j : j + 1;
    }
    if (end < 0) return -1;
    // and the last few words of the call's sentence ("for", "a deal")
    while (short(end) && next(end) && cues[end + 1].text.split(" ").length < 4) end++;
    for (let k = i; k <= end; k++) drop.add(k);
    return end;
  };
  for (let i = 0; i < cues.length; i++) {
    if (has(OPENS, i)) { const end = cut(i, i); if (end >= 0) i = end; }
  }
  for (let j = 0; j < cues.length; j++) {
    if (drop.has(j) || !has(CALLS, j)) continue;
    for (const brand of brandsIn(joined(j))) {
      let i = j;
      for (let k = j - 1; k >= 0 && !drop.has(k) && at(j) - at(k) <= 150; k--) if (names(cues[k].text, brand)) i = k;
      const end = cut(i, j);
      if (end >= 0) { j = end; break; }
    }
  }
  if (!drop.size) return cues;
  // the sentence after a cut starts its own paragraph
  return cues.filter((_, k) => !drop.has(k)).map((c, k, kept) => (k > 0 && cues.indexOf(c) - cues.indexOf(kept[k - 1]) > 1 ? { ...c, para: true } : c));
}
