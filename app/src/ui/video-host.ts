// The one YouTube player of the app, so a video keeps sounding when the reader leaves it, as YouTube does in Brave or
// a video podcast in Spotify. A page cannot move an iframe without reloading it, so the iframe never moves: it lives
// in a host at the top of the document, laid over the player's place in the reader (the slot) while the reader shows
// it. When the reader goes elsewhere it plays on unseen, and the app's own player is all that shows; coming back puts
// it over the slot again, still playing. On Android the page is told it is always visible (a document-start script in
// MainActivity, as Brave does), so it also goes on with the screen off.
import { clearVideoPos, computeVideoResume, loadVideoPos, rewindOnResume, saveVideoPos } from "../core/listen-state";
import { change, clampRate, ready, report, silence, sound, tick, type Sound } from "../core/sound";
import { lang as uiLang, t } from "../core/i18n";
import { toast } from "./state";
import { openYouTube } from "./watch-here";

export interface Vid { videoId: string; book: string; title: string; author: string }
const RATE_KEY = "vic:yt:rate", CC_KEY = "vic:yt:cc", MIN = 0.25, MAX = 2;
const saved = (k: string) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
const rateNow = () => (Number(saved(RATE_KEY)) > 0 ? clampRate(Number(saved(RATE_KEY)), MIN, MAX) : 1);
export const captions = () => saved(CC_KEY) === "1";

let host: HTMLDivElement | null = null, frame: HTMLIFrameElement | null = null, slot: HTMLElement | null = null;
let vid: Vid | null = null, raf = 0, last = "", savedAt = 0;
let at = 0, len = 0, playing = false, rested = false, restAt = 0, up = false, wish = false; // up: the embed answers; wish: play as soon as it does
let onBlocked: ((code: number) => void) | null = null;
// YouTube can refuse without a word to the page (it asks for a sign-in, inside its own picture): the player said
// "loading" for ever. After this long it stops and says so
let patience: ReturnType<typeof setTimeout> | undefined;
const WAIT = 15_000;
function refused() {
  if (!vid || playing) return;
  const v = vid; wish = false; change(idOf(v), { playing: false, busy: false });
  toast(t("video.silent"), { ms: 9000, action: { label: t("video.openYouTube"), run: () => openYouTube(v.videoId) } });
}
const idOf = (v: Vid) => `yt:${v.videoId}`;

// Pure builder for the YouTube embed URL. `startSec` is the place to open at, never the live position: a changed
// address reloads the video.
export function buildYouTubeEmbedUrl(o: { videoId: string; startSec?: number; cc?: boolean; uiLang?: string; origin?: string }): string {
  const start = o.startSec && o.startSec > 2 ? `&start=${Math.floor(o.startSec)}` : "";
  const cc = o.cc ? `&cc_load_policy=1&cc_lang_pref=${encodeURIComponent((o.uiLang || "en").slice(0, 2))}` : "";
  const origin = o.origin ? `&origin=${encodeURIComponent(o.origin)}` : "";
  return `https://www.youtube.com/embed/${o.videoId}?enablejsapi=1&rel=0&modestbranding=1&playsinline=1&iv_load_policy=3${cc}${start}${origin}`;
}
export function isYouTubeOrigin(origin: unknown): boolean {
  if (typeof origin !== "string") return false;
  try { return /(^|\.)youtube(-nocookie)?\.com$/i.test(new URL(origin).hostname); } catch { return false; }
}

// On Mac, Linux and iOS the app's page has no web address, and YouTube refuses an embed on it (error 153): there the
// embed sits in a page the app serves to itself (video_page.rs), which passes the messages on.
let served = "";
const needsServed = () => location.protocol === "tauri:";
async function serve() { const { invoke } = await import("@tauri-apps/api/core"); served = await invoke<string>("video_page"); }

const post = (m: object) => { try { frame?.contentWindow?.postMessage(JSON.stringify(m), "*"); } catch { /* gone */ } };
const cmd = (func: string, args: unknown[] = []) => post({ event: "command", func, args });

// ---- the engine: what the player's buttons do, and what the embed says ----
function about(v: Vid, on: boolean): Sound {
  return {
    kind: "video", id: idOf(v), to: `/book/${v.book}`, title: v.title, author: v.author, book: v.book, playing: on, rate: rateNow(), min: MIN, max: MAX,
    act: { play, pause: () => { clearTimeout(patience); wish = false; cmd("pauseVideo"); change(idOf(v), { playing: false, busy: false }); }, stop, seek, rate: setRate },
  };
}
const offer = () => { if (vid && slot) ready.set({ ...about(vid, false), at, len }); };

function play() {
  if (!vid) return;
  if (rested && at > 1) { at = rewindOnResume(at).sec; cmd("seekTo", [at, true]); }
  rested = false;
  report({ ...about(vid, true), busy: true }, { at, len });
  if (up) { cmd("setPlaybackRate", [rateNow()]); cmd("playVideo"); } else wish = true;
  clearTimeout(patience); patience = setTimeout(refused, WAIT);
}
function stop() {
  const v = vid;
  clearTimeout(patience); wish = false; cmd("pauseVideo"); playing = false;
  if (!slot) drop();
  if (v) silence(idOf(v));
  offer();
}
function seek(sec: number) {
  if (!vid) return;
  at = Math.max(0, Math.floor(sec)); rested = false;
  saveVideoPos(vid.videoId, at); cmd("seekTo", [at, true]); tick(idOf(vid), at, len);
  if (sound.get()?.id !== idOf(vid)) offer();
}
export function playAt(sec: number) { seek(sec); play(); }
function setRate(r: number) {
  save(RATE_KEY, String(r)); cmd("setPlaybackRate", [r]);
  if (vid) change(idOf(vid), { rate: r });
  const o = ready.get(); if (o?.kind === "video") ready.set({ ...o, rate: r });
}

function onMsg(e: MessageEvent) {
  if (!vid || !(isYouTubeOrigin(e.origin) || (served && e.source === frame?.contentWindow && served.startsWith(e.origin + "/")))) return;
  let d: { event?: string; info?: number | { currentTime?: number; duration?: number; playerState?: number } };
  try { d = typeof e.data === "string" ? JSON.parse(e.data) : e.data; } catch { return; }
  if (!d || typeof d !== "object") return;
  const v = vid, id = idOf(v);
  if (d.event === "onError" && typeof d.info === "number") { clearTimeout(patience); wish = false; playing = false; onBlocked?.(d.info); silence(id); ready.set(null); return; }
  if (d.event === "onReady") { answers(); return; }
  if (d.event !== "infoDelivery" || !d.info || typeof d.info !== "object") return;
  const i = d.info;
  if (typeof i.duration === "number" && i.duration > 0 && Math.round(i.duration) !== len) { len = Math.round(i.duration); if (!playing) offer(); }
  if (typeof i.currentTime === "number" && Number.isFinite(i.currentTime)) {
    if (playing || i.currentTime > 0) at = i.currentTime;
    tick(id, at, len);
    if (playing && at > 1 && Date.now() - savedAt > 4500) { savedAt = Date.now(); saveVideoPos(v.videoId, at); }
  }
  if (typeof i.playerState !== "number") return;
  if (i.playerState === 1) {
    clearTimeout(patience);
    // a few seconds back also from the video's own button and after a call, unless a place was chosen in between
    if (rested && at > 1 && Math.abs(at - restAt) < 2) cmd("seekTo", [at = rewindOnResume(at).sec, true]);
    playing = true; rested = false;
    // started from the video's own button, or from the player's
    if (sound.get()?.id === id) change(id, { playing: true, busy: false }); else report(about(v, true), { at, len });
  } else if (i.playerState === 3) { change(id, { busy: true }); clearTimeout(patience); patience = setTimeout(refused, WAIT); }
  else if (i.playerState === 0) {
    playing = false; at = 0; rested = false; clearVideoPos(v.videoId);
    if (!slot) drop();
    offer(); silence(id, true);
  } else if (i.playerState === 2) {
    playing = false; rested = true; restAt = at; if (at > 1) saveVideoPos(v.videoId, at);
    change(id, { playing: false, busy: false });
  }
}
function answers() {
  up = true; cmd("setPlaybackRate", [rateNow()]);
  if (wish) { wish = false; cmd("playVideo"); }
}
const keep = () => { if (vid && at > 1) saveVideoPos(vid.videoId, at); };

// ---- the picture: the iframe over the slot, or playing on out of sight ----

// Follow the slot: absolute in the page (it scrolls with the text at no cost), fixed when the slot is (full screen)
function follow() {
  cancelAnimationFrame(raf);
  const step = () => {
    if (!slot || !host) return;
    if (slot.isConnected) {
      const r = slot.getBoundingClientRect();
      // pinned under the header while it plays (a sticky dock): fixed, so scrolling never makes it lag a frame; only
      // full screen goes above the reader's panels
      const dock = slot.closest<HTMLElement>(".yt-dock"), st = dock && getComputedStyle(dock);
      const full = !!slot.closest(".cinema");
      const stuck = st?.position === "sticky" && Math.abs(dock!.getBoundingClientRect().top - parseFloat(st.top)) < 1;
      const fixed = full || stuck;
      const top = fixed ? r.top : r.top + scrollY, left = fixed ? r.left : r.left + scrollX;
      const s = `${full}|${fixed}|${top}|${left}|${r.width}|${r.height}`;
      if (s !== last) {
        last = s;
        Object.assign(host.style, { position: fixed ? "fixed" : "absolute", top: `${top}px`, left: `${left}px`, width: `${r.width}px`, height: `${r.height}px` });
        host.classList.toggle("cinema", full);
      }
    }
    raf = requestAnimationFrame(step);
  };
  step();
}

function load(cc: boolean, tried = false) {
  if (needsServed() && !served && !tried) { const v = vid; frame?.remove(); frame = null; up = false; void serve().catch(console.warn).then(() => { if (vid === v && !frame) load(cc, true); }); return; }
  const v = vid!, f = document.createElement("iframe");
  frame?.remove(); frame = f; up = false; len = 0;
  const local = location.hostname === "localhost" || location.hostname === "127.0.0.1", inApp = needsServed();
  const src = buildYouTubeEmbedUrl({ videoId: v.videoId, startSec: at, cc, uiLang, origin: !inApp && (location.protocol === "https:" || local) ? location.origin : undefined });
  Object.assign(f, {
    src: served ? `${served}#${encodeURIComponent(src.split("/embed/")[1])}` : src,
    title: v.title, referrerPolicy: "strict-origin-when-cross-origin", allowFullscreen: true,
  });
  // a page isolated for the models' threads (sw.template.js) may only frame another site this way; without it the
  // browser says "www.youtube.com refused to connect" from the second visit on
  if (self.crossOriginIsolated) f.setAttribute("credentialless", "");
  f.setAttribute("allow", "accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture; web-share");
  // an embed that never says it is ready still obeys after a moment
  f.addEventListener("load", () => { post({ event: "listening" }); setTimeout(() => { if (frame === f && !up) answers(); }, 900); });
  host!.replaceChildren(f);
}
function drop() { clearTimeout(patience); wish = false; frame?.remove(); frame = null; vid = null; playing = false; host?.classList.remove("away"); }

// the reader shows this video: the same iframe when it is already playing it, else a new one at the saved place
export function show(el: HTMLElement, v: Vid, blocked: (code: number) => void) {
  if (!host) {
    host = document.createElement("div"); host.className = "yt-host"; document.body.append(host);
    addEventListener("message", onMsg); addEventListener("pagehide", keep);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") keep(); });
    // out of sight and replaced by another episode or book: it is closed. An answer read over it only pauses it
    sound.sub(s => { if (!slot && vid && s && s.kind !== "speech" && s.id !== idOf(vid)) drop(); });
  }
  const same = !!frame && vid?.videoId === v.videoId;
  if (vid && !same) { const old = idOf(vid); drop(); silence(old); }
  slot = el; last = ""; vid = v; onBlocked = blocked;
  if (!same) { at = computeVideoResume(loadVideoPos(v.videoId)).sec; rested = false; load(captions()); }
  else change(idOf(v), { to: `/book/${v.book}`, book: v.book, title: v.title, author: v.author });
  host.classList.remove("away", "hidden");
  offer(); follow();
}
// the reader no longer shows it: a playing video goes on unseen; anything else is closed
export function leave(el: HTMLElement) {
  if (slot !== el) return;
  slot = null; onBlocked = null; cancelAnimationFrame(raf); ready.set(null); keep();
  if (!playing || !host) { const v = vid; drop(); if (v) silence(idOf(v)); return; }
  host.removeAttribute("style"); host.classList.add("away"); host.classList.remove("cinema");
}
// a player that cannot play here (the owner allows it only on YouTube) leaves its card in the reader visible
export function hide(on: boolean) { host?.classList.toggle("hidden", on); }
export function setCaptions(on: boolean) {
  save(CC_KEY, on ? "1" : "0"); if (!vid || !frame) return;
  wish = playing; load(on);
}
