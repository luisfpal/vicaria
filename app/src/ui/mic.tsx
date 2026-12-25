// One microphone for every place the reader is asked to put something in their own words: Ask, a Think it through
// reply, the chapter close, a review recall, a podcast idea. The telegraph needed Morse code; the telephone used the
// voice people already had: speaking a thought should be as easy as tapping a key. Typing stays.
// Engines, best first: the native Whisper of the installed apps (on device, English and Spanish), the browser's own
// recognizer (local when the browser has one), Whisper in the browser when it has none. A model that is not on the
// device yet is fetched on the first tap, with a word about it, never silently.
import "../core/i18n-more";
import { useEffect, useRef, useState } from "preact/hooks";
import { canRecord, record, transcribe, warmDictation, type Recording } from "../ai/whisper";
import { progressOf, startModel, checkModels } from "../models/client";
import { isNativeStt, initNativeStt, nativeSttProgress, startNativeStt } from "../models/native-stt";
import { voiceSupport, voiceMode, installVoice, listen, voiceError, type Rec } from "../ai/voice";
import { hush } from "../core/sound";
import { toast } from "./state";
import { t } from "../core/i18n";

// Whisper on this device, ready to listen: true, or false after starting its download with a word to the reader
export async function listeningReady(): Promise<boolean> {
  if (isNativeStt()) {
    await initNativeStt();
    const m = nativeSttProgress();
    if (m.status === "done") return true;
    if (m.status === "downloading") toast(t("chat.dictationDownloading", { pct: Math.floor(100 * m.got / Math.max(1, m.total)) }));
    else { void startNativeStt(); toast(t("chat.dictationGetting")); }
    return false;
  }
  await checkModels();
  const m = progressOf("speech");
  if (m?.status === "done") return true;
  if (m?.status === "downloading" || m?.status === "queued") toast(t("chat.dictationDownloading", { pct: Math.floor(100 * m.got / Math.max(1, m.total)) }));
  else { await startModel("speech", true); toast(t("chat.dictationGetting")); }
  return false;
}

export interface Dictation { available: boolean; listening: boolean; toggle: () => Promise<void> }

export function useDictation(o: { text: string; setText: (f: (prev: string) => string) => void; done?: () => void; lang?: string }): Dictation {
  const lang = o.lang || navigator.language || "en-US";
  const nativeStt = isNativeStt() && canRecord();
  const whisper = nativeStt || (voiceSupport() === "none" && canRecord());
  const available = whisper || voiceSupport() !== "none";
  const [listening, setListening] = useState(false);
  const taking = useRef<Recording | null>(null);
  const rec = useRef<Rec | null>(null);
  const back = useRef(() => {}); // what was playing goes on when the reader has finished speaking
  const over = () => { back.current(); back.current = () => {}; };
  useEffect(() => { if (nativeStt) void initNativeStt().then(() => { if (nativeSttProgress().status === "done") warmDictation(); }); }, [nativeStt]);
  // leaving the screen stops the microphone
  useEffect(() => () => { rec.current?.stop(); void taking.current?.stop().catch(() => {}); over(); }, []);
  const append = (text: string) => o.setText(prev => (prev ? prev.replace(/\s*$/, " ") : "") + text);

  async function viaWhisper() {
    if (taking.current) {
      const r = taking.current; taking.current = null; setListening(false); toast(t("chat.writingItDown"));
      const samples = r.stop(); void samples.finally(over).catch(() => {});
      try { const text = await transcribe(await samples, "auto", lang); if (text) append(text); else toast(t("chat.nothingHeard")); }
      catch { toast(t("chat.dictationFailed")); }
      o.done?.(); return;
    }
    if (nativeStt) {
      await initNativeStt();
      const m = nativeSttProgress();
      if (m.status !== "done") {
        if (m.status === "downloading") { toast(t("chat.dictationDownloading", { pct: Math.floor(100 * m.got / Math.max(1, m.total)) })); return; }
        void startNativeStt(); toast(t("chat.dictationGetting")); return;
      }
    } else {
      await checkModels();
      const m = progressOf("speech");
      if (m?.status !== "done") {
        if (m?.status === "downloading" || m?.status === "queued") { toast(t("chat.dictationDownloading", { pct: Math.floor(100 * m.got / Math.max(1, m.total)) })); return; }
        await startModel("speech", true); toast(t("chat.dictationGetting")); return;
      }
    }
    back.current = hush();
    try { taking.current = await record(); setListening(true); }
    catch { over(); toast(t("chat.micDenied")); }
  }

  async function toggle() {
    if (whisper) return viaWhisper();
    if (listening) { rec.current?.stop(); return; }
    let mode = await voiceMode(lang);
    if (mode.kind === "none") { toast(t("chat.dictationUnavailable")); return; }
    if (mode.kind === "local" && mode.install) {
      toast(t("chat.dictationInstalling"));
      if (!(await installVoice(lang))) { toast(t("chat.dictationInstallFailed")); return; }
      mode = { kind: "local", install: false };
    }
    back.current = hush();
    const base = o.text ? o.text.replace(/\s*$/, " ") : "";
    rec.current = listen(lang, mode, {
      text: tx => o.setText(() => base + tx),
      end: err => { setListening(false); rec.current = null; over(); if (err && err !== "aborted") toast(voiceError(err)); o.done?.(); },
    });
    setListening(!!rec.current);
  }
  return { available, listening, toggle };
}

const MIC = <svg width="16" height="18" viewBox="0 0 16 18" aria-hidden="true"><rect x="5" y="1.5" width="6" height="10" rx="3" fill="none" stroke="currentColor" stroke-width="1.5" /><path d="M2.5 8.5a5.5 5.5 0 0011 0M8 14v2.5" fill="none" stroke="currentColor" stroke-width="1.5" /></svg>;
export function MicButton(p: { d: Dictation; label?: string }) {
  if (!p.d.available) return null;
  return (
    <button type="button" class={`icon mic ${p.d.listening ? "on" : ""}`} aria-label={p.d.listening ? t("chat.stopDictation") : (p.label ?? t("chat.dictate"))}
      title={p.d.listening ? t("chat.stopDictation") : (p.label ?? t("chat.dictate"))} aria-pressed={p.d.listening} onClick={() => void p.d.toggle()}>{MIC}</button>
  );
}
