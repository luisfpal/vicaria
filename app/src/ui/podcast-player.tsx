// A podcast episode's own audio. One audio element lives for the whole session and keeps sounding when the reader
// leaves the episode, as a podcast app does; what is on screen and on the lock screen comes from core/sound.ts. The
// open episode is only offered to the player: nothing is fetched, and nothing that sounds is stopped, before play.
import { useEffect, useRef, useState } from "preact/hooks";
import type { JobState } from "./podcast-import";
import { t } from "../core/i18n";
import "../core/i18n-reader";
import "../core/i18n-more";
import { computeVideoResume, loadVideoPos, podKey, saveVideoPos, clearVideoPos, rewindOnResume } from "../core/listen-state";
import { change, clampRate, report, ready, silence, sound, tick, type Sound } from "../core/sound";

const RATE_KEY = "vic:pod:rate", MIN = 0.5, MAX = 3;

interface Ep { url: string; book: string; title: string; author: string; len: number }
let el: HTMLAudioElement | null = null;
let ep: Ep | null = null;  // the episode the element holds
let want = -1;             // where it must start, until the file is open and can be told
let rested = false;        // paused since it was last heard: playing again goes back a few seconds
let savedAt = 0;
const STALLED = 2000;

const savedRate = () => { try { const v = Number(localStorage.getItem(RATE_KEY)); if (v > 0) return clampRate(v, MIN, MAX); } catch { /* ignore */ } return 1; };
const length = () => el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : ep?.len ?? 0;
const idNow = () => (ep ? podKey(ep.url) : "");
const at = () => (want >= 0 ? want : el?.currentTime ?? 0);

function element(): HTMLAudioElement {
  if (el) return el;
  const a = el = new Audio();
  a.preload = "none";
  const keep = () => { if (at() > 1) saveVideoPos(idNow(), at()); };
  const busy = (on: boolean) => () => { if (sound.get()?.busy !== on) change(idNow(), { busy: on }); };
  a.addEventListener("loadedmetadata", () => { if (want >= 0 && Math.abs(a.currentTime - want) > 1) a.currentTime = want; want = -1; tick(idNow(), a.currentTime, length()); });
  // time moving on is the only proof that it sounds: WebKitGTK says "playing" over a host that has sent nothing, and
  // after a jump never says it
  let was = 0, moved = 0;
  setInterval(() => { if (!a.paused && Date.now() - moved > STALLED) busy(true)(); }, 1000);
  a.addEventListener("timeupdate", () => {
    if (a.readyState < 1 || want >= 0) return;
    if (!a.paused && !a.seeking && a.currentTime > was && a.currentTime - was < 8) { moved = Date.now(); busy(false)(); }
    was = a.currentTime;
    tick(idNow(), a.currentTime, length());
    if (Date.now() - savedAt > 5000) { savedAt = Date.now(); keep(); }
  });
  a.addEventListener("waiting", busy(true));
  a.addEventListener("play", () => {
    moved = Date.now();
    if (rested) { rested = false; a.currentTime = rewindOnResume(a.currentTime).sec; } // given back by the system after a call
    change(idNow(), { playing: true, note: null });
  });
  a.addEventListener("pause", () => { if (!a.paused) return; rested = true; keep(); change(idNow(), { playing: false, busy: false }); again(); });
  a.addEventListener("ended", () => { const id = idNow(); clearVideoPos(id); a.currentTime = 0; rested = false; again(); silence(id, true); });
  a.addEventListener("error", () => { if (ep) change(idNow(), { playing: false, busy: false, note: failed(ep) }); });
  addEventListener("pagehide", keep);
  return a;
}
const failed = (e: Ep) => ({ text: t("episode.audioFailed"), label: t("episode.tryAgain"), run: () => play(e) });

function about(e: Ep, playing: boolean): Sound {
  return {
    kind: "podcast", id: podKey(e.url), to: `/book/${e.book}`, title: e.title, author: e.author, book: e.book, playing, rate: savedRate(), min: MIN, max: MAX,
    act: { play: () => play(e), pause: () => el?.pause(), stop: () => { el?.pause(); again(); silence(podKey(e.url)); }, seek: s => seek(e, s), rate: r => setRate(e, r) },
  };
}

// play from a place, or from where it was left, a few seconds back so the listener finds the thread
function play(e: Ep, from?: number) {
  const a = element(), id = podKey(e.url);
  let start = from;
  if (ep?.url !== e.url) {
    if (ep && at() > 1) saveVideoPos(idNow(), at());
    a.pause(); a.src = e.url; want = -1; rested = false;
    start ??= resumeAt(id);
  } else {
    if (a.error) { start ??= a.currentTime || loadVideoPos(id)?.sec; a.src = e.url; }
    start ??= rested ? rewindOnResume(at()).sec : a.currentTime < 1 && want < 0 ? resumeAt(id) : undefined;
  }
  ep = e; rested = false; explicit.delete(id);
  if (start !== undefined) { if (a.readyState >= 1) a.currentTime = start; else { want = start; try { a.currentTime = start; } catch { /* told once the file is open */ } } }
  a.defaultPlaybackRate = a.playbackRate = savedRate();
  report({ ...about(e, true), busy: a.readyState < 3 }, { at: at(), len: length() });
  void a.play().catch(err => { if ((err as Error).name !== "AbortError") change(id, { playing: false, busy: false, note: failed(e) }); });
}

// a place chosen by hand before play is where it starts, to the second; one left by listening starts a little earlier
const explicit = new Set<string>();
const resumeAt = (id: string) => { const s = loadVideoPos(id); return explicit.has(id) ? s?.sec ?? 0 : computeVideoResume(s).sec; };
function seek(e: Ep, sec: number) {
  const id = podKey(e.url);
  if (sound.get()?.id === id && el && ep?.url === e.url) {
    const s = Math.max(0, Math.min((length() || Infinity) - 1, sec));
    if (el.readyState >= 1) el.currentTime = s; else want = s;
    rested = false; tick(id, s, length()); saveVideoPos(id, s);
  } else {
    explicit.add(id); if (sec > 1) saveVideoPos(id, sec); else clearVideoPos(id);
    const r = ready.get(); if (r?.id === id) ready.set({ ...r, at: sec });
  }
}
function setRate(e: Ep, r: number) {
  try { localStorage.setItem(RATE_KEY, String(r)); } catch { /* ignore */ }
  if (el) el.defaultPlaybackRate = el.playbackRate = r;
  change(podKey(e.url), { rate: r });
  const o = ready.get(); if (o?.id === podKey(e.url)) ready.set({ ...o, rate: r });
}
// the open page offers it again from where it is now
function again() { if (ep && ready.get()?.id === idNow()) offer(ep); }
function offer(e: Ep) { ready.set({ ...about(e, false), at: resumeAt(podKey(e.url)), len: e.len }); }

// the episode's copy with a transcript takes the old one's place, also while the reader is elsewhere
export function retarget(oldId: string, newId: string) {
  if (ep?.book !== oldId) return;
  ep = { ...ep, book: newId };
  change(idNow(), { to: `/book/${newId}`, book: newId, act: about(ep, false).act });
}

// The episode in the reader: offered to the player, and, while it has no transcript yet, the device writing one (on
// its own once the model is there)
export function Episode({ audioUrl, lengthSec, title, author, seekTo, sourceUrl, bookId, needsWords }: {
  audioUrl: string;
  lengthSec?: number;
  title: string;
  author: string;
  seekTo: { sec: number; seq: number } | null;
  sourceUrl?: string;
  bookId: string;
  needsWords: boolean;
}) {
  const me = useRef<Ep>(null!);
  me.current = { url: audioUrl, book: bookId, title, author, len: lengthSec || 0 };
  useEffect(() => { offer(me.current); return () => ready.set(null); }, [audioUrl, bookId, title, author]);
  useEffect(() => { if (seekTo) play(me.current, Math.max(0, seekTo.sec)); }, [seekTo?.seq]);
  const [job, setJob] = useState<JobState | null>(null);
  useEffect(() => {
    if (!needsWords || !sourceUrl) { setJob(null); return; }
    let live = true, off = () => {};
    void import("./podcast-import").then(async m => {
      if (!live) return;
      const sync = async () => { const st = await m.jobState(sourceUrl); if (live) setJob(st); };
      off = m.onJobs(() => void sync());
      const st = await m.jobState(sourceUrl);
      if (!live) return;
      setJob(st);
      if (st.kind === "idle") m.writeTranscript(sourceUrl, bookId);
    }).catch(() => {});
    return () => { live = false; off(); };
  }, [needsWords, sourceUrl, bookId]);
  const write = () => { if (sourceUrl) void import("./podcast-import").then(m => m.writeTranscript(sourceUrl, bookId)).catch(() => {}); };
  return needsWords && job && job.kind !== "idle" ? <TranscriptStatus state={job} onWrite={write} /> : null;
}

const mbOf = (n: number) => `${Math.round(n / 1e6)} MB`;

// While the episode has no transcript yet: what is happening, in one line
function TranscriptStatus({ state, onWrite }: { state: JobState; onWrite: () => void }) {
  if (state.kind === "writing" || state.kind === "model") {
    const label = state.waiting ? t("episode.waiting", { pct: state.pct }) : state.kind === "writing" ? t("episode.writing", { pct: state.pct }) : t("episode.model", { pct: state.pct });
    return <div class="pod-status" role="status"><p>{label}</p><progress max={100} value={state.pct} /></div>;
  }
  if (state.kind === "noEngine") return <div class="pod-status" role="status"><p>{t("episode.inApp")}</p></div>;
  const line = state.kind === "needsModel" ? t("episode.none") : state.kind === "waitsWifi" ? t("episode.waitsWifi") : t("episode.failed");
  const button = state.kind === "needsModel" ? t("episode.writeHere", { size: mbOf(state.size) }) : state.kind === "waitsWifi" ? t("episode.writeNow") : t("episode.tryAgain");
  return (
    <div class="pod-status" role="status">
      <p>{line}{state.kind === "failed" && state.why && <span class="muted small"> ({state.why})</span>}</p>
      <button type="button" class="btn small" onClick={onWrite}>{button}</button>
    </div>
  );
}
