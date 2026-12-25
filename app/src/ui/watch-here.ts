// A video its owner keeps off other sites still plays as YouTube's own page, inside Vicaria: an overlay on Android
// (WatchOverlay.kt, screen off included), a window trimmed to the player on a computer (watch_youtube in lib.rs). Both
// say the second reached and when they close; a video watched to its end opens at its start. The overlay is a sound like
// any other: the lock screen shows it with its cover, and its buttons work.
import { t } from "../core/i18n";
import "../core/i18n-more";
import { clearVideoPos, computeVideoResume, loadVideoPos, rewindOnResume, saveVideoPos } from "../core/listen-state";
import { change, clock, hush, report, silence, sound, tick } from "../core/sound";
import { toast } from "./state";
import { isAndroidNative, isNative } from "./platform";
import type { Vid } from "./video-host";

interface Host { open(id: string, sec: number): boolean; command(cmd: string): void }
interface Page { VicariaWatchHost?: Host; __vicWatchTime?: (sec: number, playing: boolean, len: number, rate: number) => void; __vicWatchDone?: (sec: number, ended: boolean, which: string) => void }
const page = () => window as unknown as Page;
const computer = () => isNative() && !isAndroidNative();
export const canWatchHere = () => !!page().VicariaWatchHost || computer();
const from = (id: string) => computeVideoResume(loadVideoPos(id)).sec;
export const openYouTube = (id: string, sec = from(id)) => { const s = Math.floor(sec); void import("../ai/openrouter").then(m => m.openExternal(`https://www.youtube.com/watch?v=${id}${s > 2 ? `&t=${s}s` : ""}`)).catch(console.warn); };

let apart = () => {};
export function watchHere(v: Vid, sec = from(v.videoId)) {
  const id = v.videoId, w = page(), host = w.VicariaWatchHost, start = Math.floor(sec);
  let kept = 0;
  const reached = (s: number) => { if (Date.now() - kept > 4000) { kept = Date.now(); saveVideoPos(id, s); } };
  const closed = (s: number, ended: boolean) => { if (ended) clearVideoPos(id); else saveVideoPos(id, s); };
  if (host) {
    const me = `yt:${id}`, seek = (s: number) => host.command(`seek:${Math.max(0, Math.round(s * 1000))}`);
    let rested = false;
    w.__vicWatchTime = (s, playing, len, rate) => {
      const now = sound.get(); if (now?.id !== me) return;
      if (now.playing !== playing || now.busy || now.rate !== rate) change(me, { playing, busy: false, rate });
      tick(me, s, len); reached(s);
    };
    w.__vicWatchDone = (s, ended, which) => {
      if (which !== id) { if (ended) clearVideoPos(which); else saveVideoPos(which, s); return; } // the one before, which made room for this one
      w.__vicWatchTime = w.__vicWatchDone = undefined; closed(s, ended); silence(me, ended);
    };
    report({
      kind: "video", id: me, to: `/book/${v.book}`, title: v.title, author: v.author, book: v.book, playing: true, busy: true, rate: 1, min: 0.25, max: 2,
      act: {
        play: () => { if (rested) seek(rewindOnResume(clock.get().at).sec); rested = false; host.command("play"); },
        pause: () => { rested = true; host.command("pause"); },
        stop: () => host.command("stop"), seek: s => { rested = false; seek(s); }, rate: r => host.command(`rate:${r}`),
      },
    }, { at: start, len: 0 }); // first, so that the one before is paused, and not this one
    if (!host.open(id, start)) silence(me);
    return;
  }
  hush();
  // a window with no network is a blank page (the phone's overlay says so and tries again by itself)
  if (!navigator.onLine) { toast(t("video.offline")); return; }
  apart();
  void (async () => {
    const [{ invoke }, { listen }] = await Promise.all([import("@tauri-apps/api/core"), import("@tauri-apps/api/event")]);
    const offTime = await listen<number>("watch-time", e => reached(e.payload));
    const offDone = await listen<{ sec: number; ended: boolean }>("watch-done", e => { closed(e.payload.sec, e.payload.ended); offTime(); offDone(); });
    apart = () => { offTime(); offDone(); }; // the one window goes on to the next video
    await invoke("watch_youtube", { id, start, title: v.title || "YouTube" }).catch(() => { offTime(); offDone(); openYouTube(id, sec); });
  })();
}
