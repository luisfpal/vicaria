// The reader's tools as a reader uses them in one sitting: search the book for a word, look up a word, then open Ask.
// Checks: search finds whole words ("anger" does not find "stranger" or "danger"), and opening a panel closes the
// word's definition instead of leaving it floating over the panel. Seeded profile.
import { seededBook } from "../lib/senses.mjs";

const r = {};
export default async ({ page, base, shot }) => {
  await page.goto(`${base}/book/${seededBook("Meditations")}`); await page.locator("[data-b]").first().waitFor();
  // search
  await page.keyboard.press("/");
  await page.locator(".search input[type=search]").fill("anger");
  await page.waitForTimeout(1200);
  r.hits = await page.locator(".search li, .search button.hit, .search .hit").allInnerTexts();
  r.inside = r.hits.filter(h => /\w(anger)/i.test(h) && !/\banger/i.test(h.replace(/\w+anger\w*/gi, ""))).length;
  r.words = (r.hits.join(" ").match(/\w*anger\w*/gi) || []).map(w => w.toLowerCase());
  await shot("search");
  await page.keyboard.press("Escape"); await page.locator(".ptop button[aria-label]").first().click().catch(() => {});
  // define a word, then open Ask
  const word = page.locator("p[data-b]").nth(4);
  await word.scrollIntoViewIfNeeded();
  await word.dblclick({ position: { x: 40, y: 10 } });
  await page.locator(".seltools button", { hasText: "Look up" }).click({ timeout: 5000 }).catch(() => { r.noDefine = true; });
  // (isVisible does not wait, whatever its timeout says: wait for the sheet)
  r.lookupOpen = await page.locator(".lookup-sheet").waitFor({ state: "visible", timeout: 8000 }).then(() => true, () => false);
  await shot("define");
  await page.locator("button.icon.ask").click();
  await page.waitForTimeout(800);
  r.lookupAfterAsk = await page.locator(".lookup-sheet").isVisible().catch(() => false);
  await shot("ask");
  console.log(JSON.stringify(r));
};
export const checks = [
  ["search finds whole words only", () => (r.words.length > 0 && r.words.every(w => w.startsWith("anger"))) || `matched ${JSON.stringify([...new Set(r.words)])}`],
  ["the definition opened", () => r.lookupOpen || (r.noDefine ? "no Look up button on the selection" : "no definition shown")],
  ["opening Ask closes the definition", () => !r.lookupAfterAsk || "the definition still floats over Ask"],
];
