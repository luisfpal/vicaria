import { readFileSync } from "node:fs";
import { browserslistToTargets, transform } from "lightningcss";
import { describe, expect, it } from "vitest";

// The minifier treats backdrop-filter and -webkit-backdrop-filter as one property and keeps only the last written, so a
// rule that listed both shipped as WebKit-only and Chrome (Android, Windows, Linux) never blurred. Write the standard
// property only; the targets in vite.config.ts (cssTarget) make the minifier add the prefix where it is needed.
describe("glass survives the build", () => {
  const src = readFileSync("src/ui/styles.css", "utf8");
  it("source never writes the prefix by hand", () => {
    expect(src).not.toMatch(/-webkit-backdrop-filter/);
    expect(readFileSync("index.html", "utf8")).not.toMatch(/-webkit-backdrop-filter/);
  });
  it("vite.config.ts sets CSS targets", () => {
    expect(readFileSync("vite.config.ts", "utf8")).toMatch(/cssTarget:\s*\[/);
  });
  it("every blurred rule ships the standard property last, plus the prefix", () => {
    const targets = browserslistToTargets(["chrome 111", "safari 16", "firefox 115"]);
    const out = transform({ filename: "styles.css", code: Buffer.from(src), minify: true, targets }).code.toString();
    const decls = out.match(/[{;](-webkit-)?backdrop-filter:[^;}]*[;}][^{}]*/g) ?? [];
    expect(decls.length).toBeGreaterThan(5);
    for (const block of out.match(/\{[^{}]*backdrop-filter[^{}]*\}/g) ?? []) {
      const std = block.lastIndexOf(";backdrop-filter:") >= 0 ? block.lastIndexOf(";backdrop-filter:") : block.indexOf("{backdrop-filter:");
      expect(std, block).toBeGreaterThanOrEqual(0);
      if (!/backdrop-filter:none/.test(block)) expect(block.indexOf("-webkit-backdrop-filter"), block).toBeGreaterThanOrEqual(0);
    }
  });
});
