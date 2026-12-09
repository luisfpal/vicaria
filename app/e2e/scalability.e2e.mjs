// Scalability benchmark + visual inspection across 5, 25, 50, and 100 books
// on both Desktop (1280x860) and Mobile (390x844).
// Uses real IndexedDB seeding (seedLibrary) + SPA server (serve).
// Usage: node e2e/scalability.e2e.mjs [screenshotDir]
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "../bench/serve.mjs";
import { seedLibrary } from "./synth-library.mjs";

const SHOTS = process.argv[2] || join(tmpdir(), "vicaria-scale-shots");
mkdirSync(SHOTS, { recursive: true });

const PORT = 47840, BASE = "/vicaria/next";
const URL0 = `http://127.0.0.1:${PORT}${BASE}`;
const dist = new URL("../dist/", import.meta.url).pathname;
const server = await serve(dist, PORT, BASE);
const browser = await chromium.launch();
const results = [];

for (const count of [5, 25, 50, 100]) {
  for (const vp of [
    { name: "desktop", width: 1280, height: 860 },
    { name: "mobile", width: 390, height: 844 },
  ]) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));

    await page.addInitScript(() => localStorage.setItem("vic:theme", "dark"));
    await page.goto(URL0 + "/", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => performance.getEntriesByName("vic:library").length > 0, null, { timeout: 15000 });
    await seedLibrary(page, count);

    const tLib0 = Date.now();
    await page.goto(URL0 + "/", { waitUntil: "domcontentloaded" });
    await page.locator(".book-card").first().waitFor({ timeout: 15000 });
    const libMs = Date.now() - tLib0;
    const cardCount = await page.locator(".book-card").count();
    const overflowLib = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

    if (count === 5 || count === 100) {
      await page.screenshot({ path: `${SHOTS}/lib-${count}-${vp.name}.png` });
    }

    // Ideas search latency
    await page.goto(URL0 + "/ideas", { waitUntil: "domcontentloaded" });
    await page.locator('.ideas input[type="search"]').waitFor({ timeout: 15000 });
    const tSearch0 = Date.now();
    await page.locator('.ideas input[type="search"]').fill("stoicism");
    await page.waitForTimeout(60);
    const searchMatches = await page.locator(".vlist .vrow:not(.head)").count();
    const searchMs = Date.now() - tSearch0;
    await page.locator('.ideas input[type="search"]').fill("");

    // Ideas -> Graph (Mental Model Lattice)
    await page.locator('button[role="tab"]', { hasText: "Graph" }).click();
    const tGraph0 = Date.now();
    await page.waitForFunction(() => document.querySelector(".graphbox .sg")?.dataset.layoutMs, null, { timeout: 20000 });
    const graphWallMs = Date.now() - tGraph0;
    const layoutMs = await page.evaluate(() => Number(document.querySelector(".graphbox .sg")?.dataset.layoutMs || 0));

    if (count === 25 || count === 100) {
      await page.screenshot({ path: `${SHOTS}/graph-${count}-${vp.name}.png` });
    }

    // Expanded full-screen graph check
    await page.locator("button", { hasText: "Full screen" }).click();
    await page.locator(".graphbox.expanded").waitFor({ timeout: 5000 });
    await page.waitForTimeout(250);
    const fsBox = await page.locator(".graphbox.expanded").boundingBox();
    const fsOk = !!fsBox && Math.abs(fsBox.width - vp.width) <= 2 && Math.abs(fsBox.height - vp.height) <= 2;

    if (count === 100) {
      await page.screenshot({ path: `${SHOTS}/graph-fs-${count}-${vp.name}.png` });
    }
    await page.locator(".graph-fs-bar .iconbtn").click();

    results.push({
      books: count,
      viewport: vp.name,
      cardsRendered: cardCount,
      libMs,
      searchMs,
      searchMatches,
      layoutMs,
      graphWallMs,
      fsOk,
      overflowLib,
      errors: errors.length,
    });
    await ctx.close();
  }
}

await browser.close();
server.close();
console.table(results);
const bad = results.filter(r => r.errors > 0 || !r.fsOk || r.overflowLib || r.cardsRendered !== r.books);
if (bad.length) {
  console.error("SCALABILITY CHECK ISSUES:", JSON.stringify(bad));
  process.exit(1);
}
console.log("SCALABILITY CHECK PASSED (5, 25, 50, 100 books x desktop/mobile)");
