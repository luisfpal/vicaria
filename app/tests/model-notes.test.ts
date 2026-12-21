import { describe, expect, it } from "vitest";
import { MODELS, modelNote } from "../src/core/tree";
import en from "../src/core/model-notes/en";
import es from "../src/core/model-notes/es";

describe("mental model cards", () => {
  it("every built-in model has a full card in both languages, and nothing else does", () => {
    const ids = MODELS.map(m => m[0]).sort();
    expect(Object.keys(en).sort()).toEqual(ids);
    expect(Object.keys(es).sort()).toEqual(ids);
    for (const [L, n] of [["en", en], ["es", es]] as const) for (const id of ids) {
      const [more, example, ask] = n[id];
      expect(more.split(/\s+/).length, `${L} ${id} more`).toBeGreaterThanOrEqual(15);
      expect(example.split(/\s+/).length, `${L} ${id} example`).toBeGreaterThanOrEqual(10);
      expect(ask, `${L} ${id} ask`).toMatch(L === "es" ? /^[^?]*¿[^?]*\?$/ : /^[A-Z][^?]*\?$/);
      for (const s of [more, example, ask]) expect(s, `${L} ${id}`).not.toMatch(/[\u2013\u2014]/);
    }
  });
  it("no two models lean on the same example", () => {
    const firsts = Object.values(en).map(([, ex]) => ex.split(" ").slice(0, 6).join(" "));
    expect(new Set(firsts).size).toBe(firsts.length);
  });
  it("loads lazily per language and is empty for the reader's own models", async () => {
    expect((await modelNote("inversion", "es"))?.[2]).toMatch(/^¿/);
    expect(await modelNote("u-mine-abcd", "en")).toBeNull();
  });
});
