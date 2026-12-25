// The library chat searches everything the reader saved and answers only from what it found (ai/library-search.ts,
// ai/library-ask.ts). Measured on 45 real sources with eval/library-ask.mjs: the right passage was found for 4 of 16
// questions before this search and for 16 of 16 after it.
import { describe, expect, it, vi } from "vitest";
import { searchLibrary, type Item } from "../src/ai/library-search";
import { parsePlan, planPrompt } from "../src/ai/library-ask";
import type { Passage } from "../src/core/types";

const p = (text: string, k = 0, chapter = ""): Passage => ({ id: `0:${k}`, section: 0, b0: k, b1: k, chapter, text, notes: [] });
const FILL = "The harbour was quiet that morning and the boats came in one after the other with nothing much to report. ";
const LIB: Record<string, Passage[]> = {
  book: [...Array.from({ length: 30 }, (_, k) => p(FILL + `Page ${k}.`, k)), p("Effort is the root of every success; fortune only visits those who labour.", 30)],
  pod: [p("Host: welcome back.", 0), p("Guest: honestly, success is mostly luck. I met one person at one dinner and everything followed from it.", 1), p(FILL, 2)],
  post: [p("Success came to the lucky ones first. Discipline came second, always.", 0)],
  es: [p("El éxito depende de la suerte mucho más de lo que admitimos quienes lo tuvimos.", 0)],
  long: [p(FILL.repeat(20) + "The lighthouse keeper counted his patience in winters. " + FILL.repeat(20), 0)],
};
const items: Item[] = [["book", "On Labour", "book"], ["pod", "The Long Table 12", "podcast"], ["post", "Post by @slowwork", "post"], ["es", "Ensayo sobre el éxito", "article"], ["long", "Winters", "book"]].map(([id, title, kind]) => ({ id, title, author: "", kind }));
const load = async (id: string) => LIB[id];

describe("the search of the whole library", () => {
  it("reads every kind of source, whatever its title says", async () => {
    const e = await searchLibrary(items, { queries: ["is success luck or effort", "éxito suerte"], wide: true }, load);
    expect(new Set(e.map(x => x.book))).toEqual(new Set(["book", "pod", "post", "es"]));
    expect(e.find(x => x.book === "book")!.block).toBe(30); // the last page of a long book, not its first
  });
  it("finds a word by its other forms, and shows the part of a long passage that holds it", async () => {
    const [e] = await searchLibrary(items, { queries: ["patient keepers"] }, load);
    expect(e.book).toBe("long"); expect(e.text).toContain("counted his patience"); expect(e.text.length).toBeLessThan(1200);
  });
  it("points at the paragraph that holds the words, not at the start of its passage", async () => {
    const joined: Passage = { ...p([FILL, FILL, "Rust never sleeps, said the welder."].join("\n"), 4), b1: 6 };
    const [e] = await searchLibrary([{ id: "w", title: "Shop notes", author: "" }], { queries: ["welder rust"] }, async () => [joined]);
    expect(e.block).toBe(6);
  });
  it("counts the pictures and the lines of code that a passage leaves out or joins", async () => {
    const blocks = [FILL, "", "", "def a():\n  return 1", "Rust never sleeps, said the welder.", FILL];
    const joined: Passage = { ...p(blocks.filter(Boolean).slice(0, 3).join("\n"), 0), b1: 4 };
    const [e] = await searchLibrary([{ id: "code", title: "Shop notes", author: "" }], { queries: ["welder rust"] }, async () => [joined], async () => blocks);
    expect(e.block).toBe(4);
  });
  it("shows a whole part of a long passage in a language that writes without spaces", async () => {
    const fill = "\u6d77\u306f\u9759\u304b\u3067\u3057\u305f\u3002".repeat(200), text = `${fill}Lighthouse \u706f\u53f0\u306e\u8a71\u3002${fill}`;
    const [e] = await searchLibrary([{ id: "ja", title: "\u6d77", author: "" }], { queries: ["lighthouse"] }, async () => [p(text, 0)]);
    expect(e.text).toContain("Lighthouse"); expect(e.text.length).toBeGreaterThan(1000);
  });
  it("does not let one source fill the answer", async () => {
    const e = await searchLibrary(items, { queries: ["harbour boats morning"], wide: true }, load);
    expect(e.filter(x => x.book === "book").length).toBe(2);
  });
  it("brings the sources the question names, the reader's notes, and what only the meaning finds", async () => {
    const e = await searchLibrary(items, { queries: ["zzz qqq"], items: ["pod"], own: [{ book: "post", text: "Success came to the lucky ones first", note: "true for me" }], wide: true, meaning: [[{ book: "es", pid: "0:0" }, { book: "gone", pid: "0:0" }]] }, load);
    expect([...new Set(e.map(x => x.book))].sort()).toEqual(["es", "pod", "post"]);
    expect(e.find(x => x.book === "post")!.own).toEqual(["true for me"]);
  });
  it("finds nothing when there is nothing, and survives a source it cannot read", async () => {
    expect(await searchLibrary(items, { queries: ["quantum chromodynamics"] }, load)).toEqual([]);
    expect((await searchLibrary([{ id: "x", title: "x", author: "" }, ...items], { queries: ["lighthouse"] }, async id => { if (id === "x") throw new Error("no"); return LIB[id]; })).length).toBe(1);
  });
});

describe("the plan of a search", () => {
  it("takes the searches and the named sources, and drops the rest", () => {
    expect(parsePlan('ok {"kind":"compare","queries":["luck and success","",3],"items":[2,99,"1"]}', "Where do they disagree?", items)).toEqual({ kind: "compare", queries: ["luck and success"], items: ["pod", "book"] });
    expect(parsePlan('{"kind":"find","queries":["a b"]}', "my words", items).queries).toEqual(["my words", "a b"]); // the reader's own words are searched too
  });
  it("searches the question itself when the plan is unreadable", () => { for (const bad of ["", "{", "sorry", '{"queries":7}']) expect(parsePlan(bad, "q", items)).toEqual({ kind: "find", queries: ["q"], items: [] }); });
  it("tells the model what kind each source is and which languages there are", () => { const s = planPrompt([{ ...items[1], language: "es-ES" }, items[0]]); expect(s).toContain("1. The Long Table 12, podcast"); expect(s).toContain("(es, en)"); });
});

describe("the answer", () => {
  it("numbers its passages, says what each source is, and returns where each number leads", async () => {
    vi.resetModules(); let system = ""; vi.doMock("../src/ai/providers", () => ({ stream: async (_r: unknown, _k: string, m: { content: string }[]) => { if (/JSON only/.test(m[0].content)) return { text: '{"kind":"compare","queries":["success luck"],"items":[]}' }; system = m[0].content; return { text: "They clash [1.1, 2.1]." }; }, AiError: Error }));
    const { askLibrary } = await import("../src/ai/ties");
    const a = await askLibrary({} as never, "k", { books: items, passages: [], models: [], search: ask => searchLibrary(items, ask, load) }, [], "Where do they disagree?", "en");
    expect(a.sources.length).toBeGreaterThan(1); expect(a.sources[0].id).toBe("1.1"); expect(a.sources.every(s => LIB[s.book])).toBe(true);
    expect(system).toMatch(/\[1\.1\] .+ \((post|podcast|book)\)/); expect(system).toContain("answer the same question differently");
    vi.doUnmock("../src/ai/providers");
  });
});

it("a large library is searched in short turns: taps and drawing go on meanwhile", async () => {
  const text = "the habit of a quiet morning and a patient mind, kept for years ".repeat(18);
  const many = Array.from({ length: 80 }, (_, b) => ({ id: "b" + b, title: "T" + b, author: "A" }));
  const load = async (id: string) => Array.from({ length: 300 }, (_, i) => ({ id: `${id}.${i}`, section: 0, b0: i, b1: i, chapter: "", text: i + text })) as never;
  let ticks = 0, on = true; const tick = () => { ticks++; if (on) setTimeout(tick, 0); }; setTimeout(tick, 0);
  await searchLibrary(many, { queries: ["a patient habit", "quiet years", "morning mind"] }, load); on = false;
  expect(ticks).toBeGreaterThan(3);
});
