// Bridge to the native Rust multilingual auto-detect Whisper engine in Tauri (macOS, Linux, Android).
// Recognizes English, Spanish, and 90+ languages automatically per utterance without changing settings.

export interface NativeSttProgress {
  status: "idle" | "downloading" | "paused" | "done" | "error";
  got: number;
  total: number;
  error?: string | null;
}

let supported = true;
export const isNativeStt = () => supported && typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

let state: NativeSttProgress = { status: "idle", got: 0, total: 79_375_095 };
const subs = new Set<() => void>();
const emit = () => { for (const s of subs) s(); };

export const nativeSttProgress = () => state;
export function onNativeStt(f: () => void) { subs.add(f); return () => subs.delete(f); }

let initP: Promise<void> | null = null;
async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export function initNativeStt(): Promise<void> {
  if (!isNativeStt()) return Promise.resolve();
  return initP ??= (async () => {
    const { listen } = await import("@tauri-apps/api/event");
    await listen<NativeSttProgress>("native-stt-progress", e => {
      state = e.payload;
      emit();
    });
    state = await tauriInvoke<NativeSttProgress>("native_stt_status");
    emit();
  })().catch(e => {
    if (String(e).includes("unsupported")) { supported = false; emit(); return; }
    initP = null;
  });
}

export async function startNativeStt(): Promise<void> {
  if (!isNativeStt()) return;
  await initNativeStt();
  if (state.status === "done" || state.status === "downloading") return;
  state = { ...state, status: "downloading" };
  emit();
  try {
    state = await tauriInvoke<NativeSttProgress>("native_stt_download");
  } catch (e) {
    state = { ...state, status: "error", error: String((e as Error)?.message ?? e) };
  }
  emit();
}

export async function pauseNativeStt(): Promise<void> {
  if (!isNativeStt()) return;
  await tauriInvoke("native_stt_pause").catch(() => {});
}

export async function removeNativeStt(): Promise<void> {
  if (!isNativeStt()) return;
  await tauriInvoke("native_stt_remove");
  state = { status: "idle", got: 0, total: state.total };
  emit();
}

export async function warmNativeStt(): Promise<void> {
  if (!isNativeStt()) return;
  await tauriInvoke("native_stt_warm").catch(() => {});
}

export async function transcribeNativeStt(samples: Float32Array, langs: string[] = []): Promise<string> {
  return tauriInvoke<string>("native_stt_transcribe", { samples: Array.from(samples), langs });
}
