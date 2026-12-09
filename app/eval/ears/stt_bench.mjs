// Dictation candidates on real recordings, run with the same library the app's dictation worker uses
// (transformers.js; onnxruntime-node here instead of onnxruntime-web, same graphs and decoding).
// node eval/ears/stt_bench.mjs <config> > eval/out/stt/<config>.json   (DATA=data_norm for the loudness-normalised set)
// Configs below; add one to try a model. Clips: eval/ears/data/<lang>/ from fetch_fleurs.py.
import { pipeline, env } from "@huggingface/transformers";
import { readFileSync, readdirSync } from "node:fs";
const HERE = new URL(".", import.meta.url).pathname;
env.cacheDir = HERE + "hf-cache";
const CONFIGS = {
  "base-q8-auto": { model: "onnx-community/whisper-base", dtype: { encoder_model: "q8", decoder_model_merged: "q8" } },
  "base-q8-lang": { model: "onnx-community/whisper-base", dtype: { encoder_model: "q8", decoder_model_merged: "q8" }, lang: true },
  "base-fp16enc-lang": { model: "onnx-community/whisper-base", dtype: { encoder_model: "fp16", decoder_model_merged: "q8" }, lang: true },
  "base-fp32enc-lang": { model: "onnx-community/whisper-base", dtype: { encoder_model: "fp32", decoder_model_merged: "q8" }, lang: true },
  "small-q8-lang": { model: "onnx-community/whisper-small", dtype: { encoder_model: "q8", decoder_model_merged: "q8" }, lang: true },
  "small-q4enc-lang": { model: "onnx-community/whisper-small", dtype: { encoder_model: "q4", decoder_model_merged: "q8" }, lang: true },
  "small-q8-auto": { model: "onnx-community/whisper-small", dtype: { encoder_model: "q8", decoder_model_merged: "q8" } },
  "moonshine-base-q8": { model: "onnx-community/moonshine-base-ONNX", dtype: { encoder_model: "q8", decoder_model_merged: "q8" }, only: "en_us" },
};
const name = process.argv[2], cfg = CONFIGS[name];
function wav16(path) { // PCM16 mono WAV -> Float32Array (FLEURS is 16 kHz mono)
  const b = readFileSync(path); let off = 12, fmt, data;
  while (off < b.length) { const id = b.toString("ascii", off, off + 4), sz = b.readUInt32LE(off + 4); if (id === "fmt ") fmt = { af: b.readUInt16LE(off + 8), ch: b.readUInt16LE(off + 10), sr: b.readUInt32LE(off + 12), bits: b.readUInt16LE(off + 22) }; if (id === "data") data = b.subarray(off + 8, off + 8 + sz); off += 8 + sz + (sz & 1); }
  if (fmt.sr !== 16000) throw new Error(`${path}: ${JSON.stringify(fmt)}`);
  const by = fmt.bits / 8, n = data.length / by / fmt.ch, out = new Float32Array(n);
  const rd = fmt.bits === 16 ? o => data.readInt16LE(o) / 32768 : fmt.af === 3 ? o => data.readFloatLE(o) : o => data.readInt32LE(o) / 2147483648;
  for (let i = 0; i < n; i++) { let s = 0; for (let c = 0; c < fmt.ch; c++) s += rd((i * fmt.ch + c) * by); out[i] = s / fmt.ch; }
  return out;
}
const t0 = performance.now();
const asr = await pipeline("automatic-speech-recognition", cfg.model, { dtype: cfg.dtype, device: "cpu" });
const load = performance.now() - t0, res = { name, load_ms: Math.round(load), clips: [] };
for (const lang of ["en_us", "es_419"]) {
  if (cfg.only && cfg.only !== lang) continue;
  const dir = `${HERE}${process.env.DATA || "data"}/${lang}/`, refs = JSON.parse(readFileSync(dir + "refs.json", "utf8"));
  for (const f of Object.keys(refs)) {
    const x = wav16(dir + f), opts = { task: "transcribe", chunk_length_s: 30 };
    if (cfg.lang) opts.language = lang.slice(0, 2);
    const a = performance.now(); const out = await asr(x, opts); const ms = performance.now() - a;
    res.clips.push({ lang, f, ref: refs[f], hyp: (out.text || "").trim(), ms: Math.round(ms), sec: +(x.length / 16000).toFixed(2) });
  }
}
console.log(JSON.stringify(res));
