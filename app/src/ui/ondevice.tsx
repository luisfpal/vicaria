// Models that make Vicaria better on this device: what each does, its size, and Download, Pause and Remove. The app
// works without any of them. Shown in Settings ("On this device").
import { useEffect, useState } from "preact/hooks";
import { CATALOG, type CatalogModel } from "../models/catalog";
import { progressOf, onProgress, checkModels, startModel, pauseModel, removeModel, metered, retrying, isWanted } from "../models/client";
import {
  isNativeTts,
  initNativeTts,
  nativeTtsProgress,
  onNativeTts,
  startNativeTts,
  pauseNativeTts,
  removeNativeTts,
  getStudioVoice,
  setStudioVoice,
  STUDIO_VOICES,
} from "../models/native-tts";
import { isNativeStt, nativeStt } from "../models/native-stt";
import { asrModel } from "../models/native-asr";
import type { NativeModel } from "../models/native-model";
import { usedBytes } from "../models/opfs";
import { t, type Key } from "../core/i18n";

const NOTE: Record<CatalogModel["kind"], Key> = {
  voice: "ondevice.voice",
  search: "ondevice.search",
  speech: "ondevice.speech",
};
// what a model does, in the reader's language (the catalog's own labels are English)
const nameOf = (m: CatalogModel) => m.kind === "voice" ? t("listen.studioVoice")
  : m.kind === "search" ? t("ondevice.labelSearch") : t("ondevice.labelSpeech");
export const sizeOf = (m: CatalogModel) => m.files.reduce((n, f) => n + f.size, 0);
const mb = (n: number) => n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`;
function useModels() {
  const [, tick] = useState(0);
  useEffect(() => {
    void checkModels();
    void initNativeTts();
    void nativeStt.init();
    void asrModel.init();
    const off1 = onProgress(() => tick(n => n + 1));
    const off2 = onNativeTts(() => tick(n => n + 1));
    const off3 = nativeStt.subscribe(() => tick(n => n + 1));
    const off4 = asrModel.subscribe(() => tick(n => n + 1));
    return () => { off1(); off2(); off3(); off4(); };
  }, []);
}

export function OnDevice() {
  useModels();
  const native = isNativeTts();
  const sttOn = isNativeStt();
  const items = CATALOG.filter(m => !(native && m.kind === "voice") && !(sttOn && m.kind === "speech"));
  const [used, setUsed] = useState<number | null>(null);
  const done = items.filter(m => progressOf(m.id)?.status === "done").length;
  const studio = native ? nativeTtsProgress() : null;
  const stt = sttOn ? nativeStt.progress() : null;
  const asr = asrModel.on() ? asrModel.progress() : null;
  useEffect(() => {
    usedBytes().then(b => setUsed(b + (studio?.got ?? 0) + (stt?.got ?? 0) + (asr?.got ?? 0))).catch(() => {});
  }, [done, studio?.status, studio?.got, stt?.status, stt?.got, asr?.status, asr?.got, items.map(m => progressOf(m.id)?.status).join()]);
  return (
    <>
      <h2 id="device">{t("ondevice.heading")}</h2>
      <p class="muted">{t("ondevice.body")}</p>
      {metered() && <p class="muted" role="status">{t("ondevice.metered")}</p>}
      <ul class="models">
        {native && <StudioVoiceRow />}
        {sttOn && <NativeRow model={nativeStt} id="native-speech" title={t("ondevice.nativeSpeechTitle")} note={t("ondevice.nativeSpeechNote")} />}
        {asrModel.on() && <NativeRow model={asrModel} id="transcripts" title={t("ondevice.transcriptsTitle")} note={t("ondevice.transcriptsNote")} />}
        {items.map(m => <Row key={m.id} m={m} />)}
      </ul>
      <p class="muted small" data-used>{used == null ? "" : used ? t("ondevice.used", { size: mb(used) }) : t("ondevice.none")}</p>
    </>
  );
}

function NativeRow({ model, id, title, note }: { model: NativeModel; id: string; title: string; note: string }) {
  const p = model.progress();
  const [sure, setSure] = useState(false);
  const busy = p.status === "downloading";
  const pct = Math.floor(100 * p.got / Math.max(1, p.total));
  let state = `${mb(p.total)}`;
  if (p.status === "done") state = t("ondevice.onDevice", { size: mb(p.total) });
  else if (busy) state = t("ondevice.downloading", { pct, size: mb(p.total) });
  else if (p.status === "error") state = t("ondevice.failed");
  else if (p.status === "paused" && p.got > 0) state = t("ondevice.paused", { pct, size: mb(p.total) });
  return (
    <li data-model={id}>
      <span>
        <b>{title}</b> <span class="muted">{note}</span>
        <br />
        <span class="muted small" role="status">{state}</span>
        {busy && <progress max={100} value={pct} aria-label={t("ondevice.downloadLabel", { name: title })} />}
      </span>
      <span class="row">
        {p.status === "done" ? (sure
          ? <><button class="btn danger" onClick={() => { setSure(false); void model.remove(); }}>{t("ondevice.remove")}</button><button class="link" onClick={() => setSure(false)}>{t("ondevice.cancel")}</button></>
          : <button class="link" onClick={() => setSure(true)}>{t("ondevice.remove")}</button>)
          : busy ? <button class="link" onClick={() => void model.pause()}>{t("ondevice.pause")}</button>
          : <>
            <button class="btn ghost" onClick={() => void model.start()}>{t(p.got ? "ondevice.resume" : "ondevice.download")}</button>
            {p.got ? <button class="link" onClick={() => void model.remove()}>{t("ondevice.remove")}</button> : null}
          </>}
      </span>
    </li>
  );
}

function StudioVoiceRow() {
  const p = nativeTtsProgress();
  const [sure, setSure] = useState(false);
  const [testing, setTesting] = useState(false);
  const busy = p.status === "downloading";
  const pct = Math.floor(100 * p.got / Math.max(1, p.total));
  let state = `${mb(p.total)}`;
  if (p.status === "done") state = t("ondevice.onDevice", { size: mb(p.total) });
  else if (busy) state = t("ondevice.downloading", { pct, size: mb(p.total) });
  else if (p.status === "error") state = t("ondevice.failed");
  else if (p.status === "paused" && p.got > 0) state = t("ondevice.paused", { pct, size: mb(p.total) });
  const hear = () => {
    const vid = getStudioVoice();
    void import("./player").then(m => {
      if (testing) { m.stopPreview(); setTesting(false); return; }
      setTesting(true);
      void m.previewVoice(vid, "en", "studio").finally(() => setTesting(false));
    }).catch(console.warn);
  };
  return (
    <li data-model="studio-voice">
      <span>
        <b>{t("ondevice.studioTitle")}</b> <span class="muted">{t("ondevice.studioNote")}</span>
        <br />
        <span class="muted small" role="status">{state}</span>
        {busy && <progress max={100} value={pct} aria-label={t("ondevice.downloadLabel", { name: t("ondevice.studioTitle") })} />}
        {p.status === "done" && (
          <div class="row small" style="margin-top:6px;gap:8px;align-items:center">
            <label class="row small">
              <span class="muted">{t("listen.voice")}</span>
              <select value={getStudioVoice()} onChange={e => setStudioVoice((e.target as HTMLSelectElement).value)}>
                {STUDIO_VOICES.map(v => <option key={v.id} value={v.id}>{v.name} ({v.tone})</option>)}
              </select>
            </label>
            <button class="btn ghost small" type="button" onClick={hear}>{testing ? `■ ${t("listen.previewing")}` : `▶ ${t("listen.preview")}`}</button>
          </div>
        )}
      </span>
      <span class="row">
        {p.status === "done" ? (sure
          ? <><button class="btn danger" onClick={() => { setSure(false); void removeNativeTts(); }}>{t("ondevice.remove")}</button><button class="link" onClick={() => setSure(false)}>{t("ondevice.cancel")}</button></>
          : <button class="link" onClick={() => setSure(true)}>{t("ondevice.remove")}</button>)
          : busy ? <button class="link" onClick={() => void pauseNativeTts()}>{t("ondevice.pause")}</button>
          : <>
            <button class="btn ghost" onClick={() => void startNativeTts()}>{t(p.got ? "ondevice.resume" : "ondevice.download")}</button>
            {p.got ? <button class="link" onClick={() => void removeNativeTts()}>{t("ondevice.remove")}</button> : null}
          </>}
      </span>
    </li>
  );
}

function Row({ m }: { m: CatalogModel }) {
  const p = progressOf(m.id), size = sizeOf(m);
  const [sure, setSure] = useState(false);
  const busy = p?.status === "downloading" || p?.status === "queued";
  const pct = p ? Math.floor(100 * p.got / Math.max(1, p.total)) : 0;
  let state = `${mb(size)}`;
  if (p?.status === "done") state = t("ondevice.onDevice", { size: mb(size) });
  else if (busy) state = t("ondevice.downloading", { pct, size: mb(size) });
  else if (p?.status === "error") state = retrying(m.id) ? t("ondevice.connectionLost") : t("ondevice.failed");
  else if (p?.status === "paused" && p.got > 0) state = t("ondevice.paused", { pct, size: mb(size) });
  else if (p?.status === "paused" && isWanted(m.id) && metered()) state = t("ondevice.waitingWifi", { size: mb(size) });
  return (
    <li data-model={m.id}>
      <span><b>{nameOf(m)}</b> <span class="muted">{t(NOTE[m.kind])}</span><br /><span class="muted small" role="status">{state}</span>
        {busy && <progress max={100} value={pct} aria-label={t("ondevice.downloadLabel", { name: nameOf(m) })} />}</span>
      <span class="row">
        {p?.status === "done" ? (sure
          ? <><button class="btn danger" onClick={() => { setSure(false); void removeModel(m.id); }}>{t("ondevice.remove")}</button><button class="link" onClick={() => setSure(false)}>{t("ondevice.cancel")}</button></>
          : <button class="link" onClick={() => setSure(true)}>{t("ondevice.remove")}</button>)
          : busy ? <button class="link" onClick={() => void pauseModel(m.id)}>{t("ondevice.pause")}</button>
          : <>
            <button class="btn ghost" onClick={() => void startModel(m.id, true)}>{t(p?.got ? "ondevice.resume" : "ondevice.download")}</button>
            {p?.got ? <button class="link" onClick={() => void removeModel(m.id)}>{t("ondevice.remove")}</button> : null}
          </>}
      </span>
    </li>
  );
}
