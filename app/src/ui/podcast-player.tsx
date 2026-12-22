// A podcast episode's own audio, played in the reader: one bar with play, back 15 s, forward 30 s, the position and
// the speed, held under the header while the transcript scrolls (Ask is the header's). One audio element lives for the
// whole session and keeps sounding when the reader leaves the episode, as a podcast app does: its place is saved by the
// element itself, and the now-playing bar (now-playing.tsx) pauses it or brings the reader back.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import type { JobState } from "./podcast-import";
import { t } from "../core/i18n";
import "../core/i18n-reader";
import "../core/i18n-more";
import { formatTimestamp } from "../core/article";
import { computeVideoResume, loadVideoPos, saveVideoPos, clearVideoPos } from "../core/listen-state";
import { updateBackgroundMedia } from "../ai/speak";
import { claimSound } from "../core/one-sound";
import { toast } from "./state";
import { SpeedPicker, clampRate } from "./speed-picker";

const RATE_KEY = "vic:pod:rate";

// the place in an episode is kept by its file (without the query, which ad trackers change on every request)
export const posKey = (url: string) => {
  let h = 5381;
  for (const c of url.split("?")[0]) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return `pod:${h.toString(36)}`;
};

let el: HTMLAudioElement | null = null;
let elUrl = "";
// what the element is playing, for the now-playing bar and its saved place, wherever the reader is
let meta = { bookId: "", title: "" };
let savedAt = 0;
const np = (f: (m: typeof import("./now-playing")) => void) => void import("./now-playing").then(f).catch(() => {});
function audioFor(url: string): HTMLAudioElement {
  // nothing is fetched before play: an imported file names its own audio address, and opening it must not call out
  if (!el) {
    const a = el = new Audio();
    a.preload = "none";
    const save = () => { if (a.currentTime > 1) saveVideoPos(posKey(elUrl), a.currentTime); };
    a.addEventListener("timeupdate", () => { if (Date.now() - savedAt > 5000) { savedAt = Date.now(); save(); } });
    a.addEventListener("pause", save);
    addEventListener("pagehide", save);
    a.addEventListener("play", () => np(m => m.setNowPlaying({
      kind: "podcast", ...meta, playing: true, toggle: togglePodcast,
      stop: () => { a.pause(); updateBackgroundMedia(null); },
    })));
    a.addEventListener("pause", () => np(m => m.updateNowPlaying("podcast", { playing: false })));
    a.addEventListener("ended", () => { clearVideoPos(posKey(elUrl)); np(m => m.clearNowPlaying("podcast")); });
  }
  if (elUrl !== url) { el.pause(); el.src = url; elUrl = url; }
  return el;
}

// the episode's copy with a transcript takes the old one's place, also while the reader is elsewhere
export function retarget(oldId: string, newId: string) {
  if (meta.bookId !== oldId) return;
  meta = { ...meta, bookId: newId };
  np(m => m.updateNowPlaying("podcast", { bookId: newId }));
}

// The header's Listen button on an episode: the episode itself, not a voice reading its transcript
export function togglePodcast(): boolean {
  if (!el || !elUrl) return false;
  if (el.paused) void el.play().catch(() => toast(t("episode.audioFailed")));
  else el.pause();
  return true;
}

function savedRate(): number {
  try { const v = Number(localStorage.getItem(RATE_KEY)); if (v > 0) return clampRate(v, 0.5, 3); } catch { /* ignore */ }
  return 1;
}

export function PodcastPlayer({ audioUrl, lengthSec, title, author, seekTo, onTime, bookId }: {
  audioUrl: string;
  bookId: string;
  lengthSec?: number;
  title: string;
  author: string;
  seekTo: { sec: number; seq: number } | null;
  onTime?: (sec: number) => void;
}) {
  const key = posKey(audioUrl);
  const a = audioFor(audioUrl);
  meta = { bookId, title };
  useEffect(() => { np(m => m.updateNowPlaying("podcast", { bookId, title })); }, [bookId]);
  const [playing, setPlaying] = useState(!a.paused);
  const [cur, setCur] = useState(a.currentTime || 0);
  const [dur, setDur] = useState(Number.isFinite(a.duration) ? a.duration : lengthSec || 0);
  const [rate, setRate] = useState(savedRate);
  const [failed, setFailed] = useState(false);
  const resumed = useRef(false);

  useEffect(() => {
    setDur(Number.isFinite(a.duration) ? a.duration : lengthSec || 0);
    // the saved place shows at once, not 0:00 while the file is still being fetched
    setCur(a.currentTime > 1 ? a.currentTime : computeVideoResume(loadVideoPos(key)).sec);
    resumed.current = false;
    a.playbackRate = rate;
    const resume = () => {
      if (resumed.current || a.currentTime > 1) return;
      resumed.current = true;
      const r = computeVideoResume(loadVideoPos(key));
      if (r.sec > 2) { a.currentTime = r.sec; setCur(r.sec); if (r.rewound) toast(t("video.resumed")); }
    };
    const onMeta = () => { if (Number.isFinite(a.duration)) setDur(a.duration); resume(); };
    const onTimeUp = () => { if (a.readyState < 1) return; setCur(a.currentTime); onTime?.(a.currentTime); };
    const onPlay = () => { setPlaying(true); setFailed(false); claimSound("podcast", () => a.pause()); };
    const onPause = () => setPlaying(false);
    const onEnd = () => setPlaying(false);
    const onErr = () => { setFailed(true); setPlaying(false); };
    a.addEventListener("loadedmetadata", onMeta);
    a.addEventListener("timeupdate", onTimeUp);
    a.addEventListener("play", onPlay);
    a.addEventListener("pause", onPause);
    a.addEventListener("ended", onEnd);
    a.addEventListener("error", onErr);
    if (a.readyState >= 1) onMeta();
    return () => {
      a.removeEventListener("loadedmetadata", onMeta);
      a.removeEventListener("timeupdate", onTimeUp);
      a.removeEventListener("play", onPlay);
      a.removeEventListener("pause", onPause);
      a.removeEventListener("ended", onEnd);
      a.removeEventListener("error", onErr);
    };
  }, [audioUrl]);

  const play = () => {
    // the first press resumes where the reader left off, before the file has said how long it is
    if (!resumed.current && a.currentTime < 1) {
      const r = computeVideoResume(loadVideoPos(key));
      resumed.current = true;
      if (r.sec > 2) a.currentTime = r.sec;
    }
    a.playbackRate = rate;
    void a.play().catch(() => { setFailed(true); toast(t("episode.audioFailed")); });
  };
  const pause = () => a.pause();
  const nudge = (d: number) => { a.currentTime = Math.max(0, Math.min((dur || Infinity) - 1, a.currentTime + d)); setCur(a.currentTime); };

  useEffect(() => {
    if (!seekTo) return;
    resumed.current = true;
    a.currentTime = Math.max(0, seekTo.sec);
    setCur(seekTo.sec);
    play();
  }, [seekTo?.seq]);

  useEffect(() => {
    if (!playing && cur < 1) return;
    updateBackgroundMedia({ title, subtitle: author, playing }, { onPlay: play, onPause: pause, onStop: pause, onBack: () => nudge(-15), onFwd: () => nudge(30) });
  }, [playing, title, author]);

  const pickRate = (next: number) => {
    setRate(next);
    a.playbackRate = next;
    try { localStorage.setItem(RATE_KEY, String(next)); } catch { /* ignore */ }
  };

  return (
    <section class="pod-bar" dir="ltr" aria-label={t("episode.player")}>
      <button type="button" class="pod-play" onClick={playing ? pause : play} aria-label={playing ? t("listen.pause") : t("listen.play")}>
        {playing
          ? <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="3.4" y="2.5" width="3.3" height="11" rx="1.1" fill="currentColor" /><rect x="9.3" y="2.5" width="3.3" height="11" rx="1.1" fill="currentColor" /></svg>
          : <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.6a.8.8 0 0 1 1.2-.7l8 5.4a.8.8 0 0 1 0 1.4l-8 5.4a.8.8 0 0 1-1.2-.7z" fill="currentColor" /></svg>}
      </button>
      <button type="button" class="pod-skip" onClick={() => nudge(-15)} aria-label={t("episode.back15")}>−15</button>
      <button type="button" class="pod-skip" onClick={() => nudge(30)} aria-label={t("episode.fwd30")}>+30</button>
      <input class="pod-seek" type="range" min={0} max={Math.max(1, Math.floor(dur))} step={1} value={Math.floor(cur)} aria-label={t("episode.seek")} aria-valuetext={formatTimestamp(cur)}
        onInput={e => { const v = Number((e.currentTarget as HTMLInputElement).value); a.currentTime = v; setCur(v); }} />
      <span class="pod-time">{failed ? t("episode.audioFailed") : `${formatTimestamp(cur)}${dur ? ` / ${formatTimestamp(dur)}` : ""}`}</span>
      <SpeedPicker rate={rate} onRate={pickRate} class="pod-rate" />
    </section>
  );
}

// The episode in the reader: its bar, the paragraph being heard marked quietly so a reader can follow the
// conversation, and, while it has no transcript yet, the device writing one (on its own once the model is there)
export function Episode({ audioUrl, lengthSec, title, author, seekTo, sourceUrl, bookId, needsWords, prose }: {
  audioUrl: string;
  lengthSec?: number;
  title: string;
  author: string;
  seekTo: { sec: number; seq: number } | null;
  sourceUrl?: string;
  bookId: string;
  needsWords: boolean;
  prose: RefObject<HTMLElement | null>;
}) {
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
  const nowEl = useRef<HTMLElement | null>(null);
  const markNow = useCallback((t: number) => {
    const root = prose.current; if (!root) return;
    let pick: HTMLElement | null = null;
    for (const b of root.querySelectorAll<HTMLElement>("p[data-yt-sec]")) { if (Number(b.dataset.ytSec) <= t + 0.5) pick = b; else break; }
    if (pick === nowEl.current) return;
    nowEl.current?.classList.remove("pod-now");
    pick?.classList.add("pod-now");
    nowEl.current = pick;
  }, [prose]);
  const write = () => { if (sourceUrl) void import("./podcast-import").then(m => m.writeTranscript(sourceUrl, bookId)).catch(() => {}); };
  return (
    <>
      <PodcastPlayer audioUrl={audioUrl} lengthSec={lengthSec} title={title} author={author} seekTo={seekTo} onTime={markNow} bookId={bookId} />
      {needsWords && job && job.kind !== "idle" && <TranscriptStatus state={job} onWrite={write} />}
    </>
  );
}

const mbOf = (n: number) => `${Math.round(n / 1e6)} MB`;

// Under the bar while the episode has no transcript yet: what is happening, in one line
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
