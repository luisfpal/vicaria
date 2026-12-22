// Podcast transcripts written on the device: Parakeet TDT 0.6B v3 in Rust (src-tauri/src/asr.rs), 25 European
// languages, one 660 MB download. Each job reports how far it got (the episode's bytes, then its seconds).
import { invokeNative, nativeModel } from "./native-model";

export const asrModel = nativeModel("asr", 660_162_990);

export interface AsrJob { key: string; phase: "audio" | "waiting" | "words"; done: number; total: number }

export async function onAsrJob(f: (j: AsrJob) => void): Promise<() => void> {
  const { listen } = await import("@tauri-apps/api/event");
  return listen<AsrJob>("native-asr-job", e => f(e.payload));
}

// words of the whole episode, each with its start in seconds
export const transcribeOnDevice = (key: string, url: string) => invokeNative<[number, string][]>("native_asr_transcribe", { key, url });
export const stopTranscribing = () => invokeNative("native_asr_stop").catch(() => {});
