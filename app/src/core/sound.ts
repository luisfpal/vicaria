// What is sounding, whatever makes the sound: an episode, a book read aloud, a video, an answer. Each engine reports
// here and obeys `act`; the one player on screen (ui/now-playing.tsx) and the lock screen (media-card.ts) read only
// this, so every sound looks and behaves the same, two never talk over each other, and none plays without a way to
// pause it.
import { store } from "./store";

export const SKIP = 15; // seconds back and forward, the same for every sound

export interface Acts { play(): void; pause(): void; stop(): void; seek(sec: number): void; rate(r: number): void; skip?(sec: number): void }
export interface Sound {
  kind: "podcast" | "listen" | "video" | "speech";
  id: string;       // the same id is the same sound
  to: string;       // the screen it belongs to
  title: string;
  author: string;
  book?: string;    // the item whose cover it wears
  playing: boolean;
  busy?: boolean;   // asked for and not heard yet
  rate: number;
  min: number;      // the speeds its engine can play
  max: number;
  voice?: string;
  note?: { text: string; label?: string; run?: () => void } | null; // one line about a problem or a download, with its remedy
  act: Acts;
}
export interface Clock { at: number; len: number } // seconds into it, and its length (0 while unknown)

export const sound = store<Sound | null>(null);
export const clock = store<Clock>({ at: 0, len: 0 });
// the open page's own episode or video before it plays: the player offers it, and nothing is fetched until it is asked for
export const ready = store<(Sound & Clock) | null>(null);
// how the item runs along its length: how much is said from each moment on, and where its chapters begin
export interface Line { parts: { at: number; weight: number }[]; marks: { at: number; title: string }[] }
export const lines = store<Record<string, Line>>({});
export const drawLine = (id: string, parts: Line["parts"], marks: Line["marks"] = []) => lines.set({ ...lines.get(), [id]: { parts, marks } });
// what the open page adds behind the player's "more"
export interface Extra { icon: string; label: string; value?: string; on?: boolean; run?: () => void; body?: unknown }
export const extras = store<Extra[]>([]);

// an answer read aloud over an episode or a book: what it interrupted comes back when it ends
let under: { s: Sound; c: Clock; was: boolean } | null = null;

export function report(s: Sound, c?: Clock) {
  const cur = sound.get();
  if (cur && cur.id !== s.id) {
    const was = cur.playing, at = clock.get();
    if (was) try { cur.act.pause(); } catch { /* an engine that is gone */ }
    under = s.kind !== "speech" ? null : cur.kind === "speech" ? under : { s: { ...cur, playing: false, busy: false }, c: at, was };
  }
  if (c) clock.set(c);
  sound.set(s);
}
// a change to what already sounds; a sound that another replaced says nothing
export function change(id: string, p: Partial<Sound>) { const s = sound.get(); if (s?.id === id) sound.set({ ...s, ...p }); }
export function tick(id: string, at: number, len: number) { if (sound.get()?.id === id) clock.set({ at, len }); }
// over: it reached its end by itself, so an episode it interrupted goes on
export function silence(id: string, over = false) {
  if (under?.s.id === id) under = null;
  if (sound.get()?.id !== id) return;
  const u = under; under = null;
  clock.set(u ? u.c : { at: 0, len: 0 });
  sound.set(u ? u.s : null);
  if (u?.was && over) u.s.act.play();
}
export const skip = (s: Sound, sec: number) => s.act.skip ? s.act.skip(sec) : s.act.seek(Math.max(0, clock.get().at + sec));
// the microphone opens, or something outside the app's players starts to sound: what plays waits, and the function
// returned lets it go on
export function hush(): () => void {
  const s = sound.get(); if (!s?.playing) return () => {};
  s.act.pause();
  return () => { const now = sound.get(); if (now?.id === s.id && !now.playing) now.act.play(); };
}

export const fmtRate = (r: number) => String(Math.round(r * 100) / 100);
export const clampRate = (r: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(r * 20) / 20));

// 61 heights for the line: how dense `weight` is in each slice of the length, the quietest slice low, the fullest high
export function shapeOf(parts: { at: number; weight: number }[], len: number, n = 61): number[] {
  if (parts.length < 4 || !(len > 0)) return [];
  const w = new Array<number>(n).fill(0);
  parts.forEach((p, i) => {
    const a = Math.min(len, p.at), z = Math.max(a + 0.5, Math.min(len, parts[i + 1]?.at ?? len)), per = p.weight / (z - a);
    const first = Math.min(n - 1, Math.floor(a / len * n)), last = Math.min(n - 1, Math.floor(z / len * n));
    for (let k = first; k <= last; k++) w[k] += per * Math.max(0, Math.min(z, (k + 1) * len / n) - Math.max(a, k * len / n));
  });
  const s = [...w].sort((a, b) => a - b), lo = s[Math.floor(n * 0.05)], hi = s[Math.ceil(n * 0.95) - 1];
  return w.map(x => hi > lo ? Math.min(1, Math.max(0, (x - lo) / (hi - lo))) : 0.5);
}
