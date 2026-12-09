// Dictation by Whisper: record from the microphone, turn the recording into 16 kHz mono samples, trim
// leading/trailing silence, and transcribe on-device with automatic language detection (English, Spanish, etc.).
// On native Tauri builds, runs via Rust ONNX Runtime (~200 ms); elsewhere runs in a Web Worker.
import { client } from "../workers/rpc";
import { isNativeStt, transcribeNativeStt, warmNativeStt } from "../models/native-stt";
import { lang as uiLang } from "../core/i18n";

const w = client(() => new Worker(new URL("../workers/whisper.worker.ts", import.meta.url), { type: "module" }));
export const canRecord = () => typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

export interface Recording { stop(): Promise<Float32Array> }
export async function record(): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  }).catch(() => navigator.mediaDevices.getUserMedia({ audio: true }));
  const rec = new MediaRecorder(stream), parts: Blob[] = [];
  rec.ondataavailable = e => parts.push(e.data);
  rec.start();
  return {
    stop: () => new Promise(ok => {
      rec.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        ok(await samplesOf(new Blob(parts, { type: rec.mimeType })));
      };
      rec.stop();
    }),
  };
}
// decoded at 16 kHz (what Whisper reads), channels averaged
async function samplesOf(b: Blob): Promise<Float32Array> {
  const ctx = new AudioContext({ sampleRate: 16000 });
  try {
    const buf = await ctx.decodeAudioData(await b.arrayBuffer());
    const out = new Float32Array(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < out.length; i++) out[i] += d[i] / buf.numberOfChannels; }
    return out;
  } finally { void ctx.close(); }
}
// Loudness of a recording in 20 ms windows: the loudest window and the room's floor (the 20th percentile).
function levels(samples: Float32Array, sr = 16000): { peak: number; floor: number } {
  const win = Math.floor(sr * 0.02), rms: number[] = [];
  for (let i = 0; i + win <= samples.length; i += win) { let s = 0; for (let j = i; j < i + win; j++) s += samples[j] * samples[j]; rms.push(Math.sqrt(s / win)); }
  if (!rms.length) return { peak: 0, floor: 0 };
  const sorted = [...rms].sort((a, b) => a - b);
  return { peak: sorted[sorted.length - 1], floor: sorted[Math.floor(sorted.length * 0.2)] };
}
// Whisper turns silence into a word ("you", "Thank you."): a recording with no voice gives no text instead. No voice
// means nothing rises above a quiet room (the loudest moment under three times the floor) or nothing is there at all
// (under -66 dBFS). Judged against the room, not a fixed level: a soft voice or a phone held away (peaks near
// -50 dBFS) is speech, and the old fixed gate threw 29 of 80 real recordings away.
export function silent(samples: Float32Array): boolean {
  if (!samples.length) return true;
  const { peak, floor } = levels(samples);
  return peak < 0.0005 || (peak < 0.02 && peak < floor * 3); // loud (over -34 dBFS) is never just the room
}
// Trim leading/trailing silence (20 ms windows, 300 ms padding) relative to the recording's own level, so soft speech
// keeps its first and last syllables
export function trimSilence(samples: Float32Array, sr = 16000): Float32Array {
  const win = Math.floor(sr * 0.02), pad = Math.floor(sr * 0.3);
  const { peak, floor } = levels(samples, sr), thresh = Math.max(0.0003, floor * 2, peak * 0.05);
  let first = -1, last = -1;
  for (let i = 0; i + win <= samples.length; i += win) {
    let s = 0; for (let j = i; j < i + win; j++) s += samples[j] * samples[j];
    if (Math.sqrt(s / win) >= thresh) {
      if (first < 0) first = i;
      last = i + win;
    }
  }
  if (first < 0) return samples;
  const a = Math.max(0, first - pad), z = Math.min(samples.length, last + pad);
  return samples.slice(a, z);
}
// The languages a reader may be speaking: the one asked for, or else the app's language, the book's, English and
// Spanish. The engines choose among these only: Whisper on its own picked among 99 (short clips went wrong), and the
// browser engine picked none at all (it assumed English, and translated Spanish speech into English).
export function speechLangs(lang = "auto", book?: string): string[] {
  const base = (x?: string) => (x || "").toLowerCase().split(/[-_]/)[0];
  if (lang && lang !== "auto") return [base(lang)];
  return [...new Set([base(uiLang), base(book), "en", "es"].filter(Boolean))];
}
export function warmDictation() {
  if (isNativeStt()) void warmNativeStt();
  else void w.call("warm", []).catch(() => {});
}
export const transcribe = async (samples: Float32Array, lang = "auto", book?: string) => {
  if (silent(samples)) return "";
  const trimmed = trimSilence(samples), langs = speechLangs(lang, book);
  if (isNativeStt()) return transcribeNativeStt(trimmed, langs);
  return w.call<string>("transcribe", [trimmed, langs], [trimmed.buffer]);
};
