import { describe, it, expect } from "vitest";
import { sampleBookText } from "../src/ai/podcast";

const book = (chapters: number, parasPer: number, len: number) =>
  Array.from({ length: chapters }, (_, c) => Array.from({ length: parasPer }, (_, i) => ({ chapter: `Chapter ${c + 1}`, text: `C${c + 1}P${i + 1}. ` + "Words go here and say things. ".repeat(Math.ceil(len / 30)) })).flat()).flat();

describe("whole-book podcast excerpts", () => {
  it("a short book goes in whole", () => {
    const b = book(3, 2, 300);
    expect(sampleBookText(b)).toContain("C3P2.");
  });
  it("a long book: every chapter is represented by its opening, within the budget", () => {
    const b = book(30, 12, 1200); // about 430,000 characters
    const s = sampleBookText(b, 42_000);
    expect(s.length).toBeLessThanOrEqual(42_000);
    for (let c = 1; c <= 30; c++) expect(s).toContain(`C${c}P1.`);
  });
  it("one huge opening paragraph does not stop the rest of the book from being read", () => {
    const b = [{ chapter: "Intro", text: "X".repeat(100_000) }, ...book(10, 3, 2000)];
    const s = sampleBookText(b, 42_000);
    expect(s).toContain("C10P1.");
    expect(s.length).toBeLessThanOrEqual(42_000);
  });
  it("more chapters than the budget holds: picked evenly from first to last", () => {
    const b = book(200, 2, 1500);
    const s = sampleBookText(b, 42_000);
    expect(s).toContain("C1P1."); expect(s.length).toBeLessThanOrEqual(42_000);
    expect(new Set([...s.matchAll(/C(\d+)P1\./g)].map(m => m[1])).size).toBeGreaterThanOrEqual(50);
    const last = Math.max(...[...s.matchAll(/C(\d+)P1\./g)].map(m => +m[1]));
    expect(last).toBeGreaterThan(190);
  });
});
