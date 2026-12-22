// The bar shown while a book is read aloud, one row on a phone: play and pause, back 10 s and forward 15 s, speed,
// on-the-spot voice picker with sample preview, read along, Save the sentence just heard, minutes left, and download.
import "../core/i18n-more";
import { useEffect, useRef, useState } from "preact/hooks";
import {
  listen, onListen, toggle, skipSeconds, setRate, setVoice, stop, neuralFor, listenProgress,
  previewVoice, stopPreview, listSystemVoices, getSystemVoiceName, setSystemVoiceName,
} from "./player";
import { progressOf, pauseModel, startModel, metered, retrying } from "../models/client";
import { isNativeTts, nativeTtsProgress, startNativeTts, pauseNativeTts, STUDIO_VOICES } from "../models/native-tts";
import { t } from "../core/i18n";
import { SpeedPicker } from "./speed-picker";

const I = (d: string) => <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d={d} fill="currentColor" /></svg>;
const PLAY = "M5 2.5v13L15.5 9z", PAUSE = "M4.5 3h3.2v12H4.5zM10.3 3h3.2v12h-3.2z";
// a ring open at the top with the seconds inside, the arrow pointing back or forward
const SKIP = (back: boolean, n: number) => <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><path d={back ? "M11 4a7 7 0 1 1-6.6 4.7" : "M11 4a7 7 0 1 0 6.6 4.7"} fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /><path d={back ? "M11 1.5v5L7.5 4z" : "M11 1.5v5L14.5 4z"} fill="currentColor" /><text x="11" y="14.4" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor">{n}</text></svg>;
const MIC = <svg width="16" height="18" viewBox="0 0 16 18" aria-hidden="true"><rect x="5" y="1.5" width="6" height="10" rx="3" fill="none" stroke="currentColor" stroke-width="1.5" /><path d="M2.5 8.5a5.5 5.5 0 0011 0M8 14v2.5" fill="none" stroke="currentColor" stroke-width="1.5" /></svg>;
const VOICE_IC = <svg width="15" height="15" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 7v4M6 4.5v9M9 2.5v13M12 5.5v7M15 7.5v3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>;
const mb = (n: number) => t("listen.mb", { n: Math.round(n / 1e6) });

export function ListenBar({ lang, onSave, onReadAlong }: { lang: string; onSave?: () => void; onReadAlong?: () => void }) {
  const [, tick] = useState(0);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  useEffect(() => onListen(() => tick(n => n + 1)), []);
  useEffect(() => {
    if (typeof speechSynthesis === "undefined") return;
    const on = () => tick(n => n + 1);
    speechSynthesis.addEventListener?.("voiceschanged", on);
    return () => speechSynthesis.removeEventListener?.("voiceschanged", on);
  }, []);
  useEffect(() => () => stopPreview(), []);
  // a new speed restarts the sentence being read, so a slider being dragged is applied once it rests
  const [shownRate, setShownRate] = useState<number | null>(null);
  const rateTimer = useRef(0);
  const pickRate = (r: number) => {
    setShownRate(r);
    clearTimeout(rateTimer.current);
    rateTimer.current = window.setTimeout(() => { setRate(r); setShownRate(null); }, 300);
  };
  if (!listen.on) return null;
  const native = isNativeTts();
  const id = neuralFor(lang);
  const p = native ? nativeTtsProgress() : (id ? progressOf(id) : undefined);
  // once the neural voice is on the device it is the voice, also before Play is pressed again
  const ready = listen.engine === "neural" || (listen.engine === "none" && p?.status === "done");
  const studioReady = p?.status === "done";
  const sysVoices = !studioReady ? listSystemVoices(lang) : [];
  const canPickVoice = studioReady || sysVoices.length > 0;
  const curStudio = STUDIO_VOICES.find(v => v.id === listen.voice) || STUDIO_VOICES[0];
  const curSysName = getSystemVoiceName() || sysVoices[0]?.name || "";
  const voiceLabel = studioReady ? curStudio.name : (curSysName.split(/[\s(]/)[0] || t("listen.voice"));
  let status = ready ? t("listen.studioVoice") : listen.engine === "system" ? t("listen.systemVoice") : t("listen.noVoice");
  let action: preact.JSX.Element | null = null;
  if (id && p && p.status !== "done" && listen.engine !== "neural") {
    // the bar shows only a line with a button: "trying again" once had none, so after a dropped connection the bar went
    // blank while the download went on by itself
    if (p.status === "downloading" || p.status === "queued") {
      status = t("listen.downloading", { pct: Math.floor(100 * p.got / Math.max(1, p.total)) });
      action = <button class="link small" onClick={() => void (native ? pauseNativeTts() : pauseModel(id))}>{t("listen.pauseDownload")}</button>;
    } else if (p.status === "error") {
      status = !native && retrying(id) ? t("listen.retrying") : t("listen.downloadFailed");
      action = <button class="link small" onClick={() => void (native ? startNativeTts() : startModel(id, true))}>{t("listen.tryAgain")}</button>;
    } else if (p.status === "paused" || p.status === "idle") {
      status = metered() ? t("listen.waitsWifi") : t("listen.size", { size: mb(p.total - p.got) });
      action = <button class="link small" onClick={() => void (native ? startNativeTts() : startModel(id, true))}>{t("listen.download")}</button>;
    }
  }
  let note: string | null = action ? status : null;
  if (listen.waiting && !action) note = t("listen.preparing");
  if (!note && !ready && listen.engine === "none") note = status;
  const prog = listenProgress();
  const hearSample = (vid: string, mode: "studio" | "system") => {
    if (testing === vid) { stopPreview(); setTesting(null); return; }
    setTesting(vid);
    void previewVoice(vid, lang, mode).finally(() => setTesting(cur => (cur === vid ? null : cur)));
  };
  return (
    <div class="listenbar" dir="ltr" role="toolbar" aria-label={t("listen.toolbar")} data-voice={ready ? "vicaria" : listen.engine}>
      {voiceOpen && canPickVoice && (
        <div class="voicepop" role="menu" aria-label={t("listen.chooseVoice")}>
          <div class="vhead">
            <span>{t("listen.chooseVoice")}</span>
            <button class="icon small" aria-label={t("listen.stop")} onClick={() => { stopPreview(); setTesting(null); setVoiceOpen(false); }}>×</button>
          </div>
          <ul class="vlist">
            {studioReady ? STUDIO_VOICES.map(v => {
              const active = v.id === listen.voice;
              const isPlaying = testing === v.id;
              return (
                <li key={v.id} class={active ? "on" : ""}>
                  <button class="vpick" role="menuitemradio" aria-checked={active} onClick={() => { stopPreview(); setTesting(null); setVoice(v.id); setVoiceOpen(false); }}>
                    <b>{v.name}</b> <span class="muted">{v.tone}</span>
                  </button>
                  <button class={`vplay ${isPlaying ? "on" : ""}`} type="button" aria-label={`${t("listen.preview")} ${v.name}`} title={t("listen.preview")} onClick={e => { e.stopPropagation(); hearSample(v.id, "studio"); }}>
                    {isPlaying ? "■" : "▶"}
                  </button>
                </li>
              );
            }) : sysVoices.map(v => {
              const active = v.name === curSysName;
              const isPlaying = testing === v.name;
              return (
                <li key={v.name} class={active ? "on" : ""}>
                  <button class="vpick" role="menuitemradio" aria-checked={active} onClick={() => { stopPreview(); setTesting(null); setSystemVoiceName(v.name); setVoiceOpen(false); }}>
                    <b>{v.name}</b> <span class="muted">{v.lang}</span>
                  </button>
                  <button class={`vplay ${isPlaying ? "on" : ""}`} type="button" aria-label={`${t("listen.preview")} ${v.name}`} title={t("listen.preview")} onClick={e => { e.stopPropagation(); hearSample(v.name, "system"); }}>
                    {isPlaying ? "■" : "▶"}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {prog && <span class="lprog" role="progressbar" aria-label={t("listen.progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(prog.fraction * 100)}><i style={{ width: `${(prog.fraction * 100).toFixed(1)}%` }} /></span>}
      {/* the note and its one action share the line above the controls, so the controls stay one row */}
      {note && <span class="lstatus msg" aria-live="polite">{note}{action && <> {action}</>}</span>}
      <button class="icon play" aria-label={listen.playing ? t("listen.pause") : t("listen.play")} onClick={() => { stopPreview(); setTesting(null); toggle(); }}>{I(listen.playing ? PAUSE : PLAY)}</button>
      <button class="icon" aria-label={t("listen.rewind10")} title={t("listen.rewind10")} onClick={() => skipSeconds(-10)}>{SKIP(true, 10)}</button>
      <button class="icon" aria-label={t("listen.forward15")} title={t("listen.forward15")} onClick={() => skipSeconds(15)}>{SKIP(false, 15)}</button>
      <SpeedPicker rate={shownRate ?? listen.rate} onRate={pickRate} max={2.5} class="chip rate" />
      {canPickVoice && <button class={`chip vbtn ${voiceOpen ? "on" : ""}`} aria-label={t("listen.chooseVoice")} aria-expanded={voiceOpen} title={`${t("listen.chooseVoice")}: ${voiceLabel}`} onClick={() => { if (voiceOpen) { stopPreview(); setTesting(null); } setVoiceOpen(!voiceOpen); }}>{VOICE_IC}<span class="vlabel">{voiceLabel}</span></button>}
      {onReadAlong && <button class="icon" aria-label={t("readAlong.startHint")} title={t("readAlong.startHint")} onClick={onReadAlong}>{MIC}</button>}
      {onSave && <button class="chip" aria-label={t("listen.saveHint")} title={t("listen.saveHint")} onClick={onSave}>{t("listen.save")}</button>}
      <span class="lleft" title={t("listen.leftHint")}>{prog && prog.minutesLeft > 0 ? t("listen.left", { n: prog.minutesLeft }) : ""}</span>
      <button class="icon close" aria-label={t("listen.stop")} onClick={() => { stopPreview(); setTesting(null); setVoiceOpen(false); stop(); }}>×</button>
    </div>
  );
}
export * as player from "./player";
