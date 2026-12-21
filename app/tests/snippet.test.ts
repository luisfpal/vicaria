import { describe, it, expect } from "vitest";
import { around } from "../src/core/snippet";

describe("search snippet", () => {
  it("cuts at word edges and marks only real cuts", () => {
    const t = "Almost everything, all external expectations, all pride, all fear of embarrassment or failure, these things just fall away in the face of death, leaving only what is truly important. Remembering that you are going to die is the best way I know.";
    const i = t.indexOf("death"), s = around(t, i, 5);
    expect(s.before.startsWith("…")).toBe(true);
    expect(s.before.slice(1, 2)).toMatch(/[a-z]/); expect(t).toContain(" " + s.before.slice(1));
    expect(s.after.endsWith("…")).toBe(true); expect(t).toContain(s.after.slice(0, -1) + " ");
  });
  it("a short block shows whole, with no ellipsis", () => {
    expect(around("Death comes to all.", 0, 5)).toEqual({ before: "", after: " comes to all." });
  });
});
