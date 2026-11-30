// Updates inside the desktop shell (Tauri) and Android native shell.
// Desktop shells read latest.json from GitHub Releases, verify its minisign signature against the bundled public key,
// stream download progress, install, and relaunch. Android checks GitHub Releases directly and downloads the signed APK
// through MainActivity's VicariaUpdater bridge.
export const isNative = (): boolean => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export const isAndroidNative = (): boolean => isNative() && typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
export const isIosNative = (): boolean => isNative() && typeof navigator !== "undefined" && (/iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Mac/i.test(navigator.platform) && navigator.maxTouchPoints > 1));

// Compare dotted numeric semver tags (e.g. "v1.2.0" > "1.0.1"); ignores pre-release suffix when comparing stable.
export function semverGt(remote: string, local: string): boolean {
  const clean = (s: string) => s.trim().replace(/^v/i, "").split("-")[0].split(".").map(n => parseInt(n, 10) || 0);
  const a = clean(remote), b = clean(local);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0, y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

export interface AndroidRelease { version: string; url: string }
const REL_API = "https://api.github.com/repos/luisfpal/vicaria/releases/latest";
const REL_FALLBACK = "https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Android.apk";

export async function checkAndroidRelease(currentVersion: string, fetcher: typeof fetch = fetch): Promise<AndroidRelease | null> {
  const r = await fetcher(REL_API, { headers: { accept: "application/vnd.github+json" } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json() as { tag_name?: string; draft?: boolean; prerelease?: boolean; assets?: { name?: string; browser_download_url?: string }[] };
  if (j.draft || j.prerelease || !j.tag_name) return null;
  const ver = j.tag_name.replace(/^v/i, "");
  if (!semverGt(ver, currentVersion)) return null;
  const apk = (j.assets || []).find(a => a.name && (/_android\.apk$/i.test(a.name) || /^Vicaria-Android\.apk$/i.test(a.name)) && a.browser_download_url)?.browser_download_url;
  return { version: ver, url: apk || REL_FALLBACK };
}

export type DownloadEvent =
  | { event: "Started"; data: { contentLength?: number } }
  | { event: "Progress"; data: { chunkLength: number } }
  | { event: "Finished" };

export interface Found {
  version: string;
  downloadAndInstall: (onEvent?: (ev: DownloadEvent) => void) => Promise<void>;
}
export interface NativeDeps {
  check: () => Promise<Found | null>;
  relaunch: () => Promise<void>;
  isBusy: () => boolean;
  whenIdle: (f: () => void) => void;
  offer: (version: string, install: () => void) => void;
  progress?: (version: string, pct: number) => void;
  installing?: (version: string) => void;
  failed: (version: string, why: string) => void;
  checkFailed?: (why: string) => void;
}
export const NATIVE_CHECK_EVERY = 6 * 3600_000;

export function nativeUpdater(d: NativeDeps) {
  let installing = false, offered: string | null = null;
  async function install(u: Found) {
    if (installing) return;
    installing = true;
    try {
      let total = 0, got = 0, lastPct = -1;
      d.progress?.(u.version, 0);
      await u.downloadAndInstall(ev => {
        if (ev.event === "Started") total = ev.data.contentLength ?? 0;
        else if (ev.event === "Progress") {
          got += ev.data.chunkLength;
          if (total > 0) {
            const pct = Math.min(99, Math.round((got * 100) / total));
            if (pct >= lastPct + 5 || pct === 99) { lastPct = pct; d.progress?.(u.version, pct); }
          }
        } else if (ev.event === "Finished") {
          d.installing?.(u.version);
        }
      });
      d.installing?.(u.version);
      await d.relaunch();
    } catch (e) {
      installing = false;
      d.failed(u.version, (e as Error)?.message ?? String(e));
    }
  }
  // atLaunch: the reader has not touched anything yet, so restarting costs nothing.
  // manual: user explicitly tapped Check for updates in Settings; surface errors and start updating immediately when idle.
  async function run(atLaunch: boolean, manual = false): Promise<boolean> {
    let u: Found | null = null;
    try { u = await d.check(); } catch (e) {
      if (manual) d.checkFailed?.((e as Error)?.message ?? String(e));
      return false;
    }
    if (!u) return false;
    const found = u;
    const go = () => d.whenIdle(() => void install(found));
    if ((atLaunch || manual) && !d.isBusy()) { void install(found); return true; }
    if (manual || offered !== found.version) { offered = found.version; d.offer(found.version, go); }
    return true;
  }
  return { run };
}
