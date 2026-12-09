// The bar shown while a book is read aloud, one row on a phone: play and pause, back 10 s and forward 15 s, speed,
// read along, Save the sentence just heard, minutes left, and the clearer voice's download. The voice is chosen in
// Settings, once, not in the bar.
import "../core/i18n-more";
import { useEffect, useState } from "preact/hooks";
import { listen, onListen, toggle, skipSeconds, setRate, stop, neuralFor, listenProgress } from "./player";
import { progressOf, pauseModel, startModel, metered, retrying } from "../models/client";
import { isNativeTts, nativeTtsProgress, startNativeTts, pauseNativeTts } from "../models/native-tts";
import { t } from "../core/i18n";

const RATES = [0.8, 1, 1.25, 1.5, 1.75, 2];
const I = (d: string) => <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d={d} fill="currentColor" /></svg>;
const PLAY = "M5 2.5v13L15.5 9z", PAUSE = "M4.5 3h3.2v12H4.5zM10.3 3h3.2v12h-3.2z";
// a ring open at the top with the seconds inside, the arrow pointing back or forward
const SKIP = (back: boolean, n: number) => <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><path d={back ? "M11 4a7 7 0 1 1-6.6 4.7" : "M11 4a7 7 0 1 0 6.6 4.7"} fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /><path d={back ? "M11 1.5v5L7.5 4z" : "M11 1.5v5L14.5 4z"} fill="currentColor" /><text x="11" y="14.4" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor">{n}</text></svg>;
const MIC = <svg width="16" height="18" viewBox="0 0 16 18" aria-hidden="true"><rect x="5" y="1.5" width="6" height="10" rx="3" fill="none" stroke="currentColor" stroke-width="1.5" /><path d="M2.5 8.5a5.5 5.5 0 0011 0M8 14v2.5" fill="none" stroke="currentColor" stroke-width="1.5" /></svg>;
const mb = (n: number) => t("listen.mb", { n: Math.round(n / 1e6) });

export function ListenBar({ lang, onSave, onReadAlong }: { lang: string; onSave?: () => void; onReadAlong?: () => void }) {
  const [, tick] = useState(0);
  useEffect(() => onListen(() => tick(n => n + 1)), []);
  if (!listen.on) return null;
  const native = isNativeTts();
  const id = neuralFor(lang);
  const p = native ? nativeTtsProgress() : (id ? progressOf(id) : undefined);
  // once the neural voice is on the device it is the voice, also before Play is pressed again
  const ready = listen.engine === "neural" || (listen.engine === "none" && p?.status === "done");
  let status = ready ? t(native ? "listen.studioVoice" : "listen.neuralVoice") : listen.engine === "system" ? t("listen.systemVoice") : t("listen.noVoice");
  let action: preact.JSX.Element | null = null;
  if (id && p && p.status !== "done" && listen.engine !== "neural") {
    if (!native && retrying(id)) status = t("listen.retrying");
    else if (p.status === "downloading" || p.status === "queued") {
      status = t("listen.downloading", { pct: Math.floor(100 * p.got / Math.max(1, p.total)) });
      action = <button class="link small" onClick={() => void (native ? pauseNativeTts() : pauseModel(id))}>{t("listen.pauseDownload")}</button>;
    } else if (p.status === "error") {
      status = t("listen.downloadFailed");
      action = <button class="link small" onClick={() => void (native ? startNativeTts() : startModel(id, true))}>{t("listen.tryAgain")}</button>;
    } else if (p.status === "paused" || p.status === "idle") {
      status = metered() ? t("listen.waitsWifi") : t("listen.size", { size: mb(p.total - p.got) });
      action = <button class="link small" onClick={() => void (native ? startNativeTts() : startModel(id, true))}>{t("listen.download")}</button>;
    }
  }
  // the bar says something only when the listener should know it (preparing, downloading, waiting for Wi-Fi, no
  // voice); otherwise it shows how far the voice has read and the minutes left. The voice's name is not news.
  let note: string | null = action ? status : null;
  if (listen.waiting && !action) note = t("listen.preparing");
  if (!note && !ready && listen.engine === "none") note = status;
  const prog = listenProgress();
  return (
    <div class="listenbar" dir="ltr" role="toolbar" aria-label={t("listen.toolbar")} data-voice={ready ? "vicaria" : listen.engine}>
      {prog && <span class="lprog" role="progressbar" aria-label={t("listen.progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(prog.fraction * 100)}><i style={{ width: `${(prog.fraction * 100).toFixed(1)}%` }} /></span>}
      {/* the note and its one action share the line above the controls, so the controls stay one row */}
      {note && <span class="lstatus msg" aria-live="polite">{note}{action && <> {action}</>}</span>}
      <button class="icon play" aria-label={listen.playing ? t("listen.pause") : t("listen.play")} onClick={toggle}>{I(listen.playing ? PAUSE : PLAY)}</button>
      <button class="icon" aria-label={t("listen.rewind10")} title={t("listen.rewind10")} onClick={() => skipSeconds(-10)}>{SKIP(true, 10)}</button>
      <button class="icon" aria-label={t("listen.forward15")} title={t("listen.forward15")} onClick={() => skipSeconds(15)}>{SKIP(false, 15)}</button>
      <button class="chip rate" aria-label={t("listen.speed")} onClick={() => setRate(RATES[(RATES.indexOf(listen.rate) + 1) % RATES.length] ?? 1)}>{listen.rate}×</button>
      {onReadAlong && <button class="icon" aria-label={t("readAlong.startHint")} title={t("readAlong.startHint")} onClick={onReadAlong}>{MIC}</button>}
      {onSave && <button class="chip" aria-label={t("listen.saveHint")} title={t("listen.saveHint")} onClick={onSave}>{t("listen.save")}</button>}
      <span class="lleft" title={t("listen.leftHint")}>{prog && prog.minutesLeft > 0 ? t("listen.left", { n: prog.minutesLeft }) : ""}</span>
      <button class="icon close" aria-label={t("listen.stop")} onClick={stop}>×</button>
    </div>
  );
}
export * as player from "./player";
