import { describe, expect, it } from "vitest";
import { quickStart } from "../src/core/speech";
import { segmentsForSpeech } from "../src/ai/speak";

describe("the voice starts after a few words, not after the whole first sentence", () => {
  const answer = "The central idea: leverage is anything that lets the result of your work grow without your effort growing with it, which is how income escapes the ceiling set by your hours.";
  it("cuts a long opening at its first natural pause, and the rest once more", () => {
    const p = quickStart(answer);
    expect(p[0]).toBe("The central idea:");
    expect(p.length).toBe(3);
    expect(p.join(" ").replace(/\s+/g, " ")).toBe(answer);
    for (const x of p) expect(x.length).toBeLessThanOrEqual(120);
  });
  it("leaves short sentences and sentences with no pause whole", () => {
    expect(quickStart("Leverage multiplies effort.")).toEqual(["Leverage multiplies effort."]);
    const noPause = "Leverage multiplies effort without adding hours to anyone's working day in the slightest bit really";
    expect(quickStart(noPause)).toEqual([noPause]);
  });
  it("never cuts after a word or two", () => {
    const p = quickStart("So, the deal is that every copy after the first costs her nothing and sells while she sleeps or holidays.");
    expect(p[0].length).toBeGreaterThanOrEqual(24);
  });
  it("an answer's first spoken segment is short, every word still said once", () => {
    const segs = segmentsForSpeech(answer + "\n\nSecond paragraph here.");
    expect(segs[0].text.length).toBeLessThan(40);
    expect(segs.map(s => s.text).join(" ").replace(/\s+/g, " ")).toContain("ceiling set by your hours.");
    expect(segs.at(-1)!.text).toBe("Second paragraph here.");
  });
});
