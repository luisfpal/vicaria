// A first launch on a new device (use --profile fresh): what is on the first screen, and how many taps to a book.
const r = {};
export default async ({ page, base, shot, words }) => {
  await page.goto(base + "/"); await page.waitForTimeout(2500);
  await shot("first-screen");
  r.words = await words("body");
  r.aboveFold = await page.evaluate(() => [...document.querySelectorAll("main h1, main h2, main h3, main button, main a")].filter(e => { const b = e.getBoundingClientRect(); return b.bottom > 0 && b.top < innerHeight && b.width; }).map(e => e.innerText.trim()).filter(Boolean));
  // something to read right away, above the fold: the Start here stories
  r.emptyVisible = await page.evaluate(() => { const c = document.querySelector(".startcard"); return !!c && c.getBoundingClientRect().bottom < innerHeight; });
  console.log(JSON.stringify(r));
};
export const checks = [
  ["the first screen offers something to read, above the fold", () => r.emptyVisible || `above the fold: ${r.aboveFold.join(" / ")}`],
  ["the first screen stays under 60 words", () => r.words < 60 || `${r.words} words`],
];
