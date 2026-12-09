import { describe, it, expect } from "vitest";
import { formatShareText, formatAttribution, shareUrls, wrapCardLines } from "../src/core/share-card";

describe("1-tap share card formatting and wrapping", () => {
  it("formats clean quotes without em dashes and builds safe social URLs", () => {
    const payload = {
      text: "The impediment to action advances action. What stands in the way becomes the way.",
      note: "Apply inversion to every setback.",
      author: "Marcus Aurelius",
      source: "Meditations",
    };
    const formatted = formatShareText(payload);
    expect(formatted).toContain("The impediment to action");
    expect(formatted).toContain("Marcus Aurelius, Meditations");
    expect(formatted).not.toMatch(/[\u2014\u2013]/);

    expect(formatAttribution(payload)).toBe("Marcus Aurelius, Meditations");

    const urls = shareUrls(payload);
    expect(urls.x).toMatch(/^https:\/\/x\.com\/intent\/tweet\?text=/);
    expect(urls.whatsapp).toMatch(/^https:\/\/wa\.me\/\?text=/);
    expect(urls.telegram).toMatch(/^https:\/\/t\.me\/share\/url\?/);
  });

  it("wraps long quotes cleanly within line and character bounds", () => {
    const longText = "When you want to hurry something, that means you no longer care about it and want to get on to other things. ".repeat(6);
    const lines = wrapCardLines(longText, 36, 4);
    expect(lines.length).toBe(4);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(36);
    expect(lines[3].endsWith("…")).toBe(true);
  });
});
