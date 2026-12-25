import { describe, it, expect } from "vitest";
import { placesOf, wordHits } from "../src/core/find";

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

// The hit is cut out of the text by its place: in Japanese and Korean it began too far on, and the marked words were others
describe("the place of a hit in the text as it is written", () => {
  const cut = (text: string, needle: string) => placesOf(text, needle).map(p => text.slice(p.at, p.end));
  it("is the same letters in every script, and with accents written as signs of their own", () => {
    expect(cut("\u3067\u3057\u305f\u3002\u304c\u304e\u3050 Lighthouse", "lighthouse")).toEqual(["Lighthouse"]);
    expect(cut("\ud55c\uad6d\uc5b4 \ucc45\uc744 \uc77d\ub2e4", "\ucc45")).toEqual(["\ucc45"]);
    expect(cut("Un cafe\u0301 y otro cafe\u0301 solo", "caf\u00e9")).toEqual(["cafe\u0301", "cafe\u0301"]);
    expect(cut("El caf\u00e9 y la raz\u00f3n", "razon")).toEqual(["raz\u00f3n"]);
  });
});
