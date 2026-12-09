// What a reader sees after selecting words: the highlight toolbar, on a phone and on a desktop. Measures its rows, its
// width against the screen, which tags it offers (used ones, never empty Wiser domains) and whether every action is
// reachable without scrolling. Seeded profile.
import { seededBook } from "../lib/senses.mjs";

const r = {};
export default async ({ page, base, shot }) => {
  await page.goto(`${base}/book/${seededBook("Meditations")}`); await page.locator("[data-b]").first().waitFor();
  const para = page.locator("p[data-b]").nth(4);
  await para.scrollIntoViewIfNeeded();
  await para.dblclick({ position: { x: 40, y: 10 } });
  const bar = page.locator(".seltools").first();
  await bar.waitFor({ timeout: 5000 });
  await page.waitForTimeout(300);
  Object.assign(r, await bar.evaluate(el => {
    const b = el.getBoundingClientRect(), rows = [...el.querySelectorAll(".sel-row")];
    const acts = [...el.querySelectorAll(".sel-row.actions button")];
    const hidden = acts.filter(a => { const x = a.getBoundingClientRect(); return x.right > innerWidth || x.left < 0 || x.right > b.right + 1; }).map(a => a.textContent);
    return { rows: rows.length, height: Math.round(b.height), width: Math.round(b.width), screen: innerWidth, actions: acts.map(a => a.textContent), hidden, tags: [...el.querySelectorAll(".tagrow button")].map(x => x.textContent) };
  }));
  await shot("toolbar");
  console.log(JSON.stringify(r));
};
export const checks = [
  ["every action is on screen", () => r.hidden.length === 0 || `cut off: ${r.hidden.join(", ")}`],
  ["no more than two rows", () => r.rows <= 2 || `${r.rows} rows, ${r.height} px`],
];
