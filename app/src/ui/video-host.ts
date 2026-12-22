// One YouTube player for the whole app, so a video keeps sounding when the reader leaves it, as YouTube does in Brave
// or a video podcast in Spotify. A page cannot move an iframe without reloading it, so the iframe never moves: it lives
// in a host at the top of the document, laid over the player's place in the reader (the slot) while the reader shows
// it. When the reader goes elsewhere it plays on unseen, out of the way, and the now-playing bar is all that shows;
// coming back puts it over the slot again, still playing. On Android the page is told it is always visible (a
// document-start script in MainActivity, as Brave does), so it also goes on with the screen off.
import { clearVideoPos, saveVideoPos } from "../core/listen-state";
import { claimSound } from "../core/one-sound";
import { isYouTubeOrigin } from "./video-player";
import { updateBackgroundMedia } from "../ai/speak";

const np = (f: (m: typeof import("./now-playing")) => void) => void import("./now-playing").then(f).catch(() => {});

let host: HTMLDivElement | null = null;
let frame: HTMLIFrameElement | null = null;
let key = "";
let slot: HTMLElement | null = null;
let raf = 0;
let last = "";
let away: { videoId: string; bookId: string; title: string; author: string; playing: boolean } | null = null;
let curSec = 0;

export const cmd = (func: string, args: unknown[] = []) => {
  try { frame?.contentWindow?.postMessage(JSON.stringify({ event: "command", func, args }), "*"); } catch { /* gone */ }
};

// Follow the slot: absolute in the page (it scrolls with the text at no cost), fixed when the slot is (cinema)
function follow() {
  cancelAnimationFrame(raf);
  const step = () => {
    if (!slot || !host) return;
    if (slot.isConnected) {
      const r = slot.getBoundingClientRect();
      // pinned under the header while it plays (a sticky dock): fixed, so scrolling never makes it lag a frame;
      // only real cinema mode gets the .cinema z-index so sticky videos never cover reader drawers or popovers
      const dock = slot.closest<HTMLElement>(".yt-dock"), st = dock && getComputedStyle(dock);
      const inCinema = !!slot.closest(".cinema");
      const stuck = st?.position === "sticky" && Math.abs(dock!.getBoundingClientRect().top - parseFloat(st.top)) < 1;
      const fixed = inCinema || stuck;
      const top = fixed ? r.top : r.top + scrollY, left = fixed ? r.left : r.left + scrollX;
      const s = `${inCinema}|${fixed}|${top}|${left}|${r.width}|${r.height}`;
      if (s !== last) {
        last = s;
        Object.assign(host.style, { position: fixed ? "fixed" : "absolute", top: `${top}px`, left: `${left}px`, width: `${r.width}px`, height: `${r.height}px` });
        host.classList.toggle("cinema", inCinema);
      }
    }
    raf = requestAnimationFrame(step);
  };
  step();
}

// The player for `videoId` over `el`: the same iframe when it is already playing this video (fresh is false)
export function frameFor(el: HTMLElement, videoId: string, cc: boolean, src: string, title: string, onLoad: () => void): { frame: HTMLIFrameElement; fresh: boolean; playing: boolean; curSec: number } {
  if (!host) {
    host = document.createElement("div");
    host.className = "yt-host";
    document.body.append(host);
  }
  const k = `${videoId}|${cc}`;
  const fresh = k !== key || !frame;
  if (fresh) {
    if (away) updateBackgroundMedia(null);
    frame?.remove();
    const f = frame = document.createElement("iframe");
    Object.assign(f, { src, title, referrerPolicy: "strict-origin-when-cross-origin", allowFullscreen: true });
    f.setAttribute("allow", "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share");
    f.addEventListener("load", onLoad);
    host.replaceChildren(f);
    key = k;
    curSec = 0;
  }
  const playing = !fresh && !!away?.playing;
  const sec = !fresh ? Math.floor(curSec) : 0;
  away = null;
  removeEventListener("message", onMsg);
  np(m => m.clearNowPlaying("video"));
  host.classList.remove("away", "hidden");
  slot = el; last = "";
  follow();
  return { frame: frame!, fresh, playing, curSec: sec };
}

// a player that cannot play here (the owner allows it only on YouTube) leaves its card in the reader visible
export function hide(on: boolean) { host?.classList.toggle("hidden", on); }

// The reader no longer shows the slot: a playing video goes on unseen; anything else is closed
// the lock screen and the notification while the reader is elsewhere: on Android its media service is what keeps the
// page alive with the screen off
function lockScreen() {
  const a = away; if (!a) return;
  updateBackgroundMedia(
    { title: a.title, subtitle: a.author, playing: a.playing, artwork: `https://i.ytimg.com/vi/${a.videoId}/hqdefault.jpg` },
    { onPlay: () => cmd("playVideo"), onPause: () => cmd("pauseVideo"), onStop: () => { cmd("pauseVideo"); close(); },
      onBack: () => cmd("seekTo", [Math.max(0, curSec - 10), true]), onFwd: () => cmd("seekTo", [curSec + 15, true]) },
  );
}

export function release(el: HTMLElement, playing: { videoId: string; bookId: string; title: string; author: string } | null) {
  if (slot !== el) return;
  slot = null; cancelAnimationFrame(raf);
  if (!playing || !host) { close(); return; }
  host.removeAttribute("style");
  host.classList.add("away");
  host.classList.remove("cinema");
  away = { ...playing, playing: true };
  claimSound("video", () => { cmd("pauseVideo"); close(); });
  addEventListener("message", onMsg);
  lockScreen();
  np(m => m.setNowPlaying({
    kind: "video", bookId: playing.bookId, title: playing.title, playing: true,
    toggle: () => cmd(away?.playing ? "pauseVideo" : "playVideo"),
    stop: () => { cmd("pauseVideo"); close(); },
  }));
}

export function close() {
  if (away) updateBackgroundMedia(null);
  frame?.remove(); frame = null; key = ""; away = null;
  host?.classList.remove("away");
  removeEventListener("message", onMsg);
  np(m => m.clearNowPlaying("video"));
}

// while the reader is elsewhere: the place is kept and the bar knows whether it plays
function onMsg(e: MessageEvent) {
  if (!away || !isYouTubeOrigin(e.origin) || typeof e.data !== "string") return;
  let d: { event?: string; info?: { currentTime?: number; playerState?: number } };
  try { d = JSON.parse(e.data); } catch { return; }
  if (d.event !== "infoDelivery" || !d.info) return;
  const a = away;
  if (typeof d.info.currentTime === "number") curSec = d.info.currentTime;
  if (curSec > 1) saveVideoPos(a.videoId, Math.floor(curSec));
  if (typeof d.info.playerState === "number") {
    if (d.info.playerState === 0) { clearVideoPos(a.videoId); close(); return; }
    const on = d.info.playerState === 1;
    if (on !== a.playing) { a.playing = on; lockScreen(); }
    np(m => m.updateNowPlaying("video", { playing: on }));
  }
}
