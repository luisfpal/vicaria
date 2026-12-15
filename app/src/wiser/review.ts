// Spaced-repetition daily review (Readwise-style) and customizable life domains (Doer's Notebook style).
// Both are documents of the op log (core/docs.ts): they sync and go into the backup; reads use the local copy.
import type { Source } from "./pick";
import type { Thought } from "./data";
import { hasTag } from "../core/tags";
import { saveDoc } from "../core/docs";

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
  kind: "highlight" | "nugget" | "model";
  text: string;
  note?: string;
  by?: string;
  from?: string;
  domain?: string; // the first tag, kept for older callers
  tags: string[];
  book?: string;
  made: number;
  modelName?: string;
  discipline?: string;
  examples?: string[];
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

// Build today's due review deck from book highlights, saved thoughts/nuggets, and tied Mental Models.
// Overdue reviewed cards come first, then unreviewed items spread across books, models & domains.
export function buildReviewQueue(
  source: Source | null,
  thoughts: Thought[],
  state: ReviewState,
  now = Date.now(),
  limit = 10,
  domain?: string,
  models: ModelReviewInput[] = [],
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
    if (seen.has(id) || !th.text.trim()) continue;
    seen.add(id);
    pool.push({
      id,
      kind: "nugget",
      text: th.text,
      note: th.act || undefined,
      by: th.by || undefined,
      from: th.from || undefined,
      domain: (th.tags?.[0] ?? th.domain) || undefined,
      tags: th.tags ?? (th.domain ? [th.domain] : []),
      made: th.made,
    });
  }

  const due = pool.filter(item => {
    if (domain?.trim() && !hasTag(item.tags, domain)) return false; // any of its tags
    const e = state[item.id];
    if (!e) return true;
    if (e.mastered) return false;
    return e.due <= now;
  });

  // Sort: overdue cards earliest due first; then unreviewed cards with personal notes boosted, older first.
  due.sort((a, b) => {
    const ea = state[a.id], eb = state[b.id];
    if (ea && eb) return ea.due - eb.due;
    if (ea) return -1;
    if (eb) return 1;
    const na = a.note ? 1 : 0, nb = b.note ? 1 : 0;
    if (na !== nb) return nb - na;
    return a.made - b.made;
  });

  // Spread across different books/sources so a review session feels varied like Readwise.
  const out: ReviewItem[] = [];
  const rest: ReviewItem[] = [];
  const usedGroups = new Set<string>();
  for (const item of due) {
    const g = item.book || item.domain || item.by || item.id;
    if (!usedGroups.has(g)) {
      usedGroups.add(g);
      out.push(item);
    } else {
      rest.push(item);
    }
  }
  return [...out, ...rest].slice(0, limit);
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
    if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, 30);
  } catch { /* ignore */ }
  return [...DEFAULT_DOMAINS];
}

export function saveDomains(domains: string[]) {
  return saveDoc("domains", [...new Set(domains.map(d => d.trim().slice(0, 40)).filter(Boolean))].slice(0, 30));
}
