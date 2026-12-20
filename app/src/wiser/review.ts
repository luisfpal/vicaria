// Spaced-repetition daily review (Readwise-style) and customizable life domains (Doer's Notebook style).
// Both are documents of the op log (core/docs.ts): they sync and go into the backup; reads use the local copy.
import type { Source } from "./pick";
import type { Thought } from "./data";
import { hasTag } from "../core/tags";
import { saveDoc } from "../core/docs";

const seedHash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

export type ReviewGrade = "soon" | "keep" | "mastered";

export interface ReviewEntry {
  reps: number;
  interval: number; // days until next review
  ease: number;     // SM-2 ease factor (1.3 .. 2.8)
  due: number;      // unix ms when card is next due
  last: number;     // unix ms of last review
  mastered?: boolean;
}

export type ReviewState = Record<string, ReviewEntry>;

export interface ReviewItem {
  id: string;
  kind: "highlight" | "nugget" | "model" | "visual";
  text: string;
  note?: string;
  by?: string;
  from?: string;
  domain?: string; // the first tag, kept for older callers
  tags: string[];
  book?: string;
  made: number;
  img?: string;
  imgW?: number;
  imgH?: number;
  thoughtId?: string;
  modelName?: string;
  discipline?: string;
  examples?: string[];
}

export interface ReviewQueueOptions {
  /** Include visual gallery clips (including uncaptioned photos) as visual cards. */
  includeImages?: boolean;
  /** Cap how many visual photo cards appear in a single mixed session (default: 1 for <=5, else floor(limit/3)). */
  maxPhotos?: number;
  /** Date/session seed for stable serendipity jitter inside the same urgency band (e.g. "2026-12-20"). */
  seed?: string;
  /** Interleave across kinds (highlight, nugget, model, visual) for varied sessions. */
  interleaveKinds?: boolean;
}

export interface ModelReviewInput {
  id: string;
  name: string;
  discipline: string;
  line: string;
  examples: string[];
  book?: string;
  made?: number;
}

const DAY_MS = 86_400_000;
const REVIEW_KEY = "vic:review:v1";
const DOMAINS_KEY = "vic:domains:v1";

export const DEFAULT_DOMAINS = [
  "Wisdom",
  "Psychology",
  "Business",
  "Investing",
  "Health",
  "Science",
  "Character",
  "Culture",
];

// SM-2 style spaced repetition: simple 3-button cadence (Soon = 1d, Keep = growing interval, Mastered = retired).
export function scheduleReview(prev: ReviewEntry | undefined, grade: ReviewGrade, now = Date.now()): ReviewEntry {
  const ease0 = prev?.ease ?? 2.3;
  if (grade === "mastered") {
    return { reps: (prev?.reps ?? 0) + 1, interval: 3650, ease: ease0, due: now + 3650 * DAY_MS, last: now, mastered: true };
  }
  if (grade === "soon") {
    const ease = Math.max(1.3, +(ease0 - 0.15).toFixed(2));
    return { reps: 1, interval: 1, ease, due: now + DAY_MS, last: now };
  }
  const reps = (prev?.reps ?? 0) + 1;
  const interval = reps === 1 ? 1 : reps === 2 ? 3 : Math.min(180, Math.round((prev?.interval ?? 3) * ease0));
  const ease = Math.min(2.8, +(ease0 + 0.1).toFixed(2));
  return { reps, interval, ease, due: now + interval * DAY_MS, last: now };
}

// Review as recall, not rereading: the card first shows a cue (where the passage is from and its first words) and
// the reader brings back the rest before looking; rereading a passage feels like knowing it, recalling it is what
// keeps it (Roediger and Karpicke 2006). A short passage shows no words, only where it is from.
export function recallCue(text: string): string {
  const words = text.trim().split(/\s+/);
  if (words.length < 10) return "";
  let n = 3; while (n < 6 && words.slice(0, n).join(" ").length < 18) n++;
  return words.slice(0, n).join(" ").replace(/[,;:.!?]+$/, "");
}

export function nextIntervalDays(prev: ReviewEntry | undefined, grade: ReviewGrade): number {
  return scheduleReview(prev, grade, 0).interval;
}

// Snooze defers a card without penalizing its SM-2 ease factor (separate from forgetting).
export function snoozeReview(prev: ReviewEntry | undefined, days = 3, now = Date.now()): ReviewEntry {
  const ease = prev?.ease ?? 2.3;
  const interval = prev?.interval ?? days;
  return { reps: prev?.reps ?? 0, interval, ease, due: now + Math.max(1, days) * DAY_MS, last: now };
}

// Build today's due review deck from book highlights, saved thoughts/clips (including visual photos when
// includeImages is enabled), and tied Mental Models. Overdue reviewed cards always outrank unseen items;
// when a date seed is passed, unseen items rotate with stable serendipity jitter so 1,000+ clips stay fresh.
export function buildReviewQueue(
  source: Source | null,
  thoughts: Thought[],
  state: ReviewState,
  now = Date.now(),
  limit = 10,
  domain?: string,
  models: ModelReviewInput[] = [],
  opts: ReviewQueueOptions = {},
): ReviewItem[] {
  const pool: ReviewItem[] = [];
  const seen = new Set<string>();

  for (const m of models) {
    const id = `m:${m.id}`;
    if (seen.has(id) || !m.name.trim() || !m.line.trim()) continue;
    seen.add(id);
    pool.push({
      id,
      kind: "model",
      text: m.line,
      modelName: m.name,
      discipline: m.discipline,
      examples: m.examples.slice(0, 3),
      by: m.discipline,
      from: m.name,
      domain: m.discipline,
      tags: [m.discipline],
      book: m.book,
      made: m.made ?? 0,
    });
  }

  for (const c of source?.items ?? []) {
    const id = `h:${c.id}`;
    if (seen.has(id) || !c.text.trim()) continue;
    seen.add(id);
    pool.push({
      id,
      kind: "highlight",
      text: c.text,
      note: c.note || undefined,
      by: c.author || undefined,
      from: c.title || undefined,
      domain: c.tags[0] || undefined,
      tags: c.tags,
      book: c.book,
      made: c.made,
    });
  }

  for (const th of thoughts) {
    const id = `t:${th.id}`;
    if (seen.has(id) || th.gone) continue;
    const hasText = th.text.trim().length > 0;
    const hasImg = !!th.img;
    if (!hasText && !(opts.includeImages && hasImg)) continue;
    seen.add(id);
    pool.push({
      id,
      kind: hasImg ? "visual" : "nugget",
      text: th.text,
      note: th.act || undefined,
      by: th.by || undefined,
      from: th.from || undefined,
      domain: (th.tags?.[0] ?? th.domain) || undefined,
      tags: th.tags ?? (th.domain ? [th.domain] : []),
      made: th.made,
      thoughtId: th.id,
      ...(hasImg ? { img: th.img, imgW: th.imgW, imgH: th.imgH } : {}),
    });
  }

  const due = pool.filter(item => {
    if (domain?.trim() && !hasTag(item.tags, domain)) return false; // any of its tags
    const e = state[item.id];
    if (!e) return true;
    if (e.mastered) return false;
    return e.due <= now;
  });

  const jitter = (id: string) => (opts.seed ? seedHash(`${opts.seed}:${id}`) : 0);

  // Sort: overdue cards earliest due first; then unseen items with personal notes/actions boosted.
  // With a date seed, unseen items inside the same tier use stable serendipity jitter so newer gems
  // are never stuck behind 900 older items.
  due.sort((a, b) => {
    const ea = state[a.id], eb = state[b.id];
    if (ea && eb) {
      const dayDiff = Math.floor(ea.due / DAY_MS) - Math.floor(eb.due / DAY_MS);
      if (dayDiff !== 0) return dayDiff;
      return opts.seed ? jitter(a.id) - jitter(b.id) : ea.due - eb.due;
    }
    if (ea) return -1;
    if (eb) return 1;
    const na = a.note ? 1 : 0, nb = b.note ? 1 : 0;
    if (na !== nb) return nb - na;
    if (opts.seed) return jitter(a.id) - jitter(b.id);
    return a.made - b.made;
  });

  // Spread across different books/sources AND interleave kinds so a session feels varied, while
  // enforcing a calm photo budget when mixed content is available.
  const nonPhotoDue = due.filter(x => !x.img);
  const photoCap = opts.maxPhotos ?? (nonPhotoDue.length > 0 ? Math.max(1, limit <= 5 ? 1 : Math.floor(limit / 3)) : limit);

  const pickNext = (candidates: ReviewItem[], out: ReviewItem[]) => {
    const usedGroups = new Set<string>();
    const firstPass: ReviewItem[] = [];
    const overflow: ReviewItem[] = [];
    for (const item of candidates) {
      const g = item.book || item.domain || item.by || item.id;
      if (!usedGroups.has(g)) {
        usedGroups.add(g);
        firstPass.push(item);
      } else {
        overflow.push(item);
      }
    }
    const ordered = [...firstPass, ...overflow];
    if (!opts.interleaveKinds) {
      let photos = 0;
      for (const item of ordered) {
        if (out.length >= limit) break;
        if (item.img && photos >= photoCap) continue;
        if (item.img) photos++;
        out.push(item);
      }
      return;
    }
    // Round-robin across kinds (highlight -> nugget -> model -> visual) with photo budget
    const buckets: Record<ReviewItem["kind"], ReviewItem[]> = { highlight: [], nugget: [], model: [], visual: [] };
    for (const item of ordered) buckets[item.kind].push(item);
    const order: ReviewItem["kind"][] = ["nugget", "highlight", "model", "visual"];
    let photos = 0;
    let progress = true;
    while (out.length < limit && progress) {
      progress = false;
      for (const k of order) {
        if (out.length >= limit) break;
        if (k === "visual" && photos >= photoCap) continue;
        const next = buckets[k].shift();
        if (!next) continue;
        if (next.img) photos++;
        out.push(next);
        progress = true;
      }
    }
    // If non-photo kinds ran dry before hitting limit, fill remaining slots with remaining photos up to limit
    if (out.length < limit && buckets.visual.length) {
      while (out.length < limit && buckets.visual.length) {
        out.push(buckets.visual.shift()!);
      }
    }
  };

  const out: ReviewItem[] = [];
  pickNext(due, out);
  return out.slice(0, limit);
}

export function loadReviewState(): ReviewState {
  try {
    const raw = JSON.parse(localStorage.getItem(REVIEW_KEY) || "{}");
    return raw && typeof raw === "object" ? raw as ReviewState : {};
  } catch { return {}; }
}

// prev: the state the caller changed, so only its own changes are written (core/docs.ts)
export const saveReviewState = (state: ReviewState, prev?: ReviewState) => saveDoc("review", state, prev ?? loadReviewState());

export function loadDomains(): string[] {
  try {
    const raw = localStorage.getItem(DOMAINS_KEY);
    if (raw === null) return [...DEFAULT_DOMAINS];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, 500);
  } catch { /* ignore */ }
  return [...DEFAULT_DOMAINS];
}

export function saveDomains(domains: string[]) {
  return saveDoc("domains", [...new Set(domains.map(d => d.trim().slice(0, 40)).filter(Boolean))].slice(0, 500));
}
