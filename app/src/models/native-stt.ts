// The apps' dictation: Whisper base in Rust (macOS, Linux, Android), which detects the language of each utterance.
import { invokeNative, nativeModel } from "./native-model";

export const nativeStt = nativeModel("stt", 79_375_095);

export const isNativeStt = nativeStt.on;
export const initNativeStt = nativeStt.init;
export const nativeSttProgress = nativeStt.progress;
export const startNativeStt = nativeStt.start;

export async function warmNativeStt(): Promise<void> {
  if (isNativeStt()) await invokeNative("native_stt_warm").catch(() => {});
}

export async function transcribeNativeStt(samples: Float32Array, langs: string[] = []): Promise<string> {
  return invokeNative<string>("native_stt_transcribe", { samples: Array.from(samples), langs });
}
