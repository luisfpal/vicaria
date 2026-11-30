// Updates inside the desktop shell (Tauri). There is no service worker there: the shell's own updater reads
// latest.json from GitHub Releases, checks its signature, installs and restarts. The same rules as the web app
// (src/ui/updates.ts): at launch, before the reader has touched anything, an update installs at once; later it is
// offered, and installs when nothing is busy. If installing fails (an unsigned Mac build can be refused) the reader
// gets a link to download the new version by hand instead of a silent failure.
export const isNative = (): boolean => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export const isAndroidNative = (): boolean => isNative() && typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);

// Compare dotted numeric semver tags (e.g. "v1.1.0" > "1.0.1"); ignores pre-release builds when checking stable.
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
const REL_FALLBACK = "https://github.com/luisfpal/vicaria/releases/latest";

export async function checkAndroidRelease(currentVersion: string, fetcher: typeof fetch = fetch): Promise<AndroidRelease | null> {
  try {
    const r = await fetcher(REL_API, { headers: { accept: "application/vnd.github+json" } });
    if (!r.ok) return null;
    const j = await r.json() as { tag_name?: string; draft?: boolean; prerelease?: boolean; assets?: { name?: string; browser_download_url?: string }[] };
    if (j.draft || j.prerelease || !j.tag_name) return null;
    const ver = j.tag_name.replace(/^v/i, "");
    if (!semverGt(ver, currentVersion)) return null;
    const apk = (j.assets || []).find(a => a.name && /_android\.apk$/i.test(a.name) && a.browser_download_url)?.browser_download_url;
    return { version: ver, url: apk || REL_FALLBACK };
  } catch { return null; }
}

export interface Found { version: string; downloadAndInstall: () => Promise<void> }
export interface NativeDeps {
  check: () => Promise<Found | null>;
  relaunch: () => Promise<void>;
  isBusy: () => boolean;
  whenIdle: (f: () => void) => void;
  offer: (version: string, install: () => void) => void;
  failed: (version: string, why: string) => void;
}
export const NATIVE_CHECK_EVERY = 6 * 3600_000;

export function nativeUpdater(d: NativeDeps) {
  let installing = false, offered: string | null = null;
  async function install(u: Found) {
    if (installing) return;
    installing = true;
    try { await u.downloadAndInstall(); await d.relaunch(); }
    catch (e) { installing = false; d.failed(u.version, (e as Error)?.message ?? String(e)); }
  }
  // atLaunch: the reader has not touched anything yet, so restarting costs nothing
  async function run(atLaunch: boolean): Promise<boolean> {
    let u: Found | null = null;
    try { u = await d.check(); } catch { return false; } // offline, or no release yet
    if (!u) return false;
    const found = u;
    const go = () => d.whenIdle(() => void install(found));
    if (atLaunch && !d.isBusy()) { void install(found); return true; }
    if (offered !== found.version) { offered = found.version; d.offer(found.version, go); }
    return true;
  }
  return { run };
}
