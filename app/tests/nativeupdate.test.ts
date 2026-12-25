import { describe, it, expect } from "vitest";
import { nativeUpdater, semverGt, checkAndroidRelease, type Found, type NativeDeps, type DownloadEvent } from "../src/ui/nativeupdate";

function rig(over: Partial<NativeDeps> = {}, found: Found | null = null) {
  const log: string[] = [];
  const idle: (() => void)[] = [];
  let busy = false;
  const deps: NativeDeps = {
    check: async () => found,
    relaunch: async () => { log.push("relaunch"); },
    isBusy: () => busy,
    whenIdle: f => { idle.push(f); },
    offer: (v, install) => { log.push(`offer ${v}`); idle.push(install); },
    failed: (v, why) => log.push(`failed ${v}: ${why}`),
    checkFailed: why => log.push(`checkFailed: ${why}`),
    ...over,
  };
  return { log, idle, deps, setBusy: (b: boolean) => { busy = b; } };
}
const upd = (log: string[], fail?: string): Found => ({
  version: "0.9.2",
  downloadAndInstall: async (onEvent?: (ev: DownloadEvent) => void) => {
    onEvent?.({ event: "Started", data: { contentLength: 100 } });
    onEvent?.({ event: "Progress", data: { chunkLength: 50 } });
    if (fail) throw new Error(fail);
    onEvent?.({ event: "Finished" });
    log.push("install");
  },
});

describe("desktop updates", () => {
  it("installs at once at launch when nothing is busy, then restarts", async () => {
    const r = rig(); const u = upd(r.log); r.deps.check = async () => u;
    await nativeUpdater(r.deps).run(true); await Promise.resolve(); await new Promise(x => setTimeout(x));
    expect(r.log).toEqual(["install", "relaunch"]);
  });
  it("offers instead when the reader has been working, and installs only when idle", async () => {
    const r = rig(); const u = upd(r.log); r.deps.check = async () => u;
    const n = nativeUpdater(r.deps);
    await n.run(false); await n.run(false);
    expect(r.log).toEqual(["offer 0.9.2"]); // background poll offers the same version once
    r.idle[0](); r.idle[1]?.(); await new Promise(x => setTimeout(x));
    expect(r.log).toEqual(["offer 0.9.2", "install", "relaunch"]);
  });
  it("manual Check for updates installs immediately when idle and reports progress", async () => {
    const pcts: number[] = [];
    const r = rig({ progress: (_v, p) => pcts.push(p), installing: v => r.log.push(`installing ${v}`) });
    const u = upd(r.log); r.deps.check = async () => u;
    const n = nativeUpdater(r.deps);
    await n.run(false); // background offer first
    expect(r.log).toEqual(["offer 0.9.2"]);
    await n.run(false, true); // explicit manual check in Settings installs immediately
    await Promise.resolve(); await new Promise(x => setTimeout(x));
    expect(pcts).toEqual([0, 50]);
    expect(r.log).toEqual(["offer 0.9.2", "installing 0.9.2", "install", "installing 0.9.2", "relaunch"]);
  });
  it("manual Check for updates surfaces network or signature errors instead of saying up to date", async () => {
    const r = rig({ check: async () => { throw new Error("network down"); } });
    const found = await nativeUpdater(r.deps).run(false, true);
    expect(found).toBe(false);
    expect(r.log).toEqual(["checkFailed: network down"]);
  });
  it("at launch with open work it offers, and never restarts over that work", async () => {
    const r = rig(); const u = upd(r.log); r.deps.check = async () => u; r.setBusy(true);
    await nativeUpdater(r.deps).run(true);
    expect(r.log).toEqual(["offer 0.9.2"]);
  });
  it("asks first where the system will ask for a password (a Linux package)", async () => {
    const r = rig({ asksPassword: true }); const u = upd(r.log); r.deps.check = async () => u;
    const n = nativeUpdater(r.deps); await n.run(true);
    expect(r.log).toEqual(["offer 0.9.2"]);
    r.idle[0]?.(); await n.run(false, true); await new Promise(x => setTimeout(x));
    expect(r.log).toContain("install");
  });
  it("says so when installing fails and does not restart", async () => {
    const r = rig(); const u = upd(r.log, "signature refused"); r.deps.check = async () => u;
    await nativeUpdater(r.deps).run(true); await new Promise(x => setTimeout(x));
    expect(r.log).toEqual(["failed 0.9.2: signature refused"]);
  });
  it("does nothing silently on background check with no update or no connection", async () => {
    const r = rig(); await nativeUpdater(r.deps).run(true);
    const r2 = rig({ check: async () => { throw new Error("offline"); } }); await nativeUpdater(r2.deps).run(true);
    expect(r.log).toEqual([]); expect(r2.log).toEqual([]);
  });
});

describe("Android APK release check", () => {
  it("compares semantic versions accurately", () => {
    expect(semverGt("1.2.0", "1.0.1")).toBe(true);
    expect(semverGt("v1.2.0", "1.0.1")).toBe(true);
    expect(semverGt("1.0.1", "1.0.1")).toBe(false);
    expect(semverGt("1.0.0", "1.0.1")).toBe(false);
    expect(semverGt("2.0.0", "1.9.9")).toBe(true);
  });

  it("finds the signed Android APK asset (versioned or stable name) when a newer release is published", async () => {
    const fakeFetch = (async () => ({
      ok: true,
      json: async () => ({
        tag_name: "v1.2.0",
        draft: false,
        prerelease: false,
        assets: [
          { name: "Vicaria_1.2.0_aarch64.dmg", browser_download_url: "https://dl.test/mac.dmg" },
          { name: "Vicaria-Android.apk", browser_download_url: "https://dl.test/Vicaria-Android.apk" },
        ],
      }),
    })) as unknown as typeof fetch;

    const found = await checkAndroidRelease("1.0.1", fakeFetch);
    expect(found).toEqual({ version: "1.2.0", url: "https://dl.test/Vicaria-Android.apk" });
    expect(await checkAndroidRelease("1.2.0", fakeFetch)).toBeNull();
  });

  it("throws on HTTP failure so manual checks surface the error", async () => {
    const badFetch = (async () => ({ ok: false, status: 503 })) as unknown as typeof fetch;
    await expect(checkAndroidRelease("1.0.1", badFetch)).rejects.toThrow("HTTP 503");
  });
});
