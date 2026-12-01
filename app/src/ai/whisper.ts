// Dictation by Whisper: record from the microphone, turn the recording into 16 kHz mono samples, trim
// leading/trailing silence, and transcribe on-device with automatic language detection (English, Spanish, etc.).
// On native Tauri builds, runs via Rust ONNX Runtime (~200 ms); elsewhere runs in a Web Worker.
import { client } from "../workers/rpc";
import { isNativeStt, transcribeNativeStt, warmNativeStt } from "../models/native-stt";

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
// Whisper turns silence into a word ("you", "Thank you."): a recording with no voice in it (RMS under -54 dBFS,
// below a quiet room through a phone microphone) gives no text instead
export function silent(samples: Float32Array): boolean {
  let sum = 0; for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return !samples.length || Math.sqrt(sum / samples.length) < 0.0012;
}
// Trim leading/trailing silence (20 ms windows, 300 ms padding) to keep speech crisp without clipping soft syllables
export function trimSilence(samples: Float32Array, sr = 16000): Float32Array {
  const win = Math.floor(sr * 0.02), pad = Math.floor(sr * 0.3), thresh = 0.0025;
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
export function warmDictation() {
  if (isNativeStt()) void warmNativeStt();
}
export const transcribe = async (samples: Float32Array, lang = "auto") => {
  if (silent(samples)) return "";
  const trimmed = trimSilence(samples);
  if (isNativeStt()) return transcribeNativeStt(trimmed);
  const code = lang && lang !== "auto" ? lang.split("-")[0].toLowerCase() : "auto";
  return w.call<string>("transcribe", [trimmed, code], [trimmed.buffer]);
};
