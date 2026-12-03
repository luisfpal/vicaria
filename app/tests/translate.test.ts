import { describe, it, expect, vi, beforeEach } from "vitest";

const store = new Map<string, unknown>();
vi.mock("../src/core/idb", () => ({
  get: async (_s: string, k: string) => store.get(k),
  put: async (_s: string, v: unknown, k: string) => { store.set(k, v); },
}));
const calls: string[] = [];
let reply: (prompt: string, n: number) => string | Error = () => "";
vi.mock("../src/ai/providers", async () => {
  class AiError extends Error { constructor(m: string, public kind: string) { super(m); } }
  return {
    AiError,
    activeRoute: () => ({ route: {}, key: "k" }),
    stream: async (_r: unknown, _k: string, msgs: { content: string }[], o: { onText?: (d: string) => void }) => {
      const prompt = msgs[msgs.length - 1].content; calls.push(prompt); if (!msgs[0].content.includes("Output contract")) throw new Error("no translation rules");
      const r = reply(prompt, calls.length);
      if (r instanceof Error) throw r;
      o.onText?.(r);
      return { text: r, ms: 1 };
    },
  };
});
import { planBatches, parseNumbered, translateSection } from "../src/ai/translate";

// answers a prompt by upper-casing each numbered paragraph, like a perfect translator
const echo = (prompt: string) => [...prompt.matchAll(/^\[(\d+)\] (.*)$/gm)].map(m => `[${m[1]}] ${m[2].toUpperCase()}`).join("\n\n");
const essay = (n: number) => Array.from({ length: n }, (_, i) => (i % 17 === 0 ? "" : `Paragraph ${i} of the essay, with some words in it to take up room.`));

beforeEach(() => { store.clear(); calls.length = 0; reply = echo; });

describe("planBatches", () => {
  it("covers every non-empty block exactly once, in order, in bounded batches", () => {
    const blocks = essay(140);
    const batches = planBatches(blocks);
    const flat = batches.flat();
    expect(flat).toEqual(blocks.map((b, i) => (b ? i : -1)).filter(i => i >= 0));
    for (const b of batches) { expect(b.length).toBeLessThanOrEqual(12); expect(b.length).toBeGreaterThan(0); }
    expect(batches.length).toBeGreaterThan(5);
  });
  it("gives a very long paragraph its own batch instead of dropping it", () => {
    const batches = planBatches(["a", "x".repeat(5000), "b"]);
    expect(batches).toEqual([[0], [1], [2]]);
  });
});

describe("parseNumbered", () => {
  it("reads markers at line starts and leaves footnote numbers inside a paragraph alone", () => {
    const m = parseNumbered("[0] First one [2] with a note.\n\n[1] Second\nover two lines.", 2);
    expect(m.get(0)).toBe("First one [2] with a note.");
    expect(m.get(1)).toBe("Second\nover two lines.");
  });
  it("ignores out of range markers and accepts a bare answer for a single paragraph", () => {
    expect([...parseNumbered("[0] a\n[9] b", 2).keys()]).toEqual([0]);
    expect(parseNumbered("Just the text", 1).get(0)).toBe("Just the text");
  });
});

describe("translateSection", () => {
  it("translates every paragraph of a long essay, title included, and caches the result", async () => {
    const blocks = ["How to Do Great Work", ...essay(139).slice(1)];
    const seen: number[] = [];
    const res = await translateSection("b", 0, blocks, "es", "Spanish", "Essays", (d, total) => seen.push(d / total));
    blocks.forEach((b, i) => expect(res.blocks[i]).toBe(b.toUpperCase()));
    expect(calls.length).toBeGreaterThan(5);
    expect(seen[seen.length - 1]).toBe(1);
    expect(store.size).toBe(1);
    const again = await translateSection("b", 0, blocks, "es", "Spanish", "Essays");
    expect(again.blocks).toEqual(res.blocks);
    expect(calls.length).toBeGreaterThan(5);
  });

  it("asks again for paragraphs the model dropped", async () => {
    let first = true;
    reply = prompt => {
      if (first) { first = false; return echo(prompt).split("\n\n").slice(0, 1).join("\n\n"); }
      return echo(prompt);
    };
    const blocks = ["One one one one.", "Two two two two.", "Three three three."];
    const res = await translateSection("b", 1, blocks, "fr", "French", "T");
    expect(res.blocks).toEqual(blocks.map(b => b.toUpperCase()));
    expect(calls.length).toBe(2);
  });

  it("keeps going after a failed batch, keeps the originals there, and does not cache a partial chapter", async () => {
    const blocks = Array.from({ length: 30 }, (_, i) => `Paragraph number ${i} ` + "word ".repeat(60));
    reply = (prompt, n) => (n <= 2 ? new Error("network down") : echo(prompt));
    const res = await translateSection("b", 2, blocks, "es", "Spanish", "T");
    const done = res.blocks.filter((b, i) => b !== blocks[i]).length;
    expect(done).toBeGreaterThan(0);
    expect(done).toBeLessThan(blocks.length);
    expect(res.blocks[blocks.length - 1]).toBe(blocks[blocks.length - 1].toUpperCase().trim());
    expect(store.size).toBe(0);
  });

  it("throws when nothing at all could be translated", async () => {
    reply = () => new Error("boom");
    await expect(translateSection("b", 3, ["Hello there friend."], "es", "Spanish", "T")).rejects.toThrow("boom");
  });
});
