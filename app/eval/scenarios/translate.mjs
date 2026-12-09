// Translate a chapter as a reader does (live: needs VIC_AI_KEY_FILE): tap Translate, pick Español, watch the page.
// Measures when anything on screen says work has started, when the first paragraph changes, when it ends, and
// whether reopening the book keeps the language.
import { aiKey, seededBook } from "../lib/senses.mjs";
const BOOK = process.env.BOOK || seededBook("How To Be Successful"); // an essay of about 20,000 characters
const r = {};
export default async ({ page, ctx, base, shot, note }) => {
  if (!await aiKey(ctx)) throw new Error("set VIC_AI_KEY_FILE (this scenario asks for real)");
  await page.goto(`${base}/book/${BOOK}`); await page.locator("[data-b]").first().waitFor(); await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(600);
  r.chars = await page.evaluate(() => [...document.querySelectorAll("[data-b]")].reduce((n, b) => n + b.innerText.length, 0));
  // the first paragraph of real prose on screen (the author and source lines read the same in every language)
  const firstText = () => page.evaluate(() => [...document.querySelectorAll("p[data-b]")].find(p => p.getBoundingClientRect().top > 60 && p.innerText.length > 80)?.innerText.slice(0, 80));
  const before = await firstText(), bodyBefore = await page.locator("body").innerText();
  await page.getByRole("button", { name: "Translate chapter" }).click(); await page.waitForTimeout(300);
  const t0 = Date.now();
  await page.locator(".trmenu button").filter({ hasText: "Español" }).first().click();
  for (let i = 0; i < 2400; i++) {
    await page.waitForTimeout(100);
    const body = await page.locator("body").innerText();
    if (!r.feedback && /Traduc|Translat|%/.test(body.replace(bodyBefore, ""))) r.feedback = Date.now() - t0;
    if (!r.first && await firstText() !== before) r.first = Date.now() - t0;
    if (i === 40) await shot("translate-4s");
    // working while the progress line shows (the button was disabled in older builds)
    if (!(await page.evaluate(() => !!document.querySelector(".trprogress, .trbtn[disabled]"))) && i > 5) break;
  }
  r.done = Date.now() - t0;
  await shot("translate-done");
  await page.goto(`${base}/book/${BOOK}`); await page.locator("[data-b]").first().waitFor(); await page.evaluate(() => scrollTo(0, 0));
  for (let i = 0; i < 50 && !r.keptAfterReopen; i++) { await page.waitForTimeout(200); r.keptAfterReopen = (await firstText()) !== before; }
  r.reopenMs = r.keptAfterReopen ? undefined : null;
  note("translate", r);
  console.log(JSON.stringify(r));
};
export const checks = [
  ["the screen says translation started within 0.5 s", () => (r.feedback ?? Infinity) <= 500 || `feedback at ${r.feedback ?? "never"} ms`],
  ["the first paragraph is translated within 5 s", () => (r.first ?? Infinity) <= 5000 || `first at ${r.first} ms (done at ${r.done} ms)`],
  ["the reader keeps the language after reopening", () => r.keptAfterReopen || "original shown again"],
];
