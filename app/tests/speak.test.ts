import { describe, it, expect } from "vitest";
import { proseForSpeech, SentenceStream, VadDetector } from "../src/ai/speak";

describe("spoken AI utilities", () => {
  it("strips diagrams, code fences, citations, and markdown into natural prose", () => {
    const md = [
      "## Main idea",
      "",
      "**Anger** weakens judgment [2.4]. See $E = mc^2$ and [note](https://example.com).",
      "",
      "```diagram",
      '{"type":"cause","title":"x","nodes":[]}',
      "```",
      "",
      "Stay calm.",
    ].join("\n");
    const out = proseForSpeech(md);
    expect(out).toBe("Main idea Anger weakens judgment . See E = mc^2 and note. Stay calm.");
    expect(out).not.toContain("diagram");
    expect(out).not.toContain("[2.4]");
  });

  it("streams completed sentences incrementally and skips fenced blocks", () => {
    const s = new SentenceStream();
    expect(s.push("First thought ")).toEqual([]);
    expect(s.push("ends here. Second ")).toEqual(["First thought ends here."]);
    expect(s.push("sentence! ```diagram\n{\"a\":1}\n``` Third")).toEqual(["Second sentence!"]);
    expect(s.flush()).toEqual(["Third"]);
  });

  it("detects speech start and ends after silence hang", () => {
    const vad = new VadDetector({ frameMs: 100, minSpeechMs: 200, silenceHangMs: 500 });
    // Ambient noise
    for (let k = 0; k < 5; k++) expect(vad.step(0.004)).toBe("continue");
    expect(vad.spoke).toBe(false);
    // Speech burst (400 ms)
    for (let k = 0; k < 4; k++) expect(vad.step(0.08)).toBe("continue");
    expect(vad.spoke).toBe(true);
    // Trailing silence (500 ms -> done on 5th frame)
    for (let k = 0; k < 4; k++) expect(vad.step(0.003)).toBe("continue");
    expect(vad.step(0.003)).toBe("done");
  });
});
