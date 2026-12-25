import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clock, report, silence, sound, type Sound } from "../src/core/sound";
import { command, setArt, startCard, tell } from "../src/core/media-card";

const KT = new URL("../src-tauri/gen/android/app/src/main/java/io/github/luisfpal/vicaria/", import.meta.url);
const kotlin = (f: string) => readFileSync(new URL(f, KT), "utf8");
const allowed = (name: string) => new RegExp(`^(?:${kotlin("MainActivity.kt").match(new RegExp(`${name} = Regex\\("(.+)"\\)`))![1].replaceAll("\\\\", "\\")})$`);

const bridge = { show: vi.fn(), art: vi.fn(), stop: vi.fn() };
vi.stubGlobal("window", Object.assign(globalThis, { VicariaMedia: bridge }));
const act = { play: vi.fn(), pause: vi.fn(), stop: vi.fn(), seek: vi.fn(), rate: vi.fn() };
const ep = (o: Partial<Sound> = {}): Sound => ({ kind: "podcast", id: "ep", to: "/book/1", title: "Episode", author: "Show", playing: true, rate: 1.5, min: 0.5, max: 3, act, ...o });
const opened = vi.fn();
startCard(opened);
let t = 1_000_000;
beforeEach(() => { while (sound.get()) silence(sound.get()!.id); vi.clearAllMocks(); t += 10_000_000; vi.useFakeTimers({ now: t }); });

describe("what the lock screen is told", () => {
  it("everything once, and then nothing while time passes as it should", () => {
    report(ep(), { at: 60, len: 600 });
    expect(bridge.show).toHaveBeenLastCalledWith("Episode", "Show", true, false, 60_000, 600_000, 1.5);
    const n = bridge.show.mock.calls.length;
    for (let s = 1; s <= 120; s++) { vi.setSystemTime(t + s * 1000); clock.set({ at: 60 + s * 1.5, len: 600 }); }
    expect(bridge.show).toHaveBeenCalledTimes(n);
  });
  it("a jump, a pause and a new speed at once", () => {
    report(ep(), { at: 60, len: 600 }); const n = bridge.show.mock.calls.length;
    clock.set({ at: 300, len: 600 }); expect(bridge.show).toHaveBeenCalledTimes(n + 1);
    sound.set(ep({ playing: false })); expect(bridge.show.mock.lastCall![2]).toBe(false);
    sound.set(ep({ rate: 2 })); expect(bridge.show.mock.lastCall![6]).toBe(2);
  });
  it("that it waits for the network, with the time standing still", () => {
    report(ep({ busy: true }), { at: 60, len: 600 }); expect(bridge.show.mock.lastCall![3]).toBe(true);
    const n = bridge.show.mock.calls.length; vi.setSystemTime(t + 60_000); tell(); expect(bridge.show).toHaveBeenCalledTimes(n);
  });
  it("that the page is alive, every ten minutes, or Android lets the phone sleep", () => {
    report(ep(), { at: 0, len: 9000 }); const n = bridge.show.mock.calls.length;
    for (let s = 1; s <= 1500; s++) { vi.setSystemTime(t + s * 1000); clock.set({ at: s * 1.5, len: 9000 }); }
    expect(bridge.show).toHaveBeenCalledTimes(n + 2);
    expect(Number(kotlin("MediaPlaybackService.kt").match(/AWAKE_MS = (\d+) \* 60_000L/)![1])).toBeGreaterThanOrEqual(25);
  });
  it("no second line when it would repeat the title", () => { report(ep({ author: " Episode " })); expect(bridge.show.mock.lastCall![1]).toBe(""); });
  it("never the cover of the sound before", () => {
    report(ep()); setArt("ep", "data:image/jpeg;base64,AAAA"); expect(bridge.art).toHaveBeenLastCalledWith("data:image/jpeg;base64,AAAA");
    report(ep({ id: "other" })); expect(bridge.art).toHaveBeenLastCalledWith("");
  });
  it("that it is over", () => { report(ep()); silence("ep"); expect(bridge.stop).toHaveBeenCalledOnce(); });
});

describe("its buttons", () => {
  it("each does its work", () => {
    report(ep(), { at: 100, len: 600 });
    command("back"); expect(act.seek).toHaveBeenLastCalledWith(85); command("fwd"); expect(act.seek).toHaveBeenLastCalledWith(115);
    command("seek:42500"); expect(act.seek).toHaveBeenLastCalledWith(42.5);
    command("toggle"); expect(act.pause).toHaveBeenCalledOnce(); command("play"); expect(act.play).toHaveBeenCalledOnce(); command("stop"); expect(act.stop).toHaveBeenCalledOnce();
    command("open"); expect(opened).toHaveBeenCalledWith(expect.objectContaining({ to: "/book/1" }));
  });
  // 1.3.1's next build dropped every "seek:" between Android and the page, so the lock screen's line did nothing
  it("all pass the gate between Android and the page", () => {
    const gate = allowed("MEDIA_COMMAND"), sent = [...kotlin("MediaPlaybackService.kt").matchAll(/send\("([^"]+)"\)/g)].map(m => m[1].replace(/\$\{.+\}/, "42500"));
    expect(sent.length).toBeGreaterThan(6);
    for (const c of [...sent, "back", "fwd", "stop", "open"]) expect(c, `"${c}" is refused by MainActivity`).toMatch(gate);
    for (const c of ["seek:-1", "seek:1);alert(1", "eval", "play "]) expect(c).not.toMatch(gate);
  });
  it("the bridge takes what the page gives", () => {
    const args = kotlin("MainActivity.kt").match(/fun show\(([^)]*)\)/)![1].split(",").map(a => a.trim());
    expect(args).toEqual(["title: String", "author: String", "playing: Boolean", "busy: Boolean", "atMs: Double", "lenMs: Double", "rate: Double"]);
  });
});

it("Back in the library sends the app away instead of ending it, asked after Tauri's own callbacks (first added, last asked)", () => {
  const kt = kotlin("MainActivity.kt"), ours = kt.indexOf("onBackPressedDispatcher.addCallback(this) { moveTaskToBack(true) }");
  expect(ours).toBeGreaterThan(0);
  expect(ours).toBeLessThan(kt.indexOf("super.onCreate(savedInstanceState)"));
});
