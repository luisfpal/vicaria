// The lock screen, the notification and the headset's buttons: one card, fed from the sound that plays (sound.ts) and
// from nothing else. On Android it is a foreground service, which also keeps the page alive with the screen off; the
// other systems read the browser's media session. It is told of a change or a jump, never of every second.
import { clock, sound, skip, SKIP, type Sound } from "./sound";

interface Bridge { show(title: string, author: string, playing: boolean, busy: boolean, atMs: number, lenMs: number, rate: number): void; art(jpeg: string): void; stop(): void }
const bridge = () => (window as unknown as { VicariaMedia?: Bridge }).VicariaMedia;
const session = () => (navigator as Navigator & { mediaSession?: MediaSession }).mediaSession;

let sent = "", at = 0, when = 0, speed = 0, art = "", artOf = "", open: ((s: Sound) => void) | undefined;
const STILL_HERE = 600_000; // Android's service rests half an hour after the last word from a page that died

export function command(cmd: string) {
  const s = sound.get(); if (!s) return;
  if (cmd.startsWith("seek:")) { const ms = Number(cmd.slice(5)); if (ms >= 0) s.act.seek(ms / 1000); return; }
  if (cmd === "play") s.act.play();
  else if (cmd === "pause") s.act.pause();
  else if (cmd === "toggle") (s.playing ? s.act.pause : s.act.play)();
  else if (cmd === "back") skip(s, -SKIP);
  else if (cmd === "fwd") skip(s, SKIP);
  else if (cmd === "stop") s.act.stop();
  else if (cmd === "open") open?.(s);
}

// the cover of what sounds, as a small picture made on the page (now-playing.tsx): "" while it has none
export function setArt(id: string, jpeg: string) { artOf = id; if (jpeg !== art) { art = jpeg; bridge()?.art(jpeg); } sent = ""; tell(); }

export function tell(now = Date.now()) {
  const s = sound.get(), c = clock.get(), ms = session(), b = bridge();
  if (!s) {
    if (!sent) return;
    sent = ""; b?.stop();
    if (ms) { ms.metadata = null; ms.playbackState = "none"; }
    return;
  }
  // one-part items carry their title twice, and an answer has no author: the second line is left out, never repeated
  const author = s.author.trim() === s.title.trim() ? "" : s.author, len = Math.round(c.len);
  const busy = s.playing && !!s.busy, key = JSON.stringify([s.id, s.title, author, s.playing, busy, s.rate, len]);
  if (key === sent && now - when < STILL_HERE && Math.abs(c.at - (at + speed * (now - when) / 1000)) < 3) return;
  sent = key; at = c.at; when = now; speed = s.playing && !busy ? s.rate : 0;
  if (art && artOf !== s.id) { art = ""; b?.art(""); } // never the cover of the sound before
  b?.show(s.title, author, s.playing, busy, Math.round(c.at * 1000), len * 1000, s.rate);
  if (!ms || typeof MediaMetadata === "undefined") return;
  ms.metadata = new MediaMetadata({ title: s.title, artist: author, artwork: art ? [{ src: art, sizes: "512x512", type: "image/jpeg" }] : [] });
  ms.playbackState = s.playing ? "playing" : "paused";
  try { if (len > 0) ms.setPositionState?.({ duration: len, position: Math.min(Math.max(0, c.at), len), playbackRate: s.rate }); else ms.setPositionState?.(); } catch { /* a browser without it */ }
}

// toSound: a tap on the card shows what sounds
export function startCard(toSound?: (s: Sound) => void) {
  open = toSound;
  (window as unknown as { __vicMediaAction?: (cmd: string) => void }).__vicMediaAction = command;
  const ms = session(), on = (a: string, f: MediaSessionActionHandler) => { try { ms?.setActionHandler(a as MediaSessionAction, f); } catch { /* not in this browser */ } };
  on("play", () => command("play")); on("pause", () => command("pause")); on("stop", () => command("stop"));
  on("seekbackward", () => command("back")); on("seekforward", () => command("fwd"));
  on("seekto", d => { if (typeof d.seekTime === "number") command(`seek:${d.seekTime * 1000}`); });
  // a keyboard's or a headset's next and previous; on an iPhone or iPad they would replace the 15 second buttons
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  if (!ios) { on("previoustrack", () => command("back")); on("nexttrack", () => command("fwd")); }
  sound.sub(() => tell()); clock.sub(() => tell()); tell();
}
