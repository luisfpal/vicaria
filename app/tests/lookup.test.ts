import { describe, expect, it } from "vitest";
import { around } from "../src/ui/lookup";

describe("what the AI reads when a word is looked up", () => {
  const paragraph = "Filler words before it. ".repeat(60) + "The returns for performance are superlinear. " + "And words after. ".repeat(60);
  it("holds the word's own sentence, however late it comes in a long paragraph", () => {
    const at = paragraph.indexOf("performance"), near = around(paragraph, at, "performance".length);
    expect(near).toContain("The returns for performance are superlinear.");
    expect(near.length).toBeLessThanOrEqual(611);
  });
  it("is the whole of a short one", () => expect(around("One word.", 4, 4)).toBe("One word."));
});
