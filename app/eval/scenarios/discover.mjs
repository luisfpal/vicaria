// Discover as a reader uses it: the suggested covers show, a search puts its results first, and adding a Standard
// Ebooks book downloads the real EPUB (one request to their site) and opens it. Use --profile fresh.
const r = {};
export default async ({ page, base, shot }) => {
  await page.goto(base + "/discover"); await page.waitForTimeout(4000);
  r.covers = await page.evaluate(() => [...document.querySelectorAll(".dgrid img.dimg")].filter(i => i.complete && i.naturalWidth > 0).length);
  r.cards = await page.locator(".dgrid .dcard").count();
  await shot("suggested");
  await page.getByRole("searchbox").fill("seneca"); await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll(".dgrid .dcard").length > 0 && !/Searching/i.test(document.querySelector("main")?.innerText || ""), null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(1500);
  r.resultsAboveCards = await page.evaluate(() => { const g = document.querySelector(".dgrid"), c = document.querySelector(".aacard"); return !!g && (!c || g.getBoundingClientRect().top < c.getBoundingClientRect().top); });
  r.firstResultTop = await page.evaluate(() => Math.round(document.querySelector(".dgrid")?.getBoundingClientRect().top ?? -1));
  await shot("search");
  // add the first Standard Ebooks result
  const add = page.locator(".dgrid .dcard").first().getByRole("button", { name: "Add" });
  const t0 = Date.now();
  await add.click();
  r.opened = await page.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 60000 }).then(() => true, () => false);
  r.addMs = Date.now() - t0;
  if (r.opened) { await page.locator("[data-b]").first().waitFor({ timeout: 20000 }).catch(() => {}); r.blocks = await page.locator("[data-b]").count(); await shot("added"); }
  r.toast = (await page.locator(".toast span").allInnerTexts()).join(" | ");
  console.log(JSON.stringify(r));
};
export const checks = [
  ["every suggested cover shows", () => (r.cards > 0 && r.covers === r.cards) || `${r.covers} of ${r.cards} covers`],
  ["search results come before the file and essay cards", () => r.resultsAboveCards || `first result at ${r.firstResultTop} px`],
  ["adding a Standard Ebooks book opens it", () => (r.opened && r.blocks > 0) || `not opened (${r.toast})`],
];
