// Deterministic rotation for Wiser thinkers, topics, lesson lenses, standing principles, and daily thought angles.
// Ensures newly added people appear immediately, no famous thinker dominates the bench, and neither Daily Thoughts
// nor Lessons circle back into the same narrow groove. Pure: time and seed come in as arguments.
import { hash, rng } from "./pick";
import type { Lens } from "./data";

export type ActiveLens = Exclude<Lens, "auto">;
export const ACTIVE_LENSES: readonly ActiveLens[] = ["mechanism", "ground", "truth"];
export const MAX_THINKER_PER_MONTH = 2;
const MONTH_MS = 30 * 86_400_000;

export interface MemoryItem {
  title: string;
  people: string[];
  models: string[];
  summary: string;
  made?: number;
  lens?: ActiveLens;
}

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

// Pick `count` thinkers from `pool`, prioritizing:
// 1. Newly added thinkers (never used in `memory`)
// 2. Thinkers under the monthly cap (<= 2 uses in the last 30 days)
// 3. Least-recently used thinkers, with seeded tie-breaking so every bench member gets fair airtime.
export function pickThinkers(
  pool: string[],
  memory: MemoryItem[],
  count: number,
  now: number,
  seed: string,
): string[] {
  const unique: string[] = [];
  const seenKey = new Set<string>();
  for (const p of pool) {
    const k = fold(p);
    if (!k || seenKey.has(k)) continue;
    seenKey.add(k);
    unique.push(p.trim());
  }
  if (!unique.length || count <= 0) return [];

  const totalUses = new Map<string, number>();
  const monthUses = new Map<string, number>();
  const lastAt = new Map<string, number>();
  const cutoff = now - MONTH_MS;

  memory.forEach((m, idx) => {
    const at = typeof m.made === "number" && m.made > 0 ? m.made : now - (idx + 1) * 86_400_000;
    for (const raw of m.people) {
      const k = fold(raw);
      if (!k) continue;
      totalUses.set(k, (totalUses.get(k) ?? 0) + 1);
      if (at >= cutoff) monthUses.set(k, (monthUses.get(k) ?? 0) + 1);
      if ((lastAt.get(k) ?? -1) < at) lastAt.set(k, at);
    }
  });

  const rand = rng(seed);
  const scored = unique.map(name => {
    const k = fold(name);
    const recentCount = monthUses.get(k) ?? 0;
    const allCount = totalUses.get(k) ?? 0;
    const capped = unique.length > count && recentCount >= MAX_THINKER_PER_MONTH ? 1 : 0;
    return {
      name,
      capped,
      fresh: allCount === 0 ? 0 : 1,
      recentCount,
      last: lastAt.get(k) ?? -1,
      tie: rand(),
    };
  });

  scored.sort((a, b) =>
    a.capped - b.capped
    || a.fresh - b.fresh
    || a.recentCount - b.recentCount
    || a.last - b.last
    || a.tie - b.tie,
  );
  return scored.slice(0, Math.min(count, scored.length)).map(x => x.name);
}

// Rotate across all user topics rather than always picking topics[0].
export function pickTopic(topics: string[], memory: MemoryItem[], seed: string): string {
  const clean = [...new Set(topics.map(t => t.trim()).filter(Boolean))];
  if (!clean.length) return "";
  if (clean.length === 1) return clean[0];
  const recentText = memory.slice(0, 6).map(m => fold(`${m.title} ${m.summary} ${m.models.join(" ")}`));
  const scored = clean.map(topic => {
    const k = fold(topic);
    const hits = recentText.filter(txt => txt.includes(k)).length;
    return { topic, hits, tie: hash(`${seed}:${k}`) };
  });
  scored.sort((a, b) => a.hits - b.hits || a.tie - b.tie);
  return scored[0].topic;
}

// Pick the lesson style: honors an explicit user choice; in "auto" rotates cleanly across Mechanism, Ground, and Truth.
export function pickLens(pref: Lens | undefined, memory: MemoryItem[], seed: string): ActiveLens {
  if (pref && pref !== "auto") return pref;
  const recentLenses = memory.map(m => m.lens).filter((l): l is ActiveLens => !!l);
  const last = recentLenses[0];
  const counts = new Map<ActiveLens, number>(ACTIVE_LENSES.map(l => [l, 0]));
  for (const l of recentLenses.slice(0, 9)) counts.set(l, (counts.get(l) ?? 0) + 1);
  const pool = ACTIVE_LENSES.filter(l => l !== last);
  const ordered = (pool.length ? pool : [...ACTIVE_LENSES]).sort(
    (a, b) => (counts.get(a) ?? 0) - (counts.get(b) ?? 0) || hash(`${seed}:${a}`) - hash(`${seed}:${b}`),
  );
  return ordered[0];
}

// Standing principles deliberately resurface roughly every 6 lessons (~twice a month), choosing the one revisited
// least recently so core ideas deepen through fresh examples instead of becoming wallpaper.
export function pickReminder(
  reminders: string[],
  memory: MemoryItem[],
  seed: string,
  cadence = 6,
): string | null {
  const clean = reminders.map(r => r.trim()).filter(Boolean);
  if (!clean.length) return null;
  if (memory.length === 0 || memory.length % cadence !== cadence - 1) return null;
  const haystack = memory.slice(0, 18).map(m => fold(`${m.title} ${m.summary} ${m.models.join(" ")}`));
  const scored = clean.map(rem => {
    const words = fold(rem).split(" ").filter(w => w.length >= 4).slice(0, 4);
    const lastSeen = words.length ? haystack.findIndex(h => words.filter(w => h.includes(w)).length >= Math.min(2, words.length)) : -1;
    // Higher index = older (or -1 = never seen, best)
    const freshness = lastSeen < 0 ? 999 : lastSeen;
    return { rem, freshness, tie: hash(`${seed}:${rem}`) };
  });
  scored.sort((a, b) => b.freshness - a.freshness || a.tie - b.tie);
  return scored[0].rem;
}

// Distinct short-thought angles so Daily Thoughts never collapse into one repetitive habit template.
export const THOUGHT_ANGLES = [
  "A concrete mechanism you can copy this week: show what problem forced the move and what changed.",
  "An inversion or failure mode: name the quiet mistake smart people make and the simple check that prevents it.",
  "A constraint that creates clarity: show how removing an option or narrowing scope produces a better result.",
  "The gap between a stated goal and actual behavior: show the honest test that reveals what someone really wants.",
  "A compounding act: show one small repeated behavior whose payoff only becomes obvious much later.",
  "A cross-domain bridge: connect two ideas from different fields or books into one sharp takeaway.",
] as const;

export function pickThoughtAngle(recent: string[], seed: string): string {
  const idx = hash(`${seed}:${recent.length}`) % THOUGHT_ANGLES.length;
  return THOUGHT_ANGLES[idx];
}
