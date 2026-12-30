import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// an <audio> element as far as the speaker uses it: pause() tells after the fact, as a browser does
class FakeAudio {
  static last: FakeAudio;
  src = ""; paused = true; ended = false; duration = NaN; currentTime = 0; playbackRate = 1; defaultPlaybackRate = 1; preload = ""; refuse = false;
  onended: (() => void) | null = null; onerror = null; onloadedmetadata: (() => void) | null = null; onpause: (() => void) | null = null; onplay: (() => void) | null = null;
  constructor() { FakeAudio.last = this; }
  setAttribute() {}
  play() { if (this.refuse) return Promise.reject(new Error("NotAllowedError")); this.paused = false; this.ended = false; return Promise.resolve(); }
  pause() { if (this.paused) return; this.paused = true; const f = this.onpause; f?.(); }
  system(playing: boolean) { this.paused = !playing; (playing ? this.onplay : this.onpause)?.(); }
  finish() { this.paused = true; this.ended = true; this.onpause?.(); this.onended?.(); }
}
const load = async () => { vi.resetModules(); return import("../src/core/speaker"); };
const clip = (sec = 2, spoken = 1) => ({ blob: new Blob(["x"]), sec, spoken });
beforeEach(() => { vi.stubGlobal("Audio", FakeAudio); vi.stubGlobal("window", globalThis); vi.stubGlobal("AudioContext", undefined); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("the speaker", () => {
  it("says a clip once and tells when it is over", async () => {
    const { mouth } = await load(), m = mouth(), done = vi.fn(), heard = vi.fn();
    await m.play(clip(), 1, done, heard); expect(heard).toHaveBeenCalledOnce();
    FakeAudio.last.finish(); expect(done).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(60_000); expect(done).toHaveBeenCalledOnce();
  });
  it("ends a clip whose end never comes (Android drops the event on a screen lock)", async () => {
    const { mouth } = await load(), m = mouth(), done = vi.fn();
    await m.play(clip(3), 1, done); vi.advanceTimersByTime(6_900); expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200); expect(done).toHaveBeenCalledOnce();
  });
  it("one voice stops another, and the one stopped cannot stop the new one", async () => {
    const { mouth } = await load(), a = mouth(), b = mouth(), done = vi.fn();
    await a.play(clip(), 1, done); await b.play(clip(), 1, vi.fn());
    a.stop(); expect(FakeAudio.last.paused).toBe(false);
    vi.advanceTimersByTime(60_000); expect(done).not.toHaveBeenCalled();
  });
  it("a new speed is heard at once, by how the clip was spoken", async () => {
    const { mouth } = await load(), m = mouth(); await m.play(clip(4, 1.25), 1.25, vi.fn());
    expect(FakeAudio.last.playbackRate).toBe(1); expect(m.pace(2.5)).toBe(true); expect(FakeAudio.last.playbackRate).toBe(2);
    m.stop(); expect(m.pace(1)).toBe(false);
  });
  it("goes on in the middle of a clip, as a paused sentence does", async () => {
    const { mouth } = await load(), m = mouth(); await m.play(clip(8, 1.25), 1.25, vi.fn()); FakeAudio.last.currentTime = 3; const at = m.at(); m.stop();
    FakeAudio.last.currentTime = 0; await m.play(clip(8, 1.25), 1.25, vi.fn(), undefined, at); expect(FakeAudio.last.currentTime).toBeCloseTo(3); expect(m.at()).toBeCloseTo(at);
    // spoken again at another speed, the same words are at another second of the file
    m.stop(); await m.play(clip(10, 1), 1, vi.fn(), undefined, at); expect(FakeAudio.last.currentTime).toBeCloseTo(3.75);
  });
  it("a clip nothing here can play ends instead of hanging", async () => {
    const { mouth } = await load(), m = mouth(), done = vi.fn(); m.prime(); FakeAudio.last.refuse = true;
    await m.play(clip(), 1, done); expect(done).toHaveBeenCalledOnce();
  });
});

describe("a call, or another app that takes the sound", () => {
  it("pauses the voice, and it goes on when the system gives the sound back", async () => {
    const { mouth } = await load(), on = vi.fn(), held = vi.fn(() => { m.stop(); return on; }), m = mouth(held), done = vi.fn();
    await m.play(clip(3), 1, done); FakeAudio.last.system(false);
    expect(held).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(600_000); expect(done).not.toHaveBeenCalled(); // no sentence runs on during the call
    FakeAudio.last.system(true); expect(on).toHaveBeenCalledOnce(); expect(FakeAudio.last.paused).toBe(true);
  });
  it("is not mistaken for the reader's own pause or for the end of a sentence", async () => {
    const { mouth } = await load(), held = vi.fn(() => vi.fn()), m = mouth(held);
    await m.play(clip(), 1, vi.fn()); FakeAudio.last.finish(); expect(held).not.toHaveBeenCalled();
    await m.play(clip(), 1, vi.fn()); m.stop(); expect(held).not.toHaveBeenCalled();
  });
  it("a sentence asked for during the call replaces the one that waited", async () => {
    const { mouth } = await load(), on = vi.fn(), m = mouth(() => { m.stop(); return on; });
    await m.play(clip(), 1, vi.fn()); FakeAudio.last.system(false);
    await m.play(clip(), 1, vi.fn()); FakeAudio.last.onplay?.(); expect(on).not.toHaveBeenCalled();
  });
});
