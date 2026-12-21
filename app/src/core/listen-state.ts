// Exact audiobook listen position persistence and smart rewind (Audible/Spotify-style 10 s backtrack).
// Pure helpers so tests can verify rewind math deterministically without audio hardware.

export interface ListenMark {
  bookId: string;
  section: number;
  block: number;
  sentence: number;
  snippet: string;
  updatedAt: number;
}

const PREFIX = "vicaria.listen:";
export const SMART_REWIND_SEC = 10;
export const SMART_REWIND_AWAY_MS = 20_000;

export function saveListenMark(mark: ListenMark): void {
  if (!mark.bookId) return;
  try {
    localStorage.setItem(PREFIX + mark.bookId, JSON.stringify(mark));
  } catch { /* ignore private mode quota */ }
}

export function loadListenMark(bookId: string): ListenMark | null {
  if (!bookId) return null;
  try {
    const raw = localStorage.getItem(PREFIX + bookId);
    if (!raw) return null;
    const m = JSON.parse(raw) as Partial<ListenMark>;
    if (typeof m.section !== "number" || typeof m.block !== "number" || typeof m.sentence !== "number") return null;
    return {
      bookId,
      section: m.section,
      block: m.block,
      sentence: m.sentence,
      snippet: typeof m.snippet === "string" ? m.snippet : "",
      updatedAt: typeof m.updatedAt === "number" ? m.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

export function clearListenMark(bookId: string): void {
  if (!bookId) return;
  try { localStorage.removeItem(PREFIX + bookId); } catch { /* ignore */ }
}

// Estimate spoken duration of a sentence in seconds (~155 wpm = 2.58 words/sec at 1x, plus a short beat).
export function estimateSeconds(text: string, rate = 1): number {
  const words = (text.trim().match(/\S+/g) || []).length;
  const r = Math.max(0.5, Math.min(3, rate || 1));
  return Math.max(0.6, words / (2.58 * r) + 0.35);
}

// Move forward or backward by approximately `deltaSec` seconds, snapping cleanly to a sentence boundary.
export function skipBySeconds(
  utterances: { text: string }[],
  currentIdx: number,
  rate: number,
  deltaSec: number,
): number {
  if (!utterances.length) return 0;
  const clamped = Math.max(0, Math.min(utterances.length - 1, currentIdx));
  if (deltaSec === 0) return clamped;
  const target = Math.abs(deltaSec);
  let acc = 0;
  if (deltaSec < 0) {
    let idx = clamped;
    while (idx > 0 && acc < target) {
      idx--;
      acc += estimateSeconds(utterances[idx].text, rate);
    }
    return idx;
  }
  let idx = clamped;
  while (idx < utterances.length - 1 && acc < target) {
    acc += estimateSeconds(utterances[idx].text, rate);
    idx++;
  }
  return idx;
}

// Compute the smart rewind index when resuming after being away.
// Returns `{ index, rewound }` where `rewound` is true when we stepped back to help the reader reconnect.
export function computeSmartRewind(
  utterances: { text: string }[],
  savedIdx: number,
  rate: number,
  awayMs: number,
  rewindSec = SMART_REWIND_SEC,
): { index: number; rewound: boolean } {
  if (!utterances.length) return { index: 0, rewound: false };
  const idx = Math.max(0, Math.min(utterances.length - 1, savedIdx));
  if (idx === 0 || awayMs < SMART_REWIND_AWAY_MS) return { index: idx, rewound: false };
  const back = skipBySeconds(utterances, idx, rate, -rewindSec);
  return { index: back, rewound: back < idx };
}

// Persisted YouTube video playback position + Audible/Brave-style 10-second smart rewind after a break.
const YT_POS_PREFIX = "vic:yt:pos:";

export function loadVideoPos(videoId: string): { sec: number; updatedAt: number } | null {
  if (!videoId) return null;
  try {
    const raw = localStorage.getItem(YT_POS_PREFIX + videoId);
    if (!raw) return null;
    const j = JSON.parse(raw) as { sec?: number; updatedAt?: number };
    if (typeof j.sec === "number" && j.sec > 0) return { sec: j.sec, updatedAt: Number(j.updatedAt || 0) };
  } catch { /* ignore */ }
  return null;
}

// a video watched to its end opens at its start next time
export function clearVideoPos(videoId: string): void {
  try { localStorage.removeItem(YT_POS_PREFIX + videoId); } catch { /* ignore */ }
}

export function saveVideoPos(videoId: string, sec: number): void {
  if (!videoId || !Number.isFinite(sec) || sec < 1) return;
  try {
    localStorage.setItem(YT_POS_PREFIX + videoId, JSON.stringify({ sec: Math.floor(sec), updatedAt: Date.now() }));
  } catch { /* ignore */ }
}

export function computeVideoResume(
  saved: { sec: number; updatedAt: number } | null,
  now = Date.now(),
  rewindSec = SMART_REWIND_SEC,
): { sec: number; rewound: boolean } {
  if (!saved || saved.sec < 2) return { sec: 0, rewound: false };
  const away = Math.max(0, now - saved.updatedAt);
  if (away >= SMART_REWIND_AWAY_MS && saved.sec > rewindSec + 2) {
    return { sec: Math.max(0, Math.floor(saved.sec) - rewindSec), rewound: true };
  }
  return { sec: Math.floor(saved.sec), rewound: false };
}
