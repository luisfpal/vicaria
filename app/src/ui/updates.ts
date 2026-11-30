// Updates (DESIGN section 10). Desktop shells use Tauri's signed updater (latest.json -> minisign verify -> install
// -> relaunch); Android checks GitHub Releases directly and downloads/installs the signed APK via MainActivity's
// VicariaUpdater bridge; web/PWA builds use the service worker with rollback on bad builds.
import { toast, dismiss, BASE } from "./state";
import { isBusy, whenIdle } from "../core/busy";
import { openState } from "../core/idb";
import { t } from "../core/i18n";
import { isNative, isAndroidNative, isIosNative, nativeUpdater, checkAndroidRelease, NATIVE_CHECK_EVERY } from "./nativeupdate";

interface AndroidUpdaterBridge { downloadAndInstall(url: string, version: string): void }
let native: ReturnType<typeof nativeUpdater> | null = null;
let androidOffered: string | null = null;
let progressToastId: number | null = null;

function setProgressToast(msg: string, sticky = true) {
  if (progressToastId != null) dismiss(progressToastId);
  progressToastId = toast(msg, sticky ? { sticky: true } : { ms: 6000 });
}
function clearProgressToast() {
  if (progressToastId != null) { dismiss(progressToastId); progressToastId = null; }
}

function startAndroidInstall(url: string, version: string) {
  const w = window as unknown as { VicariaUpdater?: AndroidUpdaterBridge; __vicUpdateState?: (state: string, val: number) => void };
  if (!w.VicariaUpdater) {
    window.open(url, "_blank", "noopener");
    return;
  }
  w.__vicUpdateState = (state: string, val: number) => {
    if (state === "progress") setProgressToast(t("updates.downloading", { version, pct: Math.max(0, Math.min(99, val)) }), true);
    else if (state === "permission") setProgressToast(t("updates.allowInstall"), true);
    else if (state === "ready") setProgressToast(t("updates.installReady", { version }), false);
    else if (state === "error") {
      clearProgressToast();
      toast(t("updates.nativeFailed", { version }), {
        sticky: true,
        action: { label: t("updates.download"), run: () => window.open(url, "_blank", "noopener") },
      });
    }
  };
  w.VicariaUpdater.downloadAndInstall(url, version);
}

async function checkAndroid(quiet = false): Promise<"found" | "latest" | "error"> {
  try {
    const rel = await checkAndroidRelease(__APP_VERSION__);
    if (!rel) return "latest";
    if (!quiet) {
      // Explicit click in Settings: download and open installer immediately (1-tap update).
      androidOffered = rel.version;
      startAndroidInstall(rel.url, rel.version);
      return "found";
    }
    if (androidOffered !== rel.version) {
      androidOffered = rel.version;
      toast(t("updates.nativeReady", { version: rel.version }), {
        sticky: true,
        action: { label: t("updates.updateNow"), run: () => startAndroidInstall(rel.url, rel.version) },
      });
    }
    return "found";
  } catch {
    if (!quiet) toast(t("updates.checkFailed"));
    return "error";
  }
}

let desktopCheckFailed = false;
function setupNative() {
  if (isIosNative()) return; // Native iOS updates through AltStore/SideStore or App Store
  if (isAndroidNative()) {
    void checkAndroid(true);
    setInterval(() => void checkAndroid(true), NATIVE_CHECK_EVERY);
    return;
  }
  native = nativeUpdater({
    check: async () => { const { check } = await import("@tauri-apps/plugin-updater"); return check(); },
    relaunch: async () => { const { relaunch } = await import("@tauri-apps/plugin-process"); return relaunch(); },
    isBusy, whenIdle,
    offer: (version, install) => toast(t("updates.nativeReady", { version }), { sticky: true, action: { label: t("updates.restart"), run: install } }),
    progress: (version, pct) => setProgressToast(t("updates.downloading", { version, pct }), true),
    installing: (version) => setProgressToast(t("updates.installing", { version }), true),
    failed: (version) => {
      clearProgressToast();
      toast(t("updates.nativeFailed", { version }), { sticky: true, action: { label: t("updates.download"), run: () => window.open("https://github.com/luisfpal/vicaria/releases/latest", "_blank", "noopener") } });
    },
    checkFailed: () => { desktopCheckFailed = true; toast(t("updates.checkFailed")); },
  });
  void native.run(true);
  setInterval(() => void native?.run(false), NATIVE_CHECK_EVERY);
}

export const VERSION = `${__APP_VERSION__} (${__BUILD__})`;
declare const __APP_VERSION__: string;
declare const __BUILD__: string;
export const CHECK_EVERY = 6 * 3600_000;

let reg: ServiceWorkerRegistration | null = null;
let pending: ServiceWorker | null = null;
let lastCheck = 0, offered = false, touched = false;
const started = performance.now();

function ask<T>(msg: unknown, to = navigator.serviceWorker?.controller): Promise<T | null> {
  if (!to) return Promise.resolve(null);
  return new Promise(ok => {
    const ch = new MessageChannel(), t = setTimeout(() => ok(null), 3000);
    ch.port1.onmessage = e => { clearTimeout(t); ok(e.data as T); };
    to.postMessage(msg, [ch.port2]);
  });
}
interface Info { version: string; serving: string; previous: string | null; bad: string[]; clients: number }
const apply = () => { pending?.postMessage({ t: "skip" }); };

async function decide() {
  if (!pending) return;
  const info = await ask<Info>({ t: "info" });
  const alone = !info || info.clients <= 1;
  const quiet = (!touched && performance.now() - started < 10_000) || document.hidden;
  if (alone && quiet) {
    if (!isBusy()) { apply(); return; }
    whenIdle(() => void decide()); return;
  }
  if (!offered) { offered = true; toast(t("updates.ready"), { sticky: true, action: { label: t("updates.reload"), run: () => whenIdle(apply) } }); }
}

async function running(): Promise<string | null> {
  try { return (await (await fetch(`${BASE}/version.txt`)).text()).trim() || null; } catch { return null; }
}
async function rollback(why: string): Promise<boolean> {
  const r = await ask<{ ok: boolean }>({ t: "rollback", why });
  if (r?.ok) { whenIdle(() => location.reload()); return true; }
  return false;
}
async function check() {
  lastCheck = Date.now();
  if (!reg) return;
  await reg.update().catch(() => {});
  try {
    const u = await (await fetch(`${BASE}/update.json`, { cache: "no-store" })).json() as { bad?: string[] };
    const me = await running();
    if (me && u.bad?.includes(me) && !(await rollback("marked bad in update.json")))
      toast(t("updates.knownProblem"), { sticky: true });
  } catch { /* no update.json, or offline */ }
}

export async function afterOpen() {
  if (openState.unusable) {
    if (await rollback(`library structure: ${openState.failed?.error ?? "missing " + openState.unusable.join(", ")}`)) return;
    toast(t("updates.unusable"), { sticky: true, action: { label: t("updates.reload"), run: () => location.reload() } });
  } else if (openState.failed) {
    console.warn("library upgrade did not finish; this version keeps working and tries again next launch:", openState.failed.error);
  } else if (openState.newer) {
    await check();
  }
}

export function setupUpdates() {
  if (isNative()) { setupNative(); return; }
  if (!("serviceWorker" in navigator) || !isSecureContext || import.meta.env.DEV) return;
  const mark = () => { touched = true; };
  addEventListener("pointerdown", mark, { once: true }); addEventListener("keydown", mark, { once: true });
  navigator.serviceWorker.register(`${BASE}/sw.js`, { scope: `${BASE}/` }).then(r => {
    reg = r; lastCheck = Date.now();
    const ready = (w: ServiceWorker) => { pending = w; decide(); };
    if (r.waiting && navigator.serviceWorker.controller) ready(r.waiting);
    r.addEventListener("updatefound", () => {
      const w = r.installing; if (!w) return;
      w.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) ready(w); });
    });
    check();
    setInterval(() => { if (Date.now() - lastCheck >= CHECK_EVERY) check(); }, 3600_000);
  }).catch(() => {});
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - lastCheck >= CHECK_EVERY) check();
    if (document.hidden && pending) whenIdle(() => { if (document.hidden) decide(); });
  });
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloading) return;
    reloading = true;
    if (isBusy()) toast(t("updates.otherTab"), { sticky: true });
    whenIdle(() => location.reload());
  });
}

export async function checkForUpdate(): Promise<"found" | "latest" | "error"> {
  if (isIosNative()) return "latest";
  if (isAndroidNative()) return checkAndroid(false);
  if (native) {
    desktopCheckFailed = false;
    const found = await native.run(false, true);
    if (found) return "found";
    return desktopCheckFailed ? "error" : "latest";
  }
  if (!reg) return "latest";
  await check();
  if (pending) { whenIdle(apply); return "found"; }
  return (reg.installing || reg.waiting) ? "found" : "latest";
}
