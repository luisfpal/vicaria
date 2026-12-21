// Distraction-free Zen YouTube Theater (Steve Jobs / iOS-style minimalism):
// - Zero ads, recommendations, or sidebar clutter (youtube-nocookie.com)
// - Portrait Cinema Focus Mode (centered 16:9 framed in pure black) + edge-to-edge Landscape fullscreen
// - Brave-style background playback continuity (Android MediaPlaybackService + visibility override + OS MediaSession)
// - Persisted playback position per video with automatic 10-second smart rewind after a break
// - Calm single-bar controls: -10s, Play/Pause, +15s, 1-tap Speed pill, CC captions, Focus, Transcript, Ask
import { useEffect, useRef, useState } from "preact/hooks";
import { t, lang as uiLang } from "../core/i18n";
import "../core/i18n-reader";
import "../core/i18n-more";
import { formatTimestamp } from "../core/article";
import { computeVideoResume, loadVideoPos, saveVideoPos } from "../core/listen-state";
import { updateBackgroundMedia } from "../ai/speak";
import { toast } from "./state";

const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;
const RATE_KEY = "vic:yt:rate";
const CC_KEY = "vic:yt:cc";

function savedRate(): number {
  try {
    const v = Number(localStorage.getItem(RATE_KEY));
    if (RATES.includes(v as typeof RATES[number])) return v;
  } catch { /* ignore */ }
  return 1;
}

function savedCc(): boolean {
  try { return localStorage.getItem(CC_KEY) === "1"; } catch { return false; }
}

export function VideoPlayer({
  videoId,
  title,
  author = "YouTube",
  open,
  onToggle,
  seekTo,
  onAsk,
  showTranscript,
  onToggleTranscript,
}: {
  videoId: string;
  title: string;
  author?: string;
  open: boolean;
  onToggle: () => void;
  seekTo: { sec: number; seq: number } | null;
  onAsk: () => void;
  showTranscript?: boolean;
  onToggleTranscript?: () => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [rate, setRate] = useState<number>(savedRate);
  const [cc, setCc] = useState<boolean>(savedCc);
  const [cinema, setCinema] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const initialResume = useRef<{ sec: number; rewound: boolean } | null>(null);
  if (initialResume.current === null) initialResume.current = computeVideoResume(loadVideoPos(videoId));
  const [curSec, setCurSec] = useState<number>(initialResume.current.sec);
  const curSecRef = useRef<number>(curSec);
  curSecRef.current = curSec;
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
      updateBackgroundMedia(null);
    };
  }, [videoId]);

  const cmd = (func: string, args: unknown[] = []) => {
    const win = frameRef.current?.contentWindow;
    if (!win) return;
    try { win.postMessage(JSON.stringify({ event: "command", func, args }), "*"); } catch { /* ignore */ }
  };

  useEffect(() => {
    if (!open) return;
    const onMsg = (e: MessageEvent) => {
      if (typeof e.origin === "string" && !/youtube(-nocookie)?\.com$/i.test(new URL(e.origin).hostname)) return;
      let data: unknown = e.data;
      if (typeof data === "string") {
        try { data = JSON.parse(data); } catch { return; }
      }
      if (!data || typeof data !== "object") return;
      const d = data as { event?: string; info?: number | { currentTime?: number; playerState?: number } };
      if (d.event === "onReady") {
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
          if (!isPlay && curSecRef.current > 1) saveVideoPos(videoId, curSecRef.current);
        }
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [open, rate, videoId]);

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
    if (!seekTo || !open) return;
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
  }, [seekTo?.seq, open, ready]);

  useEffect(() => {
    if (!cinema) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setCinema(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cinema]);

  const cycleRate = () => {
    const idx = RATES.indexOf(rate as typeof RATES[number]);
    const next = RATES[(idx + 1) % RATES.length];
    setRate(next);
    try { localStorage.setItem(RATE_KEY, String(next)); } catch { /* ignore */ }
    cmd("setPlaybackRate", [next]);
  };

  const toggleCc = () => {
    const next = !cc;
    setCc(next);
    try { localStorage.setItem(CC_KEY, next ? "1" : "0"); } catch { /* ignore */ }
  };

  const PlaySvg = () => (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" style="display:block;flex:0 0 auto">
      <path d="M4.2 2.7a.8.8 0 0 1 1.2-.7l8.2 5.3a.8.8 0 0 1 0 1.4L5.4 14a.8.8 0 0 1-1.2-.7V2.7z" fill="currentColor" />
    </svg>
  );
  const PauseSvg = () => (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" style="display:block;flex:0 0 auto">
      <rect x="3.2" y="2.5" width="3.4" height="11" rx="1.2" fill="currentColor" />
      <rect x="9.4" y="2.5" width="3.4" height="11" rx="1.2" fill="currentColor" />
    </svg>
  );
  const ExpandSvg = () => (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" style="display:block;flex:0 0 auto">
      <path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );

  if (!open) {
    return (
      <div class="yt-collapsed" dir="ltr">
        <button type="button" class="chip on ico-inline" onClick={onToggle}>
          <PlaySvg />
          <span>{t("video.watchIsolated")}</span>
        </button>
        <button type="button" class="chip" onClick={onAsk}>
          {t("video.askVideo")}
        </button>
        {onToggleTranscript && (
          <button type="button" class={`chip ${showTranscript ? "on" : ""}`} onClick={onToggleTranscript}>
            {showTranscript ? t("video.hideTranscript") : t("video.showTranscript")}
          </button>
        )}
      </div>
    );
  }

  // Only send origin= for real https/localhost origins; Android Tauri runs on http://tauri.localhost which YouTube rejects.
  const canSendOrigin = typeof location !== "undefined"
    && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1");
  const origin = canSendOrigin ? `&origin=${encodeURIComponent(location.origin)}` : "";
  const startSec = seekTo && seekTo.sec > 0 ? Math.floor(seekTo.sec) : curSec > 2 ? Math.floor(curSec) : 0;
  const startParam = startSec > 0 ? `&start=${startSec}` : "";
  const ccParam = cc ? `&cc_load_policy=1&cc_lang_pref=${encodeURIComponent(uiLang.slice(0, 2))}` : "";
  const src = `https://www.youtube.com/embed/${videoId}?enablejsapi=1&rel=0&modestbranding=1&playsinline=1&iv_load_policy=3${ccParam}${startParam}${origin}`;

  return (
    <section class={`yt-dock ${cinema ? "cinema" : ""}`} dir="ltr" aria-label={t("video.playerLabel")}>
      {cinema && (
        <div class="yt-cinema-bar">
          <button type="button" class="yt-cbtn" onClick={() => setCinema(false)} aria-label={t("video.exitCinema")}>
            ← {t("video.exitCinema")}
          </button>
          <span class="grow" />
          <button type="button" class={`yt-cbtn ${cc ? "on" : ""}`} onClick={toggleCc} aria-pressed={cc}>CC</button>
          <button type="button" class="yt-cbtn" onClick={cycleRate} data-rate={rate} aria-label={t("listen.speed")}>{rate}×</button>
          <button type="button" class="yt-cbtn" onClick={() => { setCinema(false); onAsk(); }}>{t("video.askVideo")}</button>
        </div>
      )}
      <div class="yt-frame">
        <iframe
          ref={frameRef}
          key={`${videoId}-${cc ? "cc" : "nocc"}`}
          src={src}
          title={title}
          referrerPolicy="strict-origin-when-cross-origin"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
          onLoad={() => {
            frameRef.current?.contentWindow?.postMessage(JSON.stringify({ event: "listening" }), "*");
            window.setTimeout(() => { setReady(true); cmd("setPlaybackRate", [rate]); }, 350);
          }}
        />
      </div>
      {!cinema && (
        <div class="yt-controls">
          <button type="button" class="chip small" onClick={() => nudge(-10)} aria-label={t("listen.rewind10")}>-10s</button>
          <button type="button" class="btn small yt-play ico-inline" onClick={togglePlay} aria-label={playing ? t("listen.pause") : t("listen.play")}>
            {playing ? <><PauseSvg /><span>{t("listen.pause")}</span></> : <><PlaySvg /><span>{t("listen.play")}</span></>}
          </button>
          <button type="button" class="chip small" onClick={() => nudge(15)} aria-label={t("listen.forward15")}>+15s</button>
          {curSec > 0 && <span class="muted small yt-time">{formatTimestamp(curSec)}</span>}
          <span class="grow" />
          <button type="button" class="chip small yt-rate" data-rate={rate} title={t("listen.speed")} aria-label={`${t("listen.speed")} ${rate}×`} onClick={cycleRate}>
            {rate}×
          </button>
          <button type="button" class={`chip small ${cc ? "on" : ""}`} aria-pressed={cc} title={t("video.captions")} onClick={toggleCc}>
            CC
          </button>
          <button type="button" class="chip small ico-inline" onClick={() => setCinema(true)} aria-label={t("video.cinema")}>
            <ExpandSvg />
            <span>{t("video.cinema")}</span>
          </button>
          {onToggleTranscript && (
            <button type="button" class={`chip small ${showTranscript ? "on" : ""}`} aria-pressed={showTranscript} onClick={onToggleTranscript}>
              {t("video.showTranscript")}
            </button>
          )}
          <button type="button" class="chip small on" onClick={onAsk}>{t("video.askVideo")}</button>
          <button type="button" class="link small" onClick={onToggle}>{t("video.hide")}</button>
        </div>
      )}
    </section>
  );
}
