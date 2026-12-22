// An episode's transcript read through by the reader's connected AI, when there is one: it marks the ads the device
// cannot tell from talk (a read that warms up before it names the brand, an ad with no address) and spells the names
// the recognizer only heard ("Steve Wagznak"). The device's transcript stands on its own; this only takes away and
// corrects, each answer checked before it is used, and any failure keeps the transcript as it was.
import type { Cue } from "../core/podcast-source";
import { activeRoute, stream } from "./providers";

const PART = 600; // sentences a request: about forty minutes of talk, small enough for any model's answer to stay exact

export interface Reading { ads: [number, number][]; names: [string, string][] }

export function readThroughPrompt(cues: Cue[], from: number, ep: { title: string; show: string }): string {
  return [
    `Below is a machine transcript of the podcast episode "${ep.title}" (${ep.show}), one sentence a line, numbered.`,
    "1. Ads. Find every stretch that sells something instead of being the conversation: sponsor reads, ads the host reads in their own voice, the host's plugs for their own products. Include the sentences that steer the talk toward the product and the closing call to action. Give each as [first, last] line numbers. A company or product the people simply talk about is not an ad.",
    "2. Names. The recognizer writes names and terms by their sound (\"Steve Wagznak\" for \"Steve Wozniak\"). List each misheard name or term exactly as written, with its right spelling, only when you are sure from the context. Leave out the names written right. Never change an ordinary word.",
    'Reply with JSON only: {"ads":[[12,30]],"names":[["Wagznak","Wozniak"]]}. Empty lists when there is nothing.',
    "",
    ...cues.slice(from, from + PART).map((c, i) => `[${from + i}] ${c.text}`),
  ].join("\n");
}

const dist = (a: string, b: string) => {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length];
};

// What the answer may change: an ad is a stretch of this part, under five minutes, and all of them under a third of
// it; a name is one that is written in the transcript, sounds like its correction and starts with a capital.
export function parseReading(raw: string, cues: Cue[], from: number): Reading {
  const out: Reading = { ads: [], names: [] };
  const m = raw.match(/\{[\s\S]*\}?/);
  if (!m) return out;
  let j: { ads?: unknown; names?: unknown };
  try { j = JSON.parse(m[0]); } catch {
    // an answer cut off in its list of names still has its ads
    const ads = raw.match(/"ads"\s*:\s*(\[(?:\s*\[\s*\d+\s*,\s*\d+\s*\]\s*,?)*\s*\])/);
    j = { ads: ads ? JSON.parse(ads[1]) : [] };
  }
  const to = Math.min(cues.length, from + PART) - 1;
  const at = (k: number) => cues[k].at ?? 0;
  if (Array.isArray(j.ads)) for (const r of j.ads) {
    if (!Array.isArray(r) || r.length !== 2) continue;
    const [a, b] = r.map(Number);
    if (Number.isInteger(a) && Number.isInteger(b) && from <= a && a <= b && b <= to && at(b) - at(a) <= 300) out.ads.push([a, b]);
  }
  if (out.ads.reduce((s, [a, b]) => s + b - a + 1, 0) > (to - from + 1) / 3) out.ads = [];
  const text = cues.slice(from, to + 1).map(c => c.text).join(" ");
  if (Array.isArray(j.names)) for (const p of j.names) {
    if (!Array.isArray(p) || p.length !== 2) continue;
    const [heard, meant] = p.map(x => String(x).trim());
    if (!heard || !meant || heard === meant || heard.length > 40 || meant.length > 40 || heard.split(" ").length > 4) continue;
    if (!/\p{Lu}/u.test(heard + meant) || dist(heard.toLowerCase(), meant.toLowerCase()) > Math.max(2, Math.ceil(heard.length / 2))) continue;
    if (new RegExp(`(^|[^\\p{L}])${heard.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "u").test(text)) out.names.push([heard, meant]);
  }
  return out;
}

export function applyReading(cues: Cue[], r: Reading): Cue[] {
  const drop = new Set<number>();
  for (const [a, b] of r.ads) for (let k = a; k <= b; k++) drop.add(k);
  const fixes = r.names.map(([heard, meant]) => [new RegExp(`(^|[^\\p{L}])${heard.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "gu"), meant] as const);
  const out: Cue[] = [];
  cues.forEach((c, k) => {
    if (drop.has(k)) return;
    const text = fixes.reduce((t, [re, meant]) => t.replace(re, (_, pre: string) => pre + meant), c.text);
    out.push(drop.has(k - 1) ? { ...c, text, para: true } : text === c.text ? c : { ...c, text });
  });
  return out;
}

export async function readThrough(cues: Cue[], ep: { title: string; show: string }, onPart?: (done: number, of: number) => void): Promise<Cue[]> {
  const r = activeRoute();
  if (!r || !cues.length) return cues;
  const all: Reading = { ads: [], names: [] };
  const of = Math.ceil(cues.length / PART);
  for (let from = 0, n = 0; from < cues.length; from += PART, n++) {
    onPart?.(n, of);
    try {
      const res = await stream(r.route, r.key, [{ role: "user", content: readThroughPrompt(cues, from, ep) }], { maxTokens: 2500, json: true });
      const got = parseReading(res.text, cues, from);
      all.ads.push(...got.ads); all.names.push(...got.names);
    } catch (e) { console.warn("read-through", e); break; } // the provider said no: the rest stays as the device wrote it
  }
  onPart?.(of, of);
  return applyReading(cues, all);
}
