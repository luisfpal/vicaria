import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import { execSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import pkg from "./package.json" with { type: "json" };

// the files PDF.js asks for by name (src/core/pdf-data.ts), with their licences; not its script engine, which is never run, nor the fonts under the GPL
const pdfData = {
  name: "pdf-data",
  generateBundle(this: { emitFile(f: { type: "asset"; fileName: string; source: Uint8Array }): void }) {
    for (const folder of ["cmaps", "standard_fonts", "wasm"]) for (const f of readdirSync(`node_modules/pdfjs-dist/${folder}`))
      if (!/quickjs|fallback|qcms|liberation/i.test(f)) this.emitFile({ type: "asset", fileName: `assets/pdfjs/${folder}/${f}`, source: readFileSync(`node_modules/pdfjs-dist/${folder}/${f}`) });
  },
};
const build = (() => { try { return execSync("git rev-parse --short HEAD").toString().trim(); } catch { return "dev"; } })();
export default defineConfig({
  base: process.env.VIC_BASE || "/",
  plugins: [preact(), pdfData],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD__: JSON.stringify(build),
    // the GitHub Pages build for iPad and iPhone (src/web-install.ts)
    __WEB_INSTALL__: JSON.stringify(process.env.VIC_WEB_INSTALL === "1"),
  },
  worker: { format: "es" },
  // Real browser targets for CSS, so the minifier adds the -webkit- prefixes Safari 16 to 17 and WebKitGTK need. With none
  // it treats backdrop-filter and its prefix as one property and keeps only the last, and Chrome lost every blur.
  build: { manifest: true, target: "es2022", cssTarget: ["chrome111", "safari16", "firefox115"], modulePreload: { polyfill: false }, assetsInlineLimit: 0, reportCompressedSize: false },
});
