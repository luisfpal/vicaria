// The models Vicaria can download, pinned to one revision so a file never changes under a stored copy. Sizes are
// the exact byte counts of those revisions (a download that ends at another size is thrown away).
import type { Model } from "./downloads";

const HF = "https://huggingface.co";
// the Studio voice: Supertonic 3 (int8), the same revision and files as the desktop and Android apps (tts.rs)
const STUDIO = `${HF}/askurios8/supertonic-3-int8/resolve/95618f5d61cef4923c3b802a332fd603723718f7`;
const WHISPER = `${HF}/onnx-community/whisper-base/resolve/27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c`;
const GEMMA = `${HF}/onnx-community/embeddinggemma-300m-ONNX/resolve/5090578d9565bb06545b4552f76e6bc2c93e4a66`;

export type ModelKind = "voice" | "speech" | "search";
export interface CatalogModel extends Model { kind: ModelKind; lang?: string; label: string }

const STUDIO_SIZES = {
  "duration_predictor.onnx": ["variants/mixed-fast/onnx/duration_predictor.onnx", 3_700_147],
  "text_encoder.onnx": ["variants/mixed-fast/onnx/text_encoder.onnx", 9_816_461],
  "vector_estimator.onnx": ["variants/mixed-fast/onnx/vector_estimator.onnx", 65_447_164],
  "vocoder.onnx": ["variants/mixed-fast/onnx/vocoder.onnx", 25_820_373],
  "tts.json": ["onnx/tts.json", 8_253],
  "unicode_indexer.json": ["onnx/unicode_indexer.json", 277_676],
  "F5.json": ["voice_styles/F5.json", 291_479],
  "F1.json": ["voice_styles/F1.json", 292_046],
  "F2.json": ["voice_styles/F2.json", 292_423],
  "F3.json": ["voice_styles/F3.json", 290_794],
  "F4.json": ["voice_styles/F4.json", 291_808],
  "M5.json": ["voice_styles/M5.json", 291_469],
  "M2.json": ["voice_styles/M2.json", 292_055],
  "M1.json": ["voice_styles/M1.json", 291_748],
} as const;
export const STUDIO_FILES = Object.fromEntries(Object.entries(STUDIO_SIZES).map(([k, [path]]) => [k, `${STUDIO}/${path}`])) as Record<keyof typeof STUDIO_SIZES, string>;
export const CATALOG: CatalogModel[] = [
  { id: "voice", kind: "voice", label: "Studio voice", files: Object.values(STUDIO_SIZES).map(([path, size]) => ({ url: `${STUDIO}/${path}`, size })) },
];
// the voices before the Studio voice reached the browser: a reader who wanted one gets the Studio voice instead
export const RETIRED_VOICES = ["voice-en", "voice-es"];
export const GEMMA_FILES = ["config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_quantized.onnx", "onnx/model_quantized.onnx_data"];
const GEMMA_SIZES = [1_765, 20_323_312, 1_156_830, 567_874, 308_890_624];
CATALOG.push({ id: "search", kind: "search", label: "Search by meaning", files: GEMMA_FILES.map((f, i) => ({ url: `${GEMMA}/${f}`, size: GEMMA_SIZES[i] })) });
export const WHISPER_FILES = ["config.json", "generation_config.json", "preprocessor_config.json", "tokenizer.json", "tokenizer_config.json", "onnx/encoder_model_quantized.onnx", "onnx/decoder_model_merged_quantized.onnx"];
const WHISPER_SIZES = [2_243, 3_832, 339, 2_480_466, 282_682, 23_201_314, 53_693_315];
CATALOG.push({ id: "speech", kind: "speech", label: "Dictation for browsers without it", files: WHISPER_FILES.map((f, i) => ({ url: `${WHISPER}/${f}`, size: WHISPER_SIZES[i] })) });
export const modelById = (id: string) => CATALOG.find(m => m.id === id);
export { WHISPER, GEMMA };
