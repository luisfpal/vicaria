// A reader brings their whole collection at once: 100 EPUB files chosen together (BULK_DIR, made from the corpus with
// a new title each), then one very heavy book (BULK_DIR/heavy.epub: 27 MB, 200 chapters, 40 large images). Measures
// the time to the last book on the shelf, what the screen says while it works, the library afterwards, and the heavy
// book: import, open, a far chapter, search, listen. Fresh profile.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { voiceTap } from "../lib/senses.mjs";

const r = {};
const count = page => page.evaluate(() => new Promise(ok => { const q = indexedDB.open("vicaria"); q.onsuccess = () => { try { const c = q.result.transaction("books").objectStore("books").count(); c.onsuccess = () => { ok(c.result); q.result.close(); }; } catch { ok(0); } }; q.onerror = () => ok(0); }));
export default async ({ page, ctx, base, shot, words }) => {
  const dir = process.env.BULK_DIR; if (!dir) throw new Error("set BULK_DIR");
  await voiceTap(ctx, { paceMs: 2000 });
  const files = readdirSync(dir).filter(f => /^bulk-.*\.epub$/.test(f)).map(f => join(dir, f));
  await page.goto(base + "/"); await page.waitForTimeout(1500);
  const t0 = Date.now();
  await page.locator('.lib-tools input[type="file"]').setInputFiles(files);
  r.toasts = [];
  for (let s = 0; s < 600; s++) {
    await page.waitForTimeout(1000);
    const n = await count(page);
    if (s === 5 || s === 30) { await shot(`importing-${s}s`); r.toasts.push(...(await page.locator(".toast span").allInnerTexts())); }
    if (n >= files.length) { r.bulkMs = Date.now() - t0; break; }
    if (s === 599) r.bulkMs = -1;
  }
  r.books = await count(page);
  r.url = page.url();
  await page.goto(base + "/"); await page.waitForTimeout(1500);
  r.libraryWords = await words("main"); await shot("library-100");
  const t1 = Date.now(); await page.locator(".lib-tools input[type=search]").fill("copy 57"); await page.waitForTimeout(400); r.searchHits = await page.locator(".shelf .book-card-wrap").count(); r.searchMs = Date.now() - t1;
  await shot("search");
  // the heavy book
  const t2 = Date.now();
  await page.goto(base + "/"); await page.locator('.lib-tools input[type="file"]').setInputFiles(join(dir, "heavy.epub"));
  r.heavyOpened = await page.waitForURL(/\/book\//, { timeout: 300000 }).then(() => true, () => false);
  r.heavyImportMs = Date.now() - t2;
  if (r.heavyOpened) {
    await page.locator("[data-b]").first().waitFor({ timeout: 60000 }); r.heavyFirstPageMs = Date.now() - t2;
    await page.getByRole("button", { name: "Contents", exact: true }).click(); await page.waitForTimeout(500);
    const t3 = Date.now(); await page.locator(".toc button", { hasText: "Capítulo 150" }).first().click(); await page.locator("[data-b]").first().waitFor(); r.farChapterMs = Date.now() - t3;
    await page.keyboard.press("/"); const t4 = Date.now(); await page.locator(".search input").fill("Sancho"); await page.waitForFunction(() => document.querySelectorAll(".search li, .search .hit").length > 0, null, { timeout: 60000 }).catch(() => {}); r.searchHeavyMs = Date.now() - t4;
    r.searchHeavyHits = await page.locator(".search li, .search .hit").count();
    await shot("heavy-search");
    await page.locator(".ptop button[aria-label]").first().click().catch(() => {});
    const t5 = Date.now(); await page.getByRole("button", { name: "Listen", exact: true }).first().click(); await page.waitForFunction(() => (window.__said || []).length > 0, null, { timeout: 60000 }).catch(() => {}); r.heavyListenMs = Date.now() - t5;
    r.memoryMB = await page.evaluate(() => Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1e6));
  }
  console.log(JSON.stringify(r, null, 1));
};
export const checks = [
  ["100 books import", () => r.books >= 100 || `${r.books} books`],
  ["100 books import in under 2 minutes", () => (r.bulkMs > 0 && r.bulkMs < 120000) || `${r.bulkMs} ms`],
  ["the heavy book opens", () => r.heavyOpened || "not opened"],
  ["a far chapter of the heavy book opens in under a second", () => r.farChapterMs < 1000 || `${r.farChapterMs} ms`],
  ["search in the heavy book answers in under 3 s", () => (r.searchHeavyHits > 0 && r.searchHeavyMs < 3000) || `${r.searchHeavyHits} hits, ${r.searchHeavyMs} ms`],
];
