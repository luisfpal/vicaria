// The WebKit fault itself (the old colour stays on the screen) shows only in a real window: a picture taken by a test
// browser repaints everything. What is held here is the order that avoids it, and that nothing draws around it.
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { colour } from "../src/core/highlights";

afterEach(() => vi.unstubAllGlobals());
it("the old colour is emptied before it is replaced or deleted", () => {
  const did: string[] = [];
  class H { priority = 0; constructor(public id: string) { did.push("new " + id); } clear() { did.push("clear " + this.id); } }
  const m = new Map<string, unknown>(); vi.stubGlobal("CSS", { highlights: m }); vi.stubGlobal("Highlight", H);
  colour("x", ["a"] as never); colour("x", ["b"] as never); colour("x", []);
  expect(did).toEqual(["new a", "clear a", "new b", "clear b"]); expect(m.size).toBe(0);
});
it("no other file draws highlights by itself", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(f => /\.tsx?$/.test(f) && !f.endsWith("highlights.ts"));
  expect(files.filter(f => /new Highlight\(|highlights\??\.(set|delete)|\.Highlight\b/.test(readFileSync("src/" + f, "utf8")))).toEqual([]);
});
