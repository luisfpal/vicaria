// An evening with a book, the way a reader spends it (seeded profile; look at every screenshot): open the book where
// they left it, read a page, highlight a sentence, listen at a human pace with the progress line showing, save what
// was just heard, open Ask in Think it through, change the type, reach the end of a chapter and say what it said.
// Measures what a reader feels: seconds to the first page, the listen bar's minutes left, words on each panel.
import { voiceTap, seededBook } from "../lib/senses.mjs";

const r = {};
export default async ({ page, ctx, base, shot, words }) => {
  await voiceTap(ctx, { paceMs: 2500 });
  const t0 = Date.now();
  await page.goto(`${base}/book/${seededBook("Meditations")}`); await page.locator("[data-b]").first().waitFor();
  r.firstPageMs = Date.now() - t0;
  await shot("page");
  // highlight a sentence
  const para = page.locator("p[data-b]").nth(5); await para.scrollIntoViewIfNeeded();
  await para.dblclick({ position: { x: 40, y: 10 } });
  await page.locator(".seltools").waitFor({ timeout: 5000 }).catch(() => {});
  await shot("selection");
  await page.locator(".seltools .sw").first().click().catch(() => {});
  // listen
  await page.getByRole("button", { name: "Listen", exact: true }).first().click();
  await page.waitForTimeout(6500);
  r.bar = await page.locator(".listenbar").innerText().catch(() => "");
  r.progress = await page.locator(".listenbar .lprog").getAttribute("aria-valuenow").catch(() => null);
  r.left = await page.locator(".listenbar .lleft").innerText().catch(() => "");
  await shot("listening");
  // tap a sentence further down: the voice moves there
  const target = page.locator("p[data-b]").nth(9); await target.scrollIntoViewIfNeeded();
  const want = (await target.innerText()).replace(/\s+/g, " ");
  const before = await page.evaluate(() => window.__said.length);
  r.selBefore = await page.evaluate(() => getSelection()?.toString() || ""); const box = await target.boundingBox(); r.caret = await page.evaluate(([x, y]) => { const c = document.caretRangeFromPoint?.(x, y); return c ? `${c.startContainer.nodeType}:${(c.startContainer.textContent || "").slice(0, 30)}` : "none"; }, [box.x + box.width / 2, box.y + box.height / 2]);
  await target.click({ position: { x: Math.round(box.width / 2), y: Math.round(box.height / 2) } }); // the middle, not a note number
  await page.waitForFunction(n => window.__said.length > n, before, { timeout: 8000 }).catch(() => {});
  const heard = (await page.evaluate(() => window.__said.at(-1) || "")).replace(/^SYSTEM: /, "");
  r.tapMoved = !!heard && want.includes(heard.slice(0, 40)); r.tapDebug = { heard: heard.slice(0, 80), want: want.slice(0, 120), saidBefore: before, saidAfter: await page.evaluate(() => window.__said.length), playing: await page.locator(".listenbar .play").getAttribute("aria-label").catch(() => null), edit: await page.locator(".popover.sheet").count() };
  await page.getByRole("button", { name: "Highlight the sentence you just heard" }).click().catch(() => { r.noSave = true; });
  await page.waitForTimeout(600); await shot("saved-heard");
  await page.getByRole("button", { name: "Stop reading aloud" }).click().catch(() => {});
  // Ask, thinking first
  await page.locator("button.icon.ask").click(); await page.waitForTimeout(900);
  await page.getByRole("radio", { name: "Think it through" }).click().catch(() => {});
  r.askWords = await words(".panel");
  r.askMic = await page.locator(".panel .askbox .mic").count();
  await shot("ask");
  await page.locator(".ptop button[aria-label]").first().click().catch(() => {});
  // type
  await page.getByRole("button", { name: "Text settings" }).click().catch(() => {});
  await page.waitForTimeout(500); r.typeWords = await words(".panel"); await shot("type");
  await page.locator(".ptop button[aria-label]").first().click().catch(() => {});
  // the end of the chapter
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(1200);
  r.close = await page.locator(".chclose").count(); r.closeMic = await page.locator(".chclose .mic").count();
  await shot("chapter-end");
  console.log(JSON.stringify(r, null, 1));
};
export const checks = [
  ["the book opens in under a second", () => r.firstPageMs < 1000 || `${r.firstPageMs} ms`],
  ["the listen bar shows how far it has read and the minutes left", () => (r.progress !== null && /\d+ min/.test(r.left)) || `progress ${r.progress}, left ${JSON.stringify(r.left)}`],
  ["a tap on a sentence moves the voice there", () => r.tapMoved || "the voice did not move to the tapped paragraph"],
  ["Save that is on the listen bar", () => !r.noSave || "no Save that button"],
  ["Ask can be answered by voice", () => r.askMic > 0 || "no microphone in Ask"],
  ["the chapter close can be answered by voice", () => (r.close > 0 && r.closeMic > 0) || `card ${r.close}, mic ${r.closeMic}`],
];
