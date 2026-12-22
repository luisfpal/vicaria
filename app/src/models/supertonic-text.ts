// What the Studio voice (Supertonic 3) is given and what it gives back, the same on every platform: the native engine
// (src-tauri/src/tts.rs) and the browser one (models/supertonic.ts) share these rules. Pure, so tests read them.

export const STUDIO_LANGS = new Set([
  "en", "es", "fr", "de", "pt", "it", "ko", "ja", "ar", "bg", "cs", "da", "el", "et", "fi",
  "hi", "hr", "hu", "id", "lt", "lv", "nl", "pl", "ro", "ru", "sk", "sl", "sv", "tr", "uk", "vi",
]);
export const studioLang = (lang: string) => {
  const b = (lang || "en").toLowerCase().split(/[-_]/)[0] || "en";
  return STUDIO_LANGS.has(b) ? b : null;
};

// 1.0x is audiobook pace: about 160 words a minute as heard with the player's pauses (the model's own timing read 195)
export const PACE = 0.93;

export function cleanForVoice(raw: string): string {
  let s = raw.split(/\s+/).filter(tok => !/^https?:\/\//i.test(tok)).join(" ")
    .replace(/[\u2014\u2013]/g, ", ").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, "\"")
    .replace(/\u2026/g, "...").replace(/\u2197/g, " ");
  s = s.split(/\s+/).filter(Boolean).join(" ");
  // a clause piece ends in a comma: keep it a comma (a full stop would make the voice close the sentence)
  if (s && !/[.!?;:,"')]$/.test(s)) s += ".";
  return s;
}

// The voice stays crisp and well paced up to about 240 characters; a longer sentence is cut at a clause boundary
export function splitForVoice(text: string, max = 240): string[] {
  let rest = text.trim();
  if (!rest) return [];
  const out: string[] = [];
  while ([...rest].length > max) {
    const slice = [...rest].slice(0, max).join("");
    const at = ["; ", ": ", ", ", " "].map(sep => slice.lastIndexOf(sep)).find(p => p >= slice.length / 3);
    const cut = at != null && at >= 0 ? at + 1 : slice.length;
    const head = rest.slice(0, cut).trim();
    if (head) out.push(head);
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

// characters to the model's ids, the text wrapped in its language tag; an unknown character reads as a space
export function voiceIds(text: string, lang: string, indexer: number[]): number[] {
  const space = indexer[32] ?? 2;
  return [...`<${lang}>${text.normalize("NFKD")}</${lang}>`].map(c => {
    const cp = c.codePointAt(0)!;
    return cp < indexer.length && indexer[cp] >= 0 ? indexer[cp] : space;
  });
}

// the starting noise of the flow, the same numbers as the native engine (so a sentence sounds the same everywhere)
export function startNoise(n: number): Float32Array {
  let seed = 12345;
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) { const u = Math.max(rnd(), 1e-4), w = rnd(); x[i] = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * w); }
  return x;
}

// The model pads every clip with about half a second of silence at each end (457 ms before, 602 ms after, medians
// over 49 clips): the voice is kept with 40 ms before the first sound and 65 ms after the last, and the player adds
// the pause the text calls for. A few milliseconds of fade at both ends keep joins from clicking.
export function trimAndFade(wav: Float32Array, sampleRate: number): Float32Array {
  const win = Math.max(1, Math.floor(sampleRate / 100));
  const loud = (i: number) => {
    let s = 0; const end = Math.min(i + win, wav.length);
    for (let k = i; k < end; k++) s += wav[k] * wav[k];
    return Math.sqrt(s / Math.max(1, end - i)) > 0.002;
  };
  let first = -1, last = -1;
  for (let i = 0; i < wav.length; i += win) if (loud(i)) { if (first < 0) first = i; last = i; }
  const out = first < 0 ? wav.slice() : wav.slice(Math.max(0, first - Math.floor(sampleRate * 0.04)), Math.min(wav.length, last + win + Math.floor(sampleRate * 0.065)));
  const n = Math.min(Math.floor(sampleRate * 0.006), out.length >> 1);
  for (let i = 0; i < n; i++) { const g = i / n; out[i] *= g; out[out.length - 1 - i] *= g; }
  return out;
}
