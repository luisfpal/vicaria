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

  it("strips FOLLOWUPS trailers, cleans [Book] citations, and normalizes spoken numbers", () => {
    const md = "In [Meditations], Book IV cost $3.50 in 1984 (about 25%).\n\nFOLLOWUPS: Ask A? | Ask B?";
    const out = proseForSpeech(md, "en");
    expect(out).not.toContain("FOLLOWUPS");
    expect(out).not.toContain("[Meditations]");
    expect(out).toContain("Meditations");
    expect(out).toContain("Book four");
    expect(out).toContain("three dollars and fifty cents");
    expect(out).toContain("nineteen eighty-four");
    expect(out).toContain("twenty-five percent");
  });

  it("strips YouTube timestamp citations so video summaries read as natural prose", () => {
    const md = "He explains compounding early [04:12] and returns to incentives later [1:02:15] through [1:05:00-1:06:30].";
    const out = proseForSpeech(md, "en");
    expect(out).not.toContain("04:12");
    expect(out).not.toContain("1:02:15");
    expect(out).not.toContain("1:05:00");
    expect(out).toContain("He explains compounding early");
    expect(out).toContain("returns to incentives later");
  });

  it("does not split prematurely on abbreviations or decimals, cuts off FOLLOWUPS, and releases long opening clauses early", () => {
    const s = new SentenceStream();
    expect(s.push("Dr. Feynman said e.g. 3.14 works ")).toEqual([]);
    expect(s.push("great. Next thought.\nFOLLOWUPS: Q1? | Q2?")).toEqual([
      "Dr. Feynman said e.g. 3.14 works great.",
      "Next thought.",
    ]);
    expect(s.flush()).toEqual([]);

    const fast = new SentenceStream();
    const first = fast.push("When Marcus Aurelius wakes up each morning to face difficult people, he reminds ");
    expect(first).toEqual(["When Marcus Aurelius wakes up each morning to face difficult people,"]);
    expect(fast.push("himself to stay calm.")).toEqual([]);
    expect(fast.flush()).toEqual(["he reminds himself to stay calm."]);
  });
});
