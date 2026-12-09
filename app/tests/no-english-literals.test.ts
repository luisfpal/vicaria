import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";

// Every word a reader sees goes through t(): the graph's density buttons, its rotate controls and the library's type
// filters were English in the Spanish interface until docs-check tripped over them (2026-12-07).
// Also text with numbers (">Up to 3 min<"), words after an expression ("} You can close..."), strings chosen in a
// ternary (? "Hide transcript"), and words glued to a value in a template ("${n} min est."): the podcast tab had all
// four (2026-12-08). Data files (lists of book titles) are not interface text.
const LITERAL = /(?:title|aria-label|placeholder|alt)="[A-Z][a-z][^"{]{2,}"|>\s*[A-Z][a-z]+(?: [a-zA-Z0-9]+)+[.!]?\s*<|toast\("[A-Z]|\}\s[A-Z][a-z]+(?: [a-z]+){2,}|[?:] "[A-Z][a-z]+(?: [a-z]+)+"|\$\{[^}]+\} (?:[a-z]+ ){0,2}(?:measured|segments|est\.)/g;
const DATA = new Set(["start-here-list.ts"]);
describe("interface text", () => {
  it("has no English literals outside the translation files", () => {
    const dir = new URL("../src/ui/", import.meta.url);
    const hits = readdirSync(dir).filter(f => /\.tsx?$/.test(f) && !DATA.has(f)).flatMap(f =>
      readFileSync(new URL(f, dir), "utf8").split("\n").flatMap((line, i) => [...line.matchAll(LITERAL)].map(m => `${f}:${i + 1} ${m[0]}`)));
    expect(hits).toEqual([]);
  });
});
