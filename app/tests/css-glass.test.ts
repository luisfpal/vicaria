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
  // Android's WebView only (no browser on a computer shows it): books arriving left the sort arrow over the header and the
  // page's edges unpainted, until the grid whose items skip painting had a layer of its own
  it("the library's grid has its own layer, and nothing fixed lives inside it", () => {
    expect(src).toMatch(/\n\.shelf \{[^}]*will-change: transform/);
    const lib = readFileSync("src/ui/library.tsx", "utf8");
    expect(lib.indexOf('class="rail"')).toBeLessThan(lib.indexOf("class={`shelf"));
  });
  it("the Android window has the page's own colour behind it", () => {
    const res = "src-tauri/gen/android/app/src/main/res/", html = readFileSync("index.html", "utf8");
    const paper = (sel: string) => html.slice(html.indexOf(sel)).match(/--paper:#([0-9a-f]{6})/)![1].toUpperCase();
    expect(readFileSync(res + "values/colors.xml", "utf8")).toContain("#FF" + paper(":root{"));
    expect(readFileSync(res + "values-night/colors.xml", "utf8")).toContain("#FF" + paper("[data-theme=dark]"));
  });
  it("Android's own selection menu stays away only where the page has its tools: the book's text", () => {
    const kt = readFileSync("src-tauri/gen/android/app/src/main/java/io/github/luisfpal/vicaria/MainActivity.kt", "utf8");
    expect(kt).toContain("VicariaSelection.own(!!e.target.closest?.('.prose'))");
    const reader = readFileSync("src/ui/reader.tsx", "utf8");
    expect(reader).toContain('<article class="prose" ref={prose}'); expect(reader).toContain("prose.current?.contains(s.anchorNode)");
  });
  it("on Linux and Windows a second Vicaria hands its files to the first, before anything else starts", () => {
    const rs = readFileSync("src-tauri/src/lib.rs", "utf8"), one = rs.indexOf("tauri_plugin_single_instance::init");
    expect(one).toBeGreaterThan(0); expect(one).toBeLessThan(rs.indexOf("tauri_plugin_process::init"));
  });
});
