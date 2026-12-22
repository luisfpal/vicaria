import { normalizeForSpeech } from "../core/tts-normalize";
import { STUDIO_LANGS, studioLang } from "./supertonic-text";
// Bridge to the native Rust Supertonic 3 INT8 voice engine in Tauri (macOS, Linux, Android).
// Zero overhead outside Tauri (isNativeTts() is false, nothing imported until needed).

export interface StudioVoice {
  id: string;
  name: string;
  tone: string;
}

export const STUDIO_VOICES: StudioVoice[] = [
  { id: "F5", name: "Sol", tone: "Warm" },
  { id: "F1", name: "Aria", tone: "Calm" },
  { id: "F3", name: "Clara", tone: "Clear" },
  { id: "F2", name: "Nova", tone: "Bright" },
  { id: "F4", name: "Elena", tone: "Crisp" },
  { id: "M5", name: "Leo", tone: "Warm" },
  { id: "M2", name: "Marcus", tone: "Deep" },
  { id: "M1", name: "Alex", tone: "Upbeat" },
];

export interface NativeTtsProgress {
  status: "idle" | "downloading" | "paused" | "done" | "error";
  got: number;
  total: number;
  error?: string | null;
}

const VOICE_KEY = "vicaria.studio.voice";

export const NATIVE_TTS_LANGS = STUDIO_LANGS;
export const supportsNativeLang = (lang: string): boolean => !!studioLang(lang);

let supported = true;
export const isNativeTts = () => supported && typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function getStudioVoice(): string {
  try {
    const v = localStorage.getItem(VOICE_KEY);
    if (v && STUDIO_VOICES.some(s => s.id === v)) return v;
  } catch { /* ignore */ }
  return "F5";
}

export function setStudioVoice(id: string) {
  if (!STUDIO_VOICES.some(s => s.id === id)) return;
  try { localStorage.setItem(VOICE_KEY, id); } catch { /* ignore */ }
  emit();
}


let state: NativeTtsProgress = { status: "idle", got: 0, total: 107_403_896 };
const subs = new Set<() => void>();
const emit = () => { for (const s of subs) s(); };

export const nativeTtsProgress = () => state;
export function onNativeTts(f: () => void) { subs.add(f); return () => subs.delete(f); }

let initP: Promise<void> | null = null;
async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export function initNativeTts(): Promise<void> {
  if (!isNativeTts()) return Promise.resolve();
  return initP ??= (async () => {
    const { listen } = await import("@tauri-apps/api/event");
    await listen<NativeTtsProgress>("native-tts-progress", e => {
      state = e.payload;
      emit();
    });
    state = await tauriInvoke<NativeTtsProgress>("native_tts_status");
    emit();
  })().catch(e => {
    if (String(e).includes("unsupported")) { supported = false; emit(); return; }
    initP = null;
  });
}

export async function startNativeTts(): Promise<void> {
  if (!isNativeTts()) return;
  await initNativeTts();
  if (state.status === "done" || state.status === "downloading") return;
  state = { ...state, status: "downloading" };
  emit();
  try {
    state = await tauriInvoke<NativeTtsProgress>("native_tts_download");
  } catch (e) {
    state = { ...state, status: "error", error: String((e as Error)?.message ?? e) };
  }
  emit();
}

export async function pauseNativeTts(): Promise<void> {
  if (!isNativeTts()) return;
  await tauriInvoke("native_tts_pause").catch(() => {});
}

export async function removeNativeTts(): Promise<void> {
  if (!isNativeTts()) return;
  await tauriInvoke("native_tts_remove");
  state = { status: "idle", got: 0, total: state.total };
  emit();
}

export async function warmNativeTts(): Promise<void> {
  if (!isNativeTts()) return;
  await tauriInvoke("native_tts_warm");
}

export async function speakNativeTts(
  text: string,
  lang: string,
  rate: number,
  voice = getStudioVoice(),
): Promise<{ pcm: Float32Array; sampleRate: number }> {
  // the voice reads characters: numbers, Roman numerals, abbreviations and symbols are turned into words first
  const spoken = normalizeForSpeech(text, lang);
  if (!/[\p{L}\p{N}]/u.test(spoken)) return { pcm: new Float32Array(0), sampleRate: 44100 };
  const buf = await tauriInvoke<ArrayBuffer>("native_tts_speak", { text: spoken, lang, voice, rate });
  const view = new DataView(buf);
  const sampleRate = view.getUint32(0, true);
  const pcm = new Float32Array(buf, 4);
  return { pcm: pcm.slice(), sampleRate };
}
