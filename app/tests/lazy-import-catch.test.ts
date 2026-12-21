// A lazy `void import(...)` whose chain ends without .catch turns a chunk that fails to load (the page reloading
// mid-load, an update that renamed the chunk, no network) into an unhandled rejection: WebKit reported "Importing a
// module script failed" when the reader's idle panel prefetch was cut by a reload. Every such chain must end in .catch.
import { describe, expect, it } from "vitest";
import { parse } from "@babel/parser";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

type N = { type: string; [k: string]: unknown };
const files = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : []; });
const isNode = (v: unknown): v is N => !!v && typeof v === "object" && typeof (v as N).type === "string";
// import("x"), or a.then(...)/.finally(...) chained on one
const rootedAtImport = (e: N): boolean => e.type === "CallExpression" && ((e.callee as N).type === "Import" || ((e.callee as N).type === "MemberExpression" && rootedAtImport((e.callee as N).object as N)));
const endsInCatch = (e: N) => e.type === "CallExpression" && (e.callee as N).type === "MemberExpression" && ((e.callee as N).property as N & { name?: string }).name === "catch";

function uncaughtLazyImports(src: string, tsx = true): number[] {
  const ast = parse(src, { sourceType: "module", plugins: tsx ? ["typescript", "jsx"] : ["typescript"] }) as unknown as N;
  const out: number[] = [];
  const walk = (n: N) => {
    if (n.type === "UnaryExpression" && n.operator === "void" && rootedAtImport(n.argument as N) && !endsInCatch(n.argument as N)) out.push((n.loc as { start: { line: number } }).start.line);
    for (const [k, v] of Object.entries(n)) { if (k === "loc") continue; if (Array.isArray(v)) v.forEach(c => isNode(c) && walk(c)); else if (isNode(v)) walk(v); }
  };
  walk(ast);
  return out;
}

describe("lazy imports", () => {
  it("the check sees a missing catch and accepts one", () => {
    expect(uncaughtLazyImports(`void import("./a").then(m => m.f());`)).toEqual([1]);
    expect(uncaughtLazyImports(`void import("./a").then(m => m.f()).catch(console.warn);`)).toEqual([]);
    expect(uncaughtLazyImports(`void import("./a").catch(() => {}).then(m => m);`)).toEqual([1]);
  });
  it("every void import(...) in the app ends in .catch", () => {
    const bad = files("src").flatMap(f => uncaughtLazyImports(readFileSync(f, "utf8"), f.endsWith(".tsx")).map(l => `${f}:${l}`));
    expect(bad).toEqual([]);
  });
});
