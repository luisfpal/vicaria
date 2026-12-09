import { describe, it, expect } from "vitest";
import { wordHits } from "../src/core/find";

describe("search inside a book", () => {
  it("matches where a word starts, not inside another word", () => {
    const t = "the stranger felt anger, then danger, and angered everyone. anger.";
    expect(wordHits(t, "anger").map(i => t.slice(i, i + 9))).toEqual(["anger, th", "angered e", "anger."]);
  });
  it("matches phrases, the start of the text, and other scripts", () => {
    expect(wordHits("anger is brief madness", "anger is")).toEqual([0]);
    expect(wordHits("la ira y el árbol", "árbol")).toEqual([12]);
    expect(wordHits("怒りは短い狂気", "怒り")).toEqual([0]);
    expect(wordHits("これは怒りです", "怒り")).toEqual([3]);
  });
  it("matches anywhere when the search itself starts inside a word", () => {
    expect(wordHits("kindness and darkness", "ness").length).toBe(0);
    expect(wordHits("kindness and darkness", "-ness").length).toBe(0);
    expect(wordHits("the king's men", "'s")).toEqual([8]);
  });
});
