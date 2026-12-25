import { beforeEach, describe, expect, it, vi } from "vitest";
import { change, clampRate, clock, fmtRate, hush, report, shapeOf, silence, skip, SKIP, sound, tick, type Sound } from "../src/core/sound";

const made = (id: string, kind: Sound["kind"] = "podcast", playing = true) => {
  const act = { play: vi.fn(() => change(id, { playing: true })), pause: vi.fn(() => change(id, { playing: false })), stop: vi.fn(), seek: vi.fn(), rate: vi.fn() };
  return { kind, id, to: `/book/${id}`, title: id, author: "", playing, rate: 1, min: 0.5, max: 3, act } satisfies Sound;
};
beforeEach(() => { while (sound.get()) silence(sound.get()!.id); });

describe("one sound at a time", () => {
  it("a new sound pauses the one before and takes its place", () => {
    const a = made("a"), b = made("b", "listen");
    report(a, { at: 40, len: 100 }); report(b, { at: 0, len: 10 });
    expect(a.act.pause).toHaveBeenCalledOnce();
    expect(sound.get()?.id).toBe("b"); expect(clock.get()).toEqual({ at: 0, len: 10 });
    silence("b"); expect(sound.get()).toBeNull(); // a book does not bring the episode back
  });
  it("an episode goes on after an answer that was heard to its end, from where it was", () => {
    const a = made("a"), answer = made("s", "speech");
    report(a, { at: 40, len: 100 }); report(answer, { at: 0, len: 5 }); silence("s", true);
    expect(sound.get()?.id).toBe("a"); expect(clock.get()).toEqual({ at: 40, len: 100 }); expect(a.act.play).toHaveBeenCalledOnce();
  });
  it("an answer stopped by hand leaves the episode paused, still there", () => {
    const a = made("a"); report(a, { at: 40, len: 100 }); report(made("s", "speech")); silence("s");
    expect(sound.get()).toMatchObject({ id: "a", playing: false }); expect(a.act.play).not.toHaveBeenCalled();
  });
  it("two answers in a row still bring back what they interrupted", () => {
    const a = made("a"); report(a); report(made("s1", "speech")); report(made("s2", "speech")); silence("s2", true);
    expect(sound.get()?.id).toBe("a"); expect(a.act.play).toHaveBeenCalledOnce();
  });
  it("an episode that was already paused stays paused after the answer", () => {
    const a = made("a", "podcast", false); report(a); report(made("s", "speech")); silence("s", true);
    expect(sound.get()?.id).toBe("a"); expect(a.act.play).not.toHaveBeenCalled();
  });
  it("a sound that was replaced says nothing", () => {
    report(made("a")); report(made("b")); change("a", { title: "late" }); tick("a", 9, 9);
    expect(sound.get()?.title).toBe("b"); expect(clock.get().at).not.toBe(9);
  });
});

describe("the microphone", () => {
  it("pauses what sounds and lets it go on after", () => {
    const a = made("a"); report(a); const back = hush();
    expect(sound.get()?.playing).toBe(false); back(); expect(sound.get()?.playing).toBe(true);
  });
  it("does not start what was not playing, nor over another sound", () => {
    const a = made("a", "podcast", false); report(a); hush()(); expect(a.act.play).not.toHaveBeenCalled();
    const b = made("b"); report(b); const back = hush(); report(made("c")); back(); expect(b.act.play).not.toHaveBeenCalled();
  });
});

it("back and forward are the same fifteen seconds, never before the start", () => {
  const a = made("a"); report(a, { at: 10, len: 100 });
  skip(a, SKIP); expect(a.act.seek).toHaveBeenLastCalledWith(25);
  skip(a, -SKIP); expect(a.act.seek).toHaveBeenLastCalledWith(0);
});
it("speeds are steps of a twentieth inside what the engine can play", () => {
  expect(clampRate(1.337, 0.5, 3)).toBe(1.35); expect(clampRate(9, 0.25, 2)).toBe(2); expect(clampRate(0, 0.5, 3)).toBe(0.5);
  expect([1, 1.5, 1.35, 0.1 + 0.2].map(fmtRate)).toEqual(["1", "1.5", "1.35", "0.3"]);
});
describe("the line of an item", () => {
  it("is high where much is said and low where little is", () => {
    const parts = Array.from({ length: 100 }, (_, k) => ({ at: k * 10, weight: k < 50 ? 10 : 100 })), h = shapeOf(parts, 1000);
    expect(h).toHaveLength(61); expect(Math.max(...h.slice(0, 28))).toBeLessThan(0.2); expect(Math.min(...h.slice(33))).toBeGreaterThan(0.8);
  });
  it("is left out for an item too short or of unknown length", () => {
    expect(shapeOf([{ at: 0, weight: 1 }], 10)).toEqual([]);
    expect(shapeOf(Array.from({ length: 9 }, (_, k) => ({ at: k, weight: 1 })), 0)).toEqual([]);
  });
  it("is flat, not empty, when everything is said evenly", () => {
    const h = shapeOf(Array.from({ length: 61 }, (_, k) => ({ at: k, weight: 1 })), 61);
    expect(new Set(h.map(x => x.toFixed(3))).size).toBe(1); expect(h[0]).toBe(0.5);
  });
});
