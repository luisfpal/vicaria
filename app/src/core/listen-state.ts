// Where a voice, an episode or a video was left: a pause, a call, a locked screen, another app or the app closed for a week
// all go on from that same moment (his word, 2026-12-30; until 1.4.0 each of them went ten seconds back).

export interface ListenMark {
  bookId: string;
  section: number;
  block: number;
  sentence: number;
  into?: number; // seconds of the sentence heard, in the voice's own file
  snippet: string;
  updatedAt: number;
}

const PREFIX = "vicaria.listen:";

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
      into: typeof m.into === "number" ? m.into : 0,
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
  into = 0, // seconds of the current sentence already heard
): number {
  if (!utterances.length) return 0;
  const clamped = Math.max(0, Math.min(utterances.length - 1, currentIdx));
  if (deltaSec === 0) return clamped;
  // the sentence that begins nearest to the asked moment, counted from where the voice is and not from where its sentence
  // began: with long sentences 10 seconds back were 30
  const step = deltaSec < 0 ? -1 : 1, want = deltaSec < 0 ? -deltaSec - into : deltaSec + into;
  let idx = clamped, acc = 0;
  while (idx + step >= 0 && idx + step < utterances.length) {
    const more = estimateSeconds(utterances[step < 0 ? idx - 1 : idx].text, rate);
    if ((idx !== clamped || step < 0 && into >= 3) && acc - step * into >= Math.abs(deltaSec) / 2 && Math.abs(acc + more - want) > Math.abs(acc - want)) break;
    acc += more; idx += step;
  }
  return idx;
}

// the place in an episode is kept by its file (without the query, which ad trackers change on every request)
export const podKey = (url: string) => {
  let h = 5381;
  for (const c of url.split("?")[0]) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return `pod:${h.toString(36)}`;
};

// The place reached in a video or an episode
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

export const resumeAt = (id: string) => loadVideoPos(id)?.sec ?? 0;
