import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import { execSync } from "node:child_process";
import pkg from "./package.json" with { type: "json" };

const build = (() => { try { return execSync("git rev-parse --short HEAD").toString().trim(); } catch { return "dev"; } })();
export default defineConfig({
  base: process.env.VIC_BASE || "/",
  plugins: [preact()],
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
