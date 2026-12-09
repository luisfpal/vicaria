// Dictation for browsers with no speech recognizer of their own (Firefox, the Linux app): Whisper base (q8) turns a
// recording into text on this device. Model files come from the model downloads only; nothing goes to the network.
import { serve } from "./rpc";
import { env, pipeline, Tensor, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import { setupWasm } from "../models/ort";
import { modelFile } from "../models/opfs";
import { WHISPER, WHISPER_FILES } from "../models/catalog";

const MODEL = "onnx-community/whisper-base", REV = WHISPER.split("/resolve/")[1];
env.allowLocalModels = false;
env.useBrowserCache = false;
env.useCustomCache = true;
env.customCache = {
  async match(req: string | Request) {
    const url = typeof req === "string" ? req : req.url;
    const f = WHISPER_FILES.find(n => url.endsWith(`/${n}`) && url.includes(MODEL));
    const file = f ? await modelFile(`${WHISPER}/${f}`) : undefined;
    return file ? new Response(file, { headers: { "content-length": String(file.size) } }) : undefined;
  },
  async put() { /* the downloads own the files */ },
} as never;
setupWasm((env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number } }).wasm);

let asr: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
const model = () => asr ??= (pipeline("automatic-speech-recognition", MODEL, { dtype: "q8", device: "wasm", revision: REV }) as Promise<AutomaticSpeechRecognitionPipeline>).catch(e => { asr = null; throw e; });

// The language spoken, among the reader's languages: one decoder step from <|startoftranscript|>, then the most
// likely of the candidates' language tokens. transformers.js does not detect a language itself (it assumes English).
async function detect(asr: AutomaticSpeechRecognitionPipeline, samples: Float32Array, langs: string[]): Promise<string> {
  const gc = (asr.model as unknown as { generation_config: { decoder_start_token_id: number; lang_to_id: Record<string, number> } }).generation_config;
  const { input_features } = await (asr.processor as unknown as (x: Float32Array) => Promise<{ input_features: Tensor }>)(samples);
  const out = await (asr.model as unknown as (x: object) => Promise<{ logits: Tensor }>)({ input_features, decoder_input_ids: new Tensor("int64", BigInt64Array.from([BigInt(gc.decoder_start_token_id)]), [1, 1]) });
  const data = out.logits.data as Float32Array, V = out.logits.dims[out.logits.dims.length - 1], row = data.subarray(data.length - V);
  let best = langs[0], score = -Infinity;
  for (const l of langs) { const id = gc.lang_to_id[`<|${l}|>`]; if (id != null && row[id] > score) { score = row[id]; best = l; } }
  return best;
}

serve({
  // load the model before the first words, so the first turn of a conversation is as quick as the rest
  async warm() { await model(); return true; },
  // mono 16 kHz samples in, text out; `langs` are the languages the reader may be speaking (one: use it; several: detect).
  // One at a time: the runtime cannot run two inferences on one model at once (an early transcription during a pause
  // and the final one can overlap), so each waits for the one before.
  transcribe(samples: Float32Array, langs: string[] | string) {
    const run = queue.then(() => transcribeNow(samples, langs));
    queue = run.catch(() => {});
    return run;
  },
});

let queue: Promise<unknown> = Promise.resolve();
async function transcribeNow(samples: Float32Array, langs: string[] | string): Promise<string> {
  const asr = await model();
  const list = (Array.isArray(langs) ? langs : [langs]).filter(l => l && l !== "auto");
  const language = list.length > 1 ? await detect(asr, samples, list) : list[0] || "en";
  const out = await asr(samples, { task: "transcribe", chunk_length_s: 30, language });
  return ((Array.isArray(out) ? out[0] : out).text ?? "").trim();
}
