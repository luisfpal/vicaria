import { describe, it, expect } from "vitest";
import { chapterSample, recallMessages } from "../src/ai/recall";
import type { Passage } from "../src/core/types";

const P = (section: number, b0: number, text: string): Passage => ({ id: `${section}:${b0}`, section, b0, b1: b0 + 1, chapter: `Ch ${section}`, text, notes: [] } as unknown as Passage);

describe("the chapter close", () => {
  it("sends the whole of a short chapter and an even sample of a long one, never another chapter", () => {
    const short = [P(1, 0, "a".repeat(500)), P(2, 0, "Anger is a weakness."), P(2, 1, "The river flows."), P(3, 0, "Later.")];
    expect(chapterSample(short, 2).map(p => p.id)).toEqual(["2:0", "2:1"]);
    const long = Array.from({ length: 100 }, (_, i) => P(4, i, "x".repeat(500)));
    const got = chapterSample(long, 4);
    expect(got.reduce((n, p) => n + p.text.length, 0)).toBeLessThanOrEqual(18000);
    expect(got[0].b0).toBe(0); expect(got[got.length - 1].b0).toBeGreaterThan(80); // the end of the chapter is in it
  });
  it("asks for what was right, the one thing missed with its passage, and a question for the next chapter", () => {
    const m = recallMessages({ id: "b", title: "Meditations", author: "Marcus Aurelius" }, "Book II", [P(2, 0, "Anger is a weakness.")], "  Don't get angry at people.  ");
    const sys = m[0].content as string, user = m[1].content as string;
    expect(sys).toContain('chapter "Book II" of "Meditations" by Marcus Aurelius');
    expect(sys).toContain("without looking back"); expect(sys).toContain("under 110 words"); expect(sys).toContain("[3.4]");
    expect(sys).not.toContain("\u2014");
    expect(user).toContain("[2.0] (Ch 2)\nAnger is a weakness.");
    expect(user.endsWith("The reader's sentence: Don't get angry at people.")).toBe(true);
  });
});
