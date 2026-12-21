import { describe, expect, it } from "vitest";
import { inkIsLight, joinAcrossSlides, otsu, slideText } from "../src/core/ocr-text";

describe("reading text out of pictures", () => {
  it("cuts between dark letters and a light page, and sees light letters on a dark slide", () => {
    const page = new Array(256).fill(0); page[20] = 100; page[215] = 400; page[245] = 900; // ink, yellow box, white
    const cut = otsu(page);
    expect(cut).toBeGreaterThanOrEqual(20); expect(cut).toBeLessThan(215); // the yellow box falls on the page side
    expect(inkIsLight(page, cut)).toBe(false);
    const dark = new Array(256).fill(0); dark[15] = 1200; dark[235] = 150;
    expect(inkIsLight(dark, otsu(dark))).toBe(true);
  });

  it("mends words split at a line end, joins lines, and drops page numbers and stray marks", () => {
    const text = slideText([
      { text: "PAGE 2 / 6\n", confidence: 90 },
      { text: "People have to agree to fol-\nlow you, managing them takes\ntime and skill.\n", confidence: 95 },
      { text: "| Widen a highway and new drivers fill it. |\n", confidence: 80 },
      { text: "A ee ee Eee en a en en Re\n", confidence: 15 },
      { text: "– 2 –\n", confidence: 90 },
      { text: "=\n", confidence: 84 },
    ]);
    expect(text).toBe("People have to agree to follow you, managing them takes time and skill.\n\nWiden a highway and new drivers fill it.");
  });

  it("joins a sentence that runs on into the next column or the next picture, and drops a glyph read as 13°", () => {
    expect(slideText([
      { text: "13° Look at how you earn money.\n", confidence: 90 },
      { text: "She keeps the team small, because every\n", confidence: 95 },
      { text: "extra person adds more managing.\n", confidence: 95 },
    ])).toBe("Look at how you earn money.\n\nShe keeps the team small, because every extra person adds more managing.");
    expect(joinAcrossSlides(["Intro.\n\nAfter three", "years she owns five.\n\nNext idea."])).toEqual(["Intro.\n\nAfter three years she owns five.", "Next idea."]);
  });

  it("says a header every slide repeats once, and drops border marks and page markers", () => {
    const slides = ["GENIUS THINKING\n\nOne.", "GENIUS THINKING\n\nTwo.", "Genius Thinking\n\nThree."];
    expect(joinAcrossSlides(slides)).toEqual(["GENIUS THINKING\n\nOne.", "Two.", "Three."]);
    expect(slideText([{ text: "H | to a late software project makes it ; later. H\n", confidence: 90 }, { text: "Pace 2/6 PARADOX 03\n", confidence: 90 }]))
      .toBe("to a late software project makes it later.\n\nPARADOX 03");
  });
});
