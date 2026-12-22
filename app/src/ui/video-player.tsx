// Distraction-free Zen YouTube Theater (Steve Jobs / iOS-style minimalism):
// - Zero ads, recommendations, or sidebar clutter (youtube-nocookie.com)
// - Portrait Cinema Focus Mode (centered 16:9 framed in pure black) + edge-to-edge Landscape fullscreen
// - Brave-style background playback continuity (Android MediaPlaybackService + visibility override + OS MediaSession)
// - Persisted playback position per video with automatic 10-second smart rewind after a break
// - Calm single-bar controls: -10s, Play/Pause, +15s, 1-tap Speed pill, CC captions, Focus, Transcript, Ask
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { t, lang as uiLang } from "../core/i18n";
import "../core/i18n-reader";
import "../core/i18n-more";
import { formatTimestamp } from "../core/article";
import { clearVideoPos, computeVideoResume, loadVideoPos, saveVideoPos } from "../core/listen-state";
import { updateBackgroundMedia } from "../ai/speak";
import { toast } from "./state";
import { isAndroidNative, isNative } from "./platform";
import { claimSound } from "../core/one-sound";
import { SpeedPicker, clampRate } from "./speed-picker";
import { frameFor, release, hide } from "./video-host";

const RATE_KEY = "vic:yt:rate";
const CC_KEY = "vic:yt:cc";

function savedRate(): number {
  try {
    const v = Number(localStorage.getItem(RATE_KEY));
    if (v > 0) return clampRate(v, 0.25, 2);
  } catch { /* ignore */ }
  return 1;
}

function savedCc(): boolean {
  try { return localStorage.getItem(CC_KEY) === "1"; } catch { return false; }
}

// Pure builder for the YouTube embed URL. `startSec` must ONLY come from the initial saved resume point
// (or a snapshot taken when CC toggles), NEVER from live `curSec`, otherwise every 1-second tick mutates
// `iframe.src` and reloads/pauses the video continuously.
export function buildYouTubeEmbedUrl(opts: {
  videoId: string;
  startSec?: number;
  cc?: boolean;
  uiLang?: string;
  origin?: string;
}): string {
  const start = opts.startSec && opts.startSec > 2 ? Math.floor(opts.startSec) : 0;
  const startParam = start > 0 ? `&start=${start}` : "";
  const ccParam = opts.cc ? `&cc_load_policy=1&cc_lang_pref=${encodeURIComponent((opts.uiLang || "en").slice(0, 2))}` : "";
  const originParam = opts.origin ? `&origin=${encodeURIComponent(opts.origin)}` : "";
  return `https://www.youtube.com/embed/${opts.videoId}?enablejsapi=1&rel=0&modestbranding=1&playsinline=1&iv_load_policy=3${ccParam}${startParam}${originParam}`;
}

export function isYouTubeOrigin(origin: unknown): boolean {
  if (typeof origin !== "string") return false;
  try { return /(^|\.)youtube(-nocookie)?\.com$/i.test(new URL(origin).hostname); } catch { return false; }
}

// A video its owner keeps off other sites still plays as YouTube's own page, inside Vicaria: an overlay on Android
// (WatchOverlay.kt, screen off included), a window trimmed to the player on a computer (watch_youtube in lib.rs).
// Both report the second reached while playing and when they close; a video watched to its end reopens at its start.
type WatchHost = { open(id: string, sec: number, title: string): boolean };
const watchHost = () => (window as unknown as { VicariaWatchHost?: WatchHost }).VicariaWatchHost;
const canWatchHere = () => !!watchHost() || (isNative() && !isAndroidNative());
function watchHere(id: string, sec: number, title: string, onSec: (sec: number) => void): boolean {
  claimSound("watch", () => {});
  let last = 0;
  const onTime = (s: number) => { if (Date.now() - last > 4000) { last = Date.now(); onSec(s); } };
  const onDone = (s: number, ended: boolean) => { if (ended) { onSec(0); clearVideoPos(id); } else onSec(s); };
  const host = watchHost();
  if (host) {
    const w = window as unknown as { __vicWatchTime?: (s: number) => void; __vicWatchDone?: (s: number, ended: boolean) => void };
    w.__vicWatchTime = onTime;
    w.__vicWatchDone = (s, ended) => { onDone(s, ended); w.__vicWatchTime = undefined; w.__vicWatchDone = undefined; };
    try { return host.open(id, sec, title || "YouTube"); } catch { return false; }
  }
  if (!isNative() || isAndroidNative()) return false;
  // a window with no network is a blank page (the phone's player says so and retries on its own)
  if (!navigator.onLine) { toast(t("video.offline")); return true; }
  void (async () => {
    const [{ invoke }, { listen }] = await Promise.all([import("@tauri-apps/api/core"), import("@tauri-apps/api/event")]);
    const offTime = await listen<number>("watch-time", e => onTime(e.payload));
    const offDone = await listen<{ sec: number; ended: boolean }>("watch-done", e => { onDone(e.payload.sec, e.payload.ended); offTime(); offDone(); });
    await invoke("watch_youtube", { id, start: sec, title: title || "YouTube" }).catch(() => {
      offTime(); offDone();
      void import("../ai/openrouter").then(m => m.openExternal(`https://www.youtube.com/watch?v=${id}${sec ? `&t=${sec}s` : ""}`)).catch(console.warn);
    });
  })();
  return true;
}

export function VideoPlayer({
  videoId,
  title,
  author = "YouTube",
  seekTo,
  onAsk,
  showTranscript,
  onToggleTranscript,
  noTranscript,
  bookId = "",
}: {
  bookId?: string;
  videoId: string;
  title: string;
  author?: string;
  seekTo: { sec: number; seq: number } | null;
  onAsk: () => void;
  showTranscript?: boolean;
  onToggleTranscript?: () => void;
  // saved without its words: say so, with one tap to try again
  noTranscript?: { busy: boolean; retry: () => void };
}) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  // set by the first cleanup to run when the reader leaves, so the player knows leaving from a change of video
  const leaving = useRef(false);
  useLayoutEffect(() => () => { leaving.current = true; }, []);
  const [rate, setRate] = useState<number>(savedRate);
  const [cc, setCc] = useState<boolean>(savedCc);
  const [cinema, setCinema] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  // The player's own error (YouTube codes): 101/150 the owner allows it only on YouTube, 100 removed or private,
  // anything else the embedded player could not start. The transcript, Ask and Listen keep working either way.
  const [blocked, setBlocked] = useState<number | null>(null);
  const initialResume = useRef<{ sec: number; rewound: boolean } | null>(null);
  if (initialResume.current === null) initialResume.current = computeVideoResume(loadVideoPos(videoId));
  const [curSec, setCurSec] = useState<number>(initialResume.current.sec);
  const curSecRef = useRef<number>(curSec);
  curSecRef.current = curSec;
  // Frozen initial start second for the mounted iframe; NEVER updated on playback ticks.
  const [embedStart, setEmbedStart] = useState<number>(() =>
    initialResume.current && initialResume.current.sec > 2 ? Math.floor(initialResume.current.sec) : 0,
  );
  const prevVideoId = useRef<string>(videoId);
  if (prevVideoId.current !== videoId) {
    prevVideoId.current = videoId;
    const nextRes = computeVideoResume(loadVideoPos(videoId));
    initialResume.current = nextRes;
    setCurSec(nextRes.sec);
    setEmbedStart(nextRes.sec > 2 ? Math.floor(nextRes.sec) : 0);
    setBlocked(null);
  }
  const playingRef = useRef<boolean>(playing);
  playingRef.current = playing;
  const lastSavedAt = useRef<number>(0);

  useEffect(() => {
    if (initialResume.current?.rewound) {
      toast(t("video.resumed"));
      initialResume.current = { sec: initialResume.current.sec, rewound: false };
    }
  }, [videoId]);

  useEffect(() => {
    const flush = () => { if (curSecRef.current > 1) saveVideoPos(videoId, curSecRef.current); };
    const onVis = () => { if (document.visibilityState === "hidden") flush(); };
    addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      flush();
      removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVis);
      // a video that plays on after the reader leaves keeps the lock screen (video-host.ts takes it over)
      if (!(leaving.current && playingRef.current)) updateBackgroundMedia(null);
    };
  }, [videoId]);

  const cmd = (func: string, args: unknown[] = []) => {
    const win = frameRef.current?.contentWindow;
    if (!win) return;
    try { win.postMessage(JSON.stringify({ event: "command", func, args }), "*"); } catch { /* ignore */ }
  };

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (!isYouTubeOrigin(e.origin)) return;
      let data: unknown = e.data;
      if (typeof data === "string") {
        try { data = JSON.parse(data); } catch { return; }
      }
      if (!data || typeof data !== "object") return;
      const d = data as { event?: string; info?: number | { currentTime?: number; playerState?: number } };
      if (d.event === "onError" && typeof d.info === "number") {
        setBlocked(d.info);
        setPlaying(false);
      } else if (d.event === "onReady") {
        setReady(true);
        cmd("setPlaybackRate", [rate]);
      } else if (d.event === "infoDelivery" && d.info && typeof d.info === "object") {
        if (typeof d.info.currentTime === "number" && Number.isFinite(d.info.currentTime)) {
          const sec = Math.floor(d.info.currentTime);
          setCurSec(sec);
          if (Date.now() - lastSavedAt.current > 4500 && sec > 0) {
            lastSavedAt.current = Date.now();
            saveVideoPos(videoId, sec);
          }
        }
        if (typeof d.info.playerState === "number") {
          const isPlay = d.info.playerState === 1;
          setPlaying(isPlay);
          if (d.info.playerState === 0) { clearVideoPos(videoId); setCurSec(0); }
          else if (!isPlay && curSecRef.current > 1) saveVideoPos(videoId, curSecRef.current);
        }
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [rate, videoId]);

  const nudge = (delta: number) => {
    const next = Math.max(0, Math.floor(curSecRef.current + delta));
    setCurSec(next);
    saveVideoPos(videoId, next);
    cmd("seekTo", [next, true]);
  };

  const playNow = () => {
    cmd("setPlaybackRate", [rate]);
    cmd("playVideo");
    setPlaying(true);
  };

  const pauseNow = () => {
    cmd("pauseVideo");
    setPlaying(false);
    if (curSecRef.current > 1) saveVideoPos(videoId, curSecRef.current);
  };

  const togglePlay = () => { if (playingRef.current) pauseNow(); else playNow(); };

  useEffect(() => { if (playing) claimSound("video", () => { if (playingRef.current) pauseNow(); }); }, [playing]);
  // Drive Android MediaPlaybackService + OS lock-screen MediaSession so audio continues with screen off (Brave-style)
  useEffect(() => {
    if (!playing) {
      if (curSecRef.current > 1) {
        updateBackgroundMedia(
          { title, subtitle: author, playing: false, artwork: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` },
          { onPlay: playNow, onPause: pauseNow, onStop: pauseNow, onBack: () => nudge(-10), onFwd: () => nudge(15) },
        );
      }
      return;
    }
    updateBackgroundMedia(
      { title, subtitle: author, playing: true, artwork: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` },
      { onPlay: playNow, onPause: pauseNow, onStop: pauseNow, onBack: () => nudge(-10), onFwd: () => nudge(15) },
    );
  }, [playing, title, author, videoId, rate]);

  useEffect(() => {
    if (!seekTo) return;
    setCurSec(seekTo.sec);
    saveVideoPos(videoId, seekTo.sec);
    const goSeek = () => {
      cmd("seekTo", [seekTo.sec, true]);
      cmd("setPlaybackRate", [rate]);
      cmd("playVideo");
      setPlaying(true);
    };
    if (ready) goSeek();
    else {
      const id = window.setTimeout(goSeek, 900);
      return () => clearTimeout(id);
    }
  }, [seekTo?.seq, ready]);

  useEffect(() => {
    if (!cinema) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setCinema(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cinema]);

  const pickRate = (next: number) => {
    setRate(next);
    try { localStorage.setItem(RATE_KEY, String(next)); } catch { /* ignore */ }
    cmd("setPlaybackRate", [next]);
  };

  const toggleCc = () => {
    const next = !cc;
    // Snapshot current time before CC remounts the iframe so playback resumes in place.
    setEmbedStart(curSecRef.current > 2 ? Math.floor(curSecRef.current) : 0);
    setCc(next);
    try { localStorage.setItem(CC_KEY, next ? "1" : "0"); } catch { /* ignore */ }
  };

  const PlaySvg = () => (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style="display:block;flex:0 0 auto">
      <path d="M4.2 2.7a.8.8 0 0 1 1.2-.7l8.2 5.3a.8.8 0 0 1 0 1.4L5.4 14a.8.8 0 0 1-1.2-.7V2.7z" fill="currentColor" />
    </svg>
  );
  const PauseSvg = () => (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style="display:block;flex:0 0 auto">
      <rect x="3.2" y="2.5" width="3.4" height="11" rx="1.2" fill="currentColor" />
      <rect x="9.4" y="2.5" width="3.4" height="11" rx="1.2" fill="currentColor" />
    </svg>
  );
  const SkipSvg = ({ back }: { back?: boolean }) => (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
      <g style={back ? "" : "transform:scaleX(-1);transform-origin:center"}><path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5" /><path d="M4.5 3.5v3.6h3.6" /></g>
      <text x="12.4" y="15.6" text-anchor="middle" font-size="8.5" font-weight="600" fill="currentColor" stroke="none">{back ? 10 : 15}</text>
    </svg>
  );
  const LinesSvg = () => (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 7h14M5 12h14M5 17h9" /></svg>
  );
  const ExpandSvg = () => (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style="display:block;flex:0 0 auto">
      <path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );

  // the one player (video-host.ts) laid over this slot; leaving the reader while it plays keeps it going unseen
  useLayoutEffect(() => {
    const el = slotRef.current;
    if (!el) return;
    const canSendOrigin = location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1";
    const src = buildYouTubeEmbedUrl({ videoId, startSec: embedStart, cc, uiLang, origin: canSendOrigin ? location.origin : undefined });
    const p = frameFor(el, videoId, cc, src, title, () => {
      p.frame.contentWindow?.postMessage(JSON.stringify({ event: "listening" }), "*");
      window.setTimeout(() => { setReady(true); cmd("setPlaybackRate", [rate]); }, 350);
    });
    frameRef.current = p.frame;
    if (!p.fresh) {
      setReady(true);
      setPlaying(p.playing);
      if (p.curSec > 0) setCurSec(p.curSec);
      if (initialResume.current) initialResume.current = { sec: p.curSec || initialResume.current.sec, rewound: false };
      p.frame.contentWindow?.postMessage(JSON.stringify({ event: "listening" }), "*");
    }
    return () => release(el, leaving.current && playingRef.current ? { videoId, bookId, title, author } : null);
  }, [videoId, cc]);
  useEffect(() => hide(blocked !== null), [blocked]);

  const missing = noTranscript && (
    <div class="yt-notranscript" role="status">
      <p>{t("video.noTranscript")}</p>
      <button type="button" class="btn small" disabled={noTranscript.busy} onClick={noTranscript.retry}>{noTranscript.busy ? t("video.gettingTranscript") : t("video.getTranscript")}</button>
    </div>
  );

  return (
    <>
    <section class={`yt-dock${cinema ? " cinema" : ""}${playing ? " playing" : ""}`} dir="ltr" aria-label={t("video.playerLabel")}>
      <div class="yt-frame" key="yt-frame" ref={slotRef}>
        {blocked !== null && (
          // YouTube's own page plays what the embed refuses: where Vicaria can open it, the card is just the picture and
          // a play button; words only when the video is gone or can play only in the browser
          <div class="yt-blocked" role="status" style={{ backgroundImage: `url(https://i.ytimg.com/vi/${videoId}/hqdefault.jpg)` }}>
            {blocked === 100 ? <p>{t("video.gone")}</p> : canWatchHere() ? (
              <button type="button" class="yt-bigplay" aria-label={t("video.play")} onClick={() => {
                const at = curSecRef.current > 2 ? Math.floor(curSecRef.current) : 0;
                watchHere(videoId, at, title, sec => { setCurSec(sec); saveVideoPos(videoId, sec); });
              }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor" /></svg></button>
            ) : <>
              <p>{t("video.onlyOnYouTube")}</p>
              <button type="button" class="btn small" onClick={() => {
                const at = curSecRef.current > 2 ? Math.floor(curSecRef.current) : 0;
                void import("../ai/openrouter").then(m => m.openExternal(`https://www.youtube.com/watch?v=${videoId}${at ? `&t=${at}s` : ""}`)).catch(console.warn);
              }}>{t("video.openYouTube")}</button>
            </>}
          </div>
        )}
      </div>
      {cinema && (
        <div class="yt-cinema-bar">
          <button type="button" class="yt-cbtn" onClick={() => setCinema(false)} aria-label={t("video.exitCinema")}>
            ← {t("video.exitCinema")}
          </button>
          <span class="grow" />
          <button type="button" class={`yt-cbtn ${cc ? "on" : ""}`} onClick={toggleCc} aria-pressed={cc}>CC</button>
          <SpeedPicker rate={rate} onRate={pickRate} min={0.25} max={2} class="yt-cbtn" />
          <button type="button" class="yt-cbtn" onClick={() => { setCinema(false); onAsk(); }}>{t("video.askVideo")}</button>
        </div>
      )}
      {!cinema && (
        <div class="yt-controls">
          {blocked === null && <>
          <button type="button" class="yt-ico yt-play" onClick={togglePlay} aria-label={playing ? t("listen.pause") : t("listen.play")}>
            {playing ? <PauseSvg /> : <PlaySvg />}
          </button>
          <button type="button" class="yt-ico" onClick={() => nudge(-10)} aria-label={t("listen.rewind10")}><SkipSvg back /></button>
          <button type="button" class="yt-ico" onClick={() => nudge(15)} aria-label={t("listen.forward15")}><SkipSvg /></button>
          {curSec > 0 && <span class="yt-time">{formatTimestamp(curSec)}</span>}
          <span class="grow" />
          <SpeedPicker rate={rate} onRate={pickRate} min={0.25} max={2} class="yt-ico yt-rate" />
          <button type="button" class={`yt-ico${cc ? " on" : ""}`} aria-pressed={cc} aria-label={t("video.captions")} onClick={toggleCc}>CC</button>
          <button type="button" class="yt-ico" onClick={() => setCinema(true)} aria-label={t("video.cinema")}><ExpandSvg /></button>
          </>}
          {onToggleTranscript && (
            <button type="button" class={`yt-ico${showTranscript ? " on" : ""}`} aria-pressed={showTranscript} aria-label={t("video.showTranscript")} onClick={onToggleTranscript}><LinesSvg /></button>
          )}
        </div>
      )}
    </section>
    {missing}
    </>
  );
}
