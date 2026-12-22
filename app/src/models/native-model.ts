// A model the apps keep on the device through Rust (src-tauri/src/dl.rs): its download state, kept current by the
// native progress event, and the calls to fetch, pause and remove it. Each native engine is one of these.

export interface NativeProgress {
  status: "idle" | "downloading" | "paused" | "done" | "error";
  got: number;
  total: number;
  error?: string | null;
}

export interface NativeModel {
  on(): boolean;
  init(): Promise<void>;
  progress(): NativeProgress;
  subscribe(f: () => void): () => void;
  start(): Promise<void>;
  pause(): Promise<void>;
  remove(): Promise<void>;
}

export const inApp = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function invokeNative<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

// `name` is the command family (native_<name>_status, _download, _pause, _remove) and the event native-<name>-progress
export function nativeModel(name: string, total: number): NativeModel {
  let supported = true;
  let state: NativeProgress = { status: "idle", got: 0, total };
  let initP: Promise<void> | null = null;
  const subs = new Set<() => void>();
  const emit = () => { for (const s of subs) s(); };
  const on = () => supported && inApp();
  const init = (): Promise<void> => {
    if (!on()) return Promise.resolve();
    return initP ??= (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      await listen<NativeProgress>(`native-${name}-progress`, e => { state = e.payload; emit(); });
      state = await invokeNative<NativeProgress>(`native_${name}_status`);
      emit();
    })().catch(e => {
      if (String(e).includes("unsupported")) { supported = false; emit(); return; }
      initP = null;
    });
  };
  return {
    on,
    init,
    progress: () => state,
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
    async start() {
      if (!on()) return;
      await init();
      if (state.status === "done" || state.status === "downloading") return;
      state = { ...state, status: "downloading" };
      emit();
      try {
        await invokeNative(`native_${name}_download`);
        state = await invokeNative<NativeProgress>(`native_${name}_status`);
      } catch (e) {
        state = { ...state, status: "error", error: String((e as Error)?.message ?? e) };
      }
      emit();
    },
    async pause() { if (on()) await invokeNative(`native_${name}_pause`).catch(() => {}); },
    async remove() {
      if (!on()) return;
      await invokeNative(`native_${name}_remove`);
      state = { status: "idle", got: 0, total: state.total };
      emit();
    },
  };
}
