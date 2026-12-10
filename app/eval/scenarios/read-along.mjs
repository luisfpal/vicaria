// Read along, with ears: a reader reads the opening of The Gift of the Magi aloud (recorded clips through the fake
// microphone: ra-good.wav and ra-good2.wav read "One dollar and eighty-seven cents." and "That was all." right;
// ra-stumble.wav reads "And sixty cents of it was in pennies." skipping "cents" and "pennies"). The app must hear the
// first two, say Good and move on, and stop on the third at the first skipped word. Fresh profile; the dictation model is served from VIC_MODELS.
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mouth, localModels, voiceTap } from "../lib/senses.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const r = { statuses: [] };
export default async ({ page, ctx, base, shot }) => {
  await localModels(ctx);
  await mouth(ctx, join(HERE, "../ears/clips"), ["ra-good.wav", "ra-good2.wav", "ra-stumble.wav"]);
  await voiceTap(ctx, { paceMs: 4000 });
  // the dictation model, as a reader would download it
  await page.goto(`${base}/settings#models`); await page.waitForTimeout(1500);
  await page.locator("text=Dictation").locator("xpath=ancestor::*[.//button][1]").getByRole("button", { name: "Download" }).click().catch(() => {});
  for (let i = 0; i < 120; i++) { await page.waitForTimeout(1000); if (/Remove|Quitar/.test(await page.locator("main").innerText())) break; }
  // the recorded clips read this story's opening; it is no longer a first-launch pick, so it is added as a file
  await page.goto(base + "/"); await page.locator('.lib-tools input[type="file"]').setInputFiles(new URL("../../public/classics/gift-of-the-magi.epub", import.meta.url).pathname);
  await page.waitForURL(/\/book\//); await page.locator("[data-b]").first().waitFor();
  await page.getByRole("button", { name: "Listen", exact: true }).first().click();
  await page.waitForTimeout(1500);
  await page.evaluate(() => { window.__ra = []; new MutationObserver(() => { const s = document.querySelector(".readalong .lstatus")?.textContent, n = document.querySelector(".readalong .lleft")?.textContent; const v = `${n} ${s}`; if (s && v !== window.__ra.at(-1)) window.__ra.push(v); }).observe(document.body, { subtree: true, childList: true, characterData: true }); });
  const t0 = Date.now();
  await page.getByRole("button", { name: /Read the sentence aloud yourself/ }).click();
  await page.waitForFunction(() => (window.__ra || []).some(s => /Try this word again/.test(s)), null, { timeout: 120000 }).catch(() => {});
  r.ms = Date.now() - t0;
  r.statuses = await page.evaluate(() => window.__ra);
  r.heard = await page.locator(".readalong").getAttribute("data-heard").catch(() => null);
  r.missedMarked = await page.evaluate(() => CSS.highlights?.get("vic-missed")?.size ?? 0);
  await shot("stumble");
  console.log(JSON.stringify(r, null, 1));
};
export const checks = [
  ["a sentence read right is heard as Good and the reader moves on", () => r.statuses.some(s => /^1\/\d+ Good/.test(s)) && r.statuses.some(s => /^2\/\d+/.test(s)) || JSON.stringify(r.statuses)],
  ["a skipped word stops the reader on that word", () => r.statuses.some(s => /^3\/\d+ Try this word again: cents/.test(s)) || JSON.stringify(r.statuses)],
  ["the skipped words are marked in the text", () => r.missedMarked >= 2 || `${r.missedMarked} marked`],
];
