import { describe, it, expect } from "vitest";
import { alignReading, wordsOf } from "../src/core/read-along";

const states = (s: string, h: string) => alignReading(s, h).words.map(w => `${w.word}:${w.state === "read" ? "+" : "-"}`).join(" ");

describe("read along", () => {
  it("marks every word read when the reader reads the sentence, whatever the recognizer's punctuation and case", () => {
    const r = alignReading("One dollar and eighty-seven cents. That was all.", "one dollar and eighty seven cents that was all");
    expect(r.accuracy).toBe(1); expect(r.firstMissed).toBe(-1);
  });
  it("finds the word the reader stumbled on, and the words skipped", () => {
    expect(states("Pennies saved one and two at a time by bulldozing the grocer.", "pennies saved one and two at a time by bull the grocer"))
      .toBe("Pennies:+ saved:+ one:+ and:+ two:+ at:+ a:+ time:+ by:+ bulldozing:- the:+ grocer:+");
    const skipped = alignReading("The disease had sharpened my senses, not destroyed them.", "the disease had my senses not them");
    expect(skipped.words.filter(w => w.state === "missed").map(w => w.word)).toEqual(["sharpened", "destroyed"]);
    expect(skipped.firstMissed).toBe(3);
  });
  it("forgives accents, numbers written either way, and one letter off in a long word", () => {
    expect(alignReading("Su luna de miel fué un largo escalofrío.", "su luna de miel fue un largo escalofrio").accuracy).toBe(1);
    expect(alignReading("He was born in 1862.", "he was born in eighteen sixty two").words.find(w => w.word === "1862")!.state).toBe("read");
    expect(alignReading("The pennies were counted.", "the penny were counted").words[1].state).toBe("missed"); // short words are strict
    expect(alignReading("Christmas presents everywhere.", "christmas present everywhere").accuracy).toBe(1);
  });
  it("meets a recognizer that writes numbers and money as figures", () => {
    expect(alignReading("One dollar and eighty-seven cents.", "$1.87.").accuracy).toBe(1);
    expect(alignReading("Tenía tres libros.", "Tenía 3 libros.", "es").accuracy).toBe(1);
  });
  it("gives each word its place in the sentence, for marking it on screen", () => {
    expect(wordsOf("Don't stop, Della.")).toEqual([{ word: "Don't", start: 0, end: 5 }, { word: "stop", start: 6, end: 10 }, { word: "Della", start: 12, end: 17 }]);
    expect(alignReading("", "anything").accuracy).toBe(1);
  });
});
