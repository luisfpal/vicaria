// The voices the app speaks with: the Studio voice (Supertonic 3), native code in the installed apps and a worker in a
// browser, or the device's own. A book read aloud, an answer, a lesson and a generated podcast all take theirs here.
import "../core/i18n-more";
import { t } from "../core/i18n";
import { store } from "../core/store";
import { clampRate, type Sound } from "../core/sound";
import { clipOf, type Clip } from "../core/speaker";
import { rankVoices, speechLang } from "../core/speech";
import { normalizeForSpeech } from "../core/tts-normalize";
import { client } from "../workers/rpc";
import { checkModels, isWanted, metered, onProgress, pauseModel, progressOf, retrying, startModel } from "./client";
import { getStudioVoice, initNativeTts, isNativeTts, nativeTtsProgress, onNativeTts, pauseNativeTts, speakNativeTts, startNativeTts, supportsNativeLang, warmNativeTts } from "./native-tts";
import { studioLang } from "./supertonic-text";

const worker = client(() => new Worker(new URL("../workers/voice.worker.ts", import.meta.url), { type: "module" }));

// ---- one speed for everything the voice says ----
const RATE = "vicaria.rate";
export const MIN_RATE = 0.5, MAX_RATE = 2.5;
const saved = () => { try { return Number(localStorage.getItem(RATE)) || 1; } catch { return 1; } };
export const voiceRate = store<number>(clampRate(saved(), MIN_RATE, MAX_RATE));
export function setVoiceRate(r: number) { const v = clampRate(r, MIN_RATE, MAX_RATE); voiceRate.set(v); try { localStorage.setItem(RATE, String(v)); } catch { /* private window */ } }

// ---- the Studio voice ----
export const hasStudio = (lang: string) => isNativeTts() ? supportsNativeLang(lang) : !!studioLang(lang);
const state = () => (isNativeTts() ? nativeTtsProgress() : progressOf("voice"));
export const studioDone = () => state()?.status === "done";
export const initVoices = (): Promise<unknown> => (isNativeTts() ? initNativeTts() : checkModels());
export const onVoices = (f: () => void) => (isNativeTts() ? onNativeTts(f) : onProgress(f));
export const warmStudio = (): Promise<unknown> => (isNativeTts() ? warmNativeTts() : worker.call("warm", []));

// one sentence, with the silence that follows it (null: nothing in it to say)
export async function speakStudio(text: string, lang: string, rate: number, voice = getStudioVoice(), tailMs = 0): Promise<Clip | null> {
  const code = lang.toLowerCase().slice(0, 2);
  const r = isNativeTts() ? await speakNativeTts(text, code, rate, voice) : await worker.call<{ pcm: Float32Array; sampleRate: number }>("speak", [code, normalizeForSpeech(text, code), rate, voice]);
  return r.pcm.length ? clipOf(r.pcm, r.sampleRate, rate, tailMs) : null;
}

// asked for by the first thing read aloud; never on mobile data without a tap (the player's line has the button)
export function fetchStudio(lang: string) {
  if (!hasStudio(lang) || studioDone()) return;
  if (isNativeTts()) { if (!metered()) void startNativeTts(); } else if (!isWanted("voice")) void startModel("voice");
}

// the one line above the controls while the Studio voice is missing or arriving. It always has a button: "trying
// again" once had none, and the line went blank while the download went on
export function voiceNote(lang: string): Sound["note"] {
  const p = state(), native = isNativeTts(); if (!hasStudio(lang) || !p || p.status === "done") return null;
  const start = () => void (native ? startNativeTts() : startModel("voice", true));
  if (p.status === "downloading" || p.status === "queued") return { text: t("listen.downloading", { pct: Math.floor(100 * p.got / Math.max(1, p.total)) }), label: t("listen.pauseDownload"), run: () => void (native ? pauseNativeTts() : pauseModel("voice")) };
  if (p.status === "error") return { text: !native && retrying("voice") ? t("listen.retrying") : t("listen.downloadFailed"), label: t("listen.tryAgain"), run: start };
  return { text: metered() ? t("listen.waitsWifi") : t("listen.size", { size: t("listen.mb", { n: Math.round((p.total - p.got) / 1e6) }) }), label: t("listen.download"), run: start };
}

// ---- the device's own voice ----
const PICKED = "vicaria.sys.voice";
let picked = (() => { try { return localStorage.getItem(PICKED) || ""; } catch { return ""; } })();
const engine = () => (typeof speechSynthesis !== "undefined" ? speechSynthesis : null);
export const canSpeak = () => !!engine();
export const deviceVoices = (lang: string): SpeechSynthesisVoice[] => rankVoices(engine()?.getVoices() ?? [], lang).slice(0, 12);
export const deviceVoiceName = () => picked;
export function pickDeviceVoice(name: string) { picked = name; try { if (name) localStorage.setItem(PICKED, name); else localStorage.removeItem(PICKED); } catch { /* private window */ } }
let speaker = ""; // whose words the device is saying: another engine's stop leaves them alone
export const hushDevice = (by: string) => { if (speaker !== by) return; speaker = ""; try { engine()?.cancel(); } catch { /* no engine */ } };

// second: the other voice of a dialogue. False when this device has no speech engine at all.
export function sayOnDevice(text: string, lang: string, rate: number, on: { by: string; done: () => void; heard?: () => void; failed?: (why: string) => void; name?: string; second?: boolean }): boolean {
  const s = engine(); if (!s) return false;
  let begun = false;
  s.cancel(); speaker = on.by;
  const all = s.getVoices(), ranked = rankVoices(all, lang), want = on.name || picked;
  const first = (want && (ranked.find(v => v.name === want) ?? (on.name ? all.find(v => v.name === want) : undefined))) || ranked[0], other = ranked.find(v => v.name !== first?.name);
  const u = new SpeechSynthesisUtterance(text), v = on.second ? other ?? first : first;
  if (v) u.voice = v; u.lang = v?.lang || speechLang(lang); u.rate = rate;
  if (on.second && !other) u.pitch = 1.06;
  u.onend = () => { begun = true; on.done(); }; u.onstart = () => { begun = true; on.heard?.(); };
  u.onerror = e => { begun = true; if (e.error !== "interrupted" && e.error !== "canceled") (on.failed ?? on.done)(e.error); };
  try { s.speak(u); } catch { return false; }
  // a browser that will not speak says nothing about it (Safari outside a tap): not waiting, not speaking, never begun
  setTimeout(() => { if (!begun && !s.speaking && !s.pending) { begun = true; u.onstart = u.onend = u.onerror = null; (on.failed ?? on.done)("silent"); } }, 2500);
  return true;
}
