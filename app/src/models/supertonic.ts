// The Studio voice in the browser, run in the voice worker: Supertonic 3, the same model and the same rules as the
// desktop and Android apps (src-tauri/src/tts.rs), on ONNX Runtime's WebAssembly. It reads characters, so it needs no
// phonemizer, and one download speaks 31 languages. Files come from the model downloads (models/opfs.ts).
import * as ort from "onnxruntime-web/webgpu"; // the same runtime as search by meaning: one download for both
import { setupWasm } from "./ort";
import { modelFile } from "./opfs";
import { STUDIO_FILES } from "./catalog";
import { PACE, cleanForVoice, splitForVoice, startNoise, studioLang, trimAndFade, voiceIds } from "./supertonic-text";

type Style = { ttl: ort.Tensor; dp: ort.Tensor };
interface Engine { dp: ort.InferenceSession; te: ort.InferenceSession; ve: ort.InferenceSession; vo: ort.InferenceSession; indexer: number[]; sampleRate: number; chunk: number; dim: number }

const VOICES = new Set(["F1", "F2", "F3", "F4", "F5", "M1", "M2", "M5"]);
let engine: Promise<Engine> | null = null;
const styles = new Map<string, Promise<Style>>();
// More flow steps give smoother prosody (8, as on the desktop). Measured in the browser on an M5 Pro: with threads 0.19
// of real time at 8 steps and 0.12 at 5, without them (a page's first visit, before the service worker isolates it)
// 0.64 and 0.43. Without threads it starts at 5, and a device that needs more than 0.4 reads at 5 from then on.
let steps = (self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated ? 8 : 5;

async function need(name: keyof typeof STUDIO_FILES): Promise<File> {
  const f = await modelFile(STUDIO_FILES[name]);
  if (!f) throw new Error("The voice is not downloaded yet.");
  return f;
}
const json = async <T>(name: keyof typeof STUDIO_FILES) => JSON.parse(await (await need(name)).text()) as T;
const flat = (v: unknown, out: number[] = []): number[] => { if (Array.isArray(v)) for (const x of v) flat(x, out); else out.push(v as number); return out; };

export function setupOrt() { setupWasm(ort.env.wasm); }

function load(): Promise<Engine> {
  engine ??= (async () => {
    const cfg = await json<{ ae: { sample_rate: number; base_chunk_size: number }; ttl: { latent_dim: number; chunk_compress_factor: number } }>("tts.json");
    const session = async (name: "duration_predictor.onnx" | "text_encoder.onnx" | "vector_estimator.onnx" | "vocoder.onnx") =>
      ort.InferenceSession.create(new Uint8Array(await (await need(name)).arrayBuffer()), { executionProviders: ["wasm"] });
    const [dp, te, ve, vo, indexer] = await Promise.all([
      session("duration_predictor.onnx"), session("text_encoder.onnx"), session("vector_estimator.onnx"), session("vocoder.onnx"), json<number[]>("unicode_indexer.json"),
    ]);
    const f = cfg.ttl.chunk_compress_factor;
    return { dp, te, ve, vo, indexer, sampleRate: cfg.ae.sample_rate, chunk: cfg.ae.base_chunk_size * f, dim: cfg.ttl.latent_dim * f };
  })();
  engine.catch(() => { engine = null; });
  return engine;
}

function style(voice: string): Promise<Style> {
  const v = VOICES.has(voice) ? voice : "F5";
  let s = styles.get(v);
  if (!s) {
    s = json<{ style_ttl: { dims: number[]; data: unknown }; style_dp: { dims: number[]; data: unknown } }>(`${v}.json` as keyof typeof STUDIO_FILES).then(j => ({
      ttl: new ort.Tensor("float32", Float32Array.from(flat(j.style_ttl.data)), j.style_ttl.dims),
      dp: new ort.Tensor("float32", Float32Array.from(flat(j.style_dp.data)), j.style_dp.dims),
    }));
    s.catch(() => styles.delete(v));
    styles.set(v, s);
  }
  return s;
}

export async function warm(): Promise<void> { await Promise.all([load(), style("F5")]); }

async function piece(e: Engine, st: Style, text: string, lang: string, rate: number): Promise<Float32Array> {
  const ids = voiceIds(text, lang, e.indexer), L = ids.length;
  const idT = new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, L]);
  const mask = new ort.Tensor("float32", new Float32Array(L).fill(1), [1, 1, L]);
  const d = await e.dp.run({ text_ids: idT, style_dp: st.dp, text_mask: mask });
  const dur = Math.max(0.2, (d.duration.data as Float32Array)[0]) / (PACE * Math.min(2.5, Math.max(0.5, rate)));
  const emb = (await e.te.run({ text_ids: idT, style_ttl: st.ttl, text_mask: mask })).text_emb;
  const wavLen = Math.max(e.chunk, Math.floor(dur * e.sampleRate)), latLen = Math.ceil(wavLen / e.chunk);
  const latentMask = new ort.Tensor("float32", new Float32Array(latLen).fill(1), [1, 1, latLen]);
  let x = startNoise(e.dim * latLen);
  const n = steps, t0 = performance.now();
  for (let k = 0; k < n; k++) {
    const o = await e.ve.run({
      noisy_latent: new ort.Tensor("float32", x, [1, e.dim, latLen]), text_emb: emb, style_ttl: st.ttl, latent_mask: latentMask, text_mask: mask,
      current_step: new ort.Tensor("float32", [k], [1]), total_step: new ort.Tensor("float32", [n], [1]),
    });
    x = o.denoised_latent.data as Float32Array;
  }
  const wav = (await e.vo.run({ latent: new ort.Tensor("float32", x, [1, e.dim, latLen]) })).wav_tts.data as Float32Array;
  if ((performance.now() - t0) / 1000 > 0.4 * (wavLen / e.sampleRate)) steps = 5;
  return trimAndFade(wav.subarray(0, Math.min(wavLen, wav.length)), e.sampleRate);
}

// One sentence at a time, in the order asked (the player asks for the next ones ahead): run side by side they would
// share the processor, so the sentence needed now would come no sooner than the last one asked, and every piece would
// look slow enough to drop to 5 steps. The native engine holds a lock for the same reason.
let queue: Promise<unknown> = Promise.resolve();
export function speak(lang: string, text: string, rate = 1, voice = "F5"): Promise<{ pcm: Float32Array; sampleRate: number }> {
  const run = queue.then(() => sentence(lang, text, rate, voice));
  queue = run.catch(() => {});
  return run;
}

// Audio for one sentence: samples in -1..1 and their rate. A long sentence is made in pieces joined by a comma's pause.
async function sentence(lang: string, text: string, rate: number, voice: string): Promise<{ pcm: Float32Array; sampleRate: number }> {
  const [e, st] = await Promise.all([load(), style(voice)]);
  const clean = cleanForVoice(text);
  if (!clean) return { pcm: new Float32Array(0), sampleRate: e.sampleRate };
  const l = studioLang(lang) ?? "en";
  const parts: Float32Array[] = [];
  const breath = new Float32Array(Math.round(e.sampleRate * 0.16));
  for (const [i, p] of splitForVoice(clean).entries()) { if (i) parts.push(breath); parts.push(await piece(e, st, p, l, rate)); }
  const pcm = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
  let at = 0; for (const p of parts) { pcm.set(p, at); at += p.length; }
  return { pcm, sampleRate: e.sampleRate };
}
