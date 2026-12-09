// Every kind of file a reader brings: EPUBs from three sources, right-to-left Arabic, MathML, fixed layout, internal
// links, a big Spanish classic, born-digital and scanned PDFs, a Hebrew PDF, a research paper. Fresh profile (use
// --profile fresh). For each: import time, what opens, blocks and words, the first sentences the voice would say,
// page errors. Files: tests/corpus, tests/fixtures, and eval/out/files (any extra PDFs or EPUBs dropped there).
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { voiceTap } from "../lib/senses.mjs";
const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, "../../..");
const pick = (dir, re) => existsSync(dir) ? readdirSync(dir).filter(f => re.test(f)).map(f => join(dir, f)) : [];
const FILES = [...pick(join(ROOT, "tests/corpus"), /\.epub$/), ...pick(join(ROOT, "app/tests/fixtures"), /\.pdf$/), ...pick(join(HERE, "../out/files"), /\.(pdf|epub)$/)];
const rows = [];
export default async ({ page, ctx, base, shot, note }) => {
  await voiceTap(ctx);
  await page.goto(base + "/"); await page.waitForTimeout(2000);
  for (const f of FILES) {
    const name = basename(f), row = { name, kb: Math.round(readFileSync(f).length / 1024) };
    await page.goto(base + "/"); await page.waitForTimeout(1000);
    const before = await page.locator("a.book-card").count();
    const t0 = Date.now();
    await page.locator('input[type="file"]').first().setInputFiles(f);
    // a single imported file opens at once (the reader); otherwise its card appears in the library
    const ok = await page.waitForFunction(n => /\/book\//.test(location.pathname) || document.querySelectorAll("a.book-card").length > n, before, { timeout: 120000 }).then(() => true, () => false);
    row.importMs = Date.now() - t0;
    row.toast = (await page.locator(".toast span").allInnerTexts()).join(" | ").slice(0, 160);
    if (!ok) { row.failed = true; rows.push(row); console.log(`${name}: FAILED (${row.toast})`); await page.locator(".toast .x").evaluateAll(xs => xs.forEach(x => x.click())); continue; }
    if (!/\/book\//.test(page.url())) await page.locator("a.book-card").first().click();
    const t1 = Date.now();
    row.opened = await page.locator("[data-b], canvas, iframe, .fxl, .page img, img").first().waitFor({ timeout: 30000 }).then(() => true, () => false);
    row.openMs = Date.now() - t1;
    row.card = (await page.title()).slice(0, 80) + " | " + ((await page.locator("header, .rbar").first().innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 60));
    await page.waitForTimeout(1200);
    row.blocks = await page.locator("[data-b]").count();
    row.words = await page.evaluate(() => (document.querySelector(".prose, main")?.innerText || "").split(/\s+/).length);
    await shot(name.replace(/\W+/g, "-"));
    await page.evaluate(() => { window.__said = []; scrollTo(0, 0); });
    await page.getByRole("button", { name: "Listen", exact: true }).first().click().catch(() => {});
    await page.waitForTimeout(2500);
    row.said = (await page.evaluate(() => window.__said.slice(0, 6))).map(s => s.slice(0, 90));
    await page.getByRole("button", { name: "Listen", exact: true }).first().click().catch(() => {});
    rows.push(row);
    console.log(`${name}: import ${row.importMs} ms, open ${row.openMs} ms, ${row.blocks} blocks, card "${row.card}"\n   says: ${row.said.slice(0, 3).join(" / ")}`);
  }
  note("imports", rows);
  for (const r of rows.filter(r => r.failed)) console.log(`${r.name}: FAILED to import (${r.toast})`);
};
export const checks = [
  ["every file imports and opens", () => !rows.some(r => r.failed || !r.opened) || rows.filter(r => r.failed || !r.opened).map(r => r.name).join(", ")],
  ["every opened book has something to listen to", () => !rows.some(r => r.opened && !r.said?.length) || rows.filter(r => r.opened && !r.said?.length).map(r => r.name).join(", ")],
];
