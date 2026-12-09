// Which shell the app runs in, and its version: tiny and dependency-free, so the first screen can ask without loading
// the updaters (updates.ts, nativeupdate.ts), which are imported only after the library is on screen.
export const isNative = (): boolean => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export const isAndroidNative = (): boolean => isNative() && typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
export const isIosNative = (): boolean => isNative() && typeof navigator !== "undefined" && (/iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Mac/i.test(navigator.platform) && navigator.maxTouchPoints > 1));
export const VERSION = typeof __APP_VERSION__ === "undefined" ? "dev" : `${__APP_VERSION__} (${typeof __BUILD__ === "undefined" ? "dev" : __BUILD__})`;
declare const __APP_VERSION__: string;
declare const __BUILD__: string;
