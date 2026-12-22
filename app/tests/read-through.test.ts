import { describe, it, expect } from "vitest";
import { applyReading, parseReading, readThroughPrompt } from "../src/ai/read-through";

const s = (at: number, text: string) => ({ at, text });
const cues = [
  s(0, "I keep thinking about Steve Wagznak and Jensen Wong."),
  s(10, "In 2024 there were six mega breaches."),
  s(20, "That's what Incogni helps with."),
  s(30, "So go to incogni.com slash big deal."),
  s(40, "You have a quote I like about standards."),
  s(50, "It's not about the money."),
];

describe("readThrough", () => {
  it("numbers every sentence and names the episode", () => {
    const p = readThroughPrompt(cues, 0, { title: "Founders", show: "BigDeal" });
    expect(p).toContain('"Founders" (BigDeal)');
    expect(p).toContain("[5] It's not about the money.");
  });
  it("drops the ads it marks and spells the names it is sure of, and nothing else", () => {
    const r = parseReading('Sure: {"ads":[[2,3]],"names":[["Wagznak","Wozniak"],["Jensen Wong","Jensen Huang"]]}', cues, 0);
    const out = applyReading(cues, r);
    expect(out.map(c => c.text)).toEqual(["I keep thinking about Steve Wozniak and Jensen Huang.", "In 2024 there were six mega breaches.", "You have a quote I like about standards.", "It's not about the money."]);
    expect(out[2].para).toBe(true);
  });
  it("refuses answers that would rewrite the talk", () => {
    const r = parseReading(JSON.stringify({
      ads: [[0, 5], [4, 2], [9, 10], ["a", 3]], // everything, backwards, outside, not a number
      names: [["not", "now"], ["money", "fame"], ["Napoleon", "Wozniak"], ["Rockefeller", "Rockefeller"], ["Zuck", "Zuckerberg"]],
    }), cues, 0);
    expect(r).toEqual({ ads: [], names: [] });
    expect(parseReading("I could not find any.", cues, 0)).toEqual({ ads: [], names: [] });
  });
  it("keeps the ads of an answer cut off in its names", () => {
    expect(parseReading('{"ads":[[2,3]],"names":[["Wagznak","Woz', cues, 0)).toEqual({ ads: [[2, 3]], names: [] });
  });
});
