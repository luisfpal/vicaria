// Rendered speech on the speaker, one clip at a time, through one <audio> element, so every system keeps speaking with
// the screen locked. A clip always ends: a watchdog ends it when the end event never comes (Android's WebView drops
// it on a screen lock), and where the element is blocked its samples play through WebAudio.
import { encodeWav } from "./wav";

// sec: how long it lasts at the speed it was spoken at (0: not known yet)
export interface Clip { blob: Blob; sec: number; spoken: number }
export const clipOf = (pcm: Float32Array, hz: number, spoken: number, tailMs = 0): Clip => ({ blob: encodeWav(pcm, hz, tailMs), sec: pcm.length / Math.max(1, hz) + tailMs / 1000, spoken });

export interface Mouth {
  prime(): void;                 // called inside the tap that asks for sound: Safari lets an element play later only if a tap played it once
  play(c: Clip, rate: number, done: () => void, heard?: () => void, from?: number): Promise<void>; // from: where in the clip, as at() told it
  pace(rate: number): boolean;   // a new speed for the words being said now; false when they cannot change without a break
  at(): number;                  // seconds into the clip, at normal speed
  stop(): void;
}

let el: HTMLAudioElement | null = null, ctx: AudioContext | null = null, src: AudioBufferSourceNode | null = null;
let owner: object | null = null, now: Clip | null = null, url = "", dog = 0, turn = 0, primed = false, over: (() => void) | null = null;

function element() {
  if (!el) { el = new Audio(); el.preload = "auto"; el.setAttribute("playsinline", "true"); }
  return el;
}
function halt() {
  turn++; over = null; clearTimeout(dog);
  if (el) { el.onended = el.onerror = el.onloadedmetadata = el.onpause = el.onplay = null; try { el.pause(); } catch { /* nothing to pause */ } }
  if (src) { src.onended = null; try { src.stop(); } catch { /* already over */ } src = null; }
}
function watch() {
  clearTimeout(dog);
  const known = !src && el && Number.isFinite(el.duration) && el.duration > 0, left = known ? (el!.duration - el!.currentTime) / (el!.playbackRate || 1) : now?.sec || 60;
  dog = window.setTimeout(() => over?.(), left * 1000 + 4000);
}

// held: the system took the sound away (a call, another app). The engine pauses and returns how it goes on, for when
// the system gives the sound back
export function mouth(held?: () => () => void): Mouth {
  const me = {};
  return {
    prime() {
      if (primed || typeof Audio === "undefined") return;
      const a = element(); if (!a.paused) return;
      const quiet = url = URL.createObjectURL(encodeWav(new Float32Array(400), 8000));
      a.src = quiet; void Promise.resolve(a.play()).then(() => { primed = true; }).catch(() => { /* the clip itself will tell */ });
    },
    async play(c, rate, done, heard, from = 0) {
      halt(); owner = me; now = c;
      const my = turn, end = () => { if (my !== turn) return; turn++; over = null; clearTimeout(dog); done(); };
      over = end;
      const a = element(), was = url;
      url = URL.createObjectURL(c.blob); a.src = url; if (was) URL.revokeObjectURL(was);
      a.defaultPlaybackRate = a.playbackRate = rate / c.spoken;
      if (from) a.currentTime = from / c.spoken;
      a.onended = end; a.onloadedmetadata = () => { if (from && a.currentTime < from / c.spoken - 0.2) a.currentTime = from / c.spoken; watch(); }; watch();
      a.onpause = () => {
        if (my !== turn || a.ended) return;
        const on = held?.(); if (on) a.onplay = () => { a.onplay = null; a.pause(); on(); };
      };
      let slow = 0;
      try {
        // a play() that never settles must not hang the voice
        await Promise.race([a.play(), new Promise<never>((_, no) => { slow = window.setTimeout(() => no(new Error("play timeout")), 4000); })]);
        if (my === turn) { a.onerror = end; heard?.(); }
        return;
      } catch {
        if (my !== turn) return;
        a.onended = a.onloadedmetadata = a.onpause = null; try { a.pause(); } catch { /* ignore */ }
      } finally { clearTimeout(slow); }
      try {
        ctx ??= new AudioContext();
        if (ctx.state === "suspended") await ctx.resume();
        const buf = await ctx.decodeAudioData(await c.blob.arrayBuffer()); if (my !== turn) return;
        src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.onended = end;
        src.start(0, from / c.spoken); watch(); heard?.();
      } catch { end(); }
    },
    pace(rate) {
      if (owner !== me || !el || !now || src || el.paused) return false;
      el.defaultPlaybackRate = el.playbackRate = rate / now.spoken; watch(); return true;
    },
    at: () => owner === me && el && now && !src ? el.currentTime * now.spoken : 0,
    stop() { if (owner === me) { halt(); owner = null; } },
  };
}
