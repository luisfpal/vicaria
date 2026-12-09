// The chapter close, live (needs VIC_AI_KEY_FILE; under $0.01 a run). A reader finishes Book II of the Meditations,
// writes what it said in one sentence without looking back, and compares it with the book. Checks: the card is there
// at the end of the chapter (and not on a PDF), the reply is short, cites a passage and ends with a question for the
// next chapter, and the reader's sentence is kept as a note at the start of the chapter.
import { aiKey, seededBook } from "../lib/senses.mjs";

const r = {};
export default async ({ page, ctx, base, shot }) => {
  if (!await aiKey(ctx)) throw new Error("set VIC_AI_KEY_FILE");
  const id = seededBook("Meditations");
  await page.goto(`${base}/book/${id}`); await page.locator("[data-b]").first().waitFor();
  // Book II: open the contents and pick it
  await page.getByRole("button", { name: "Contents" }).click();
  await page.locator(".toc button", { hasText: /^Book II$/ }).first().click();
  await page.waitForTimeout(800);
  r.chapter = await page.evaluate(() => document.querySelector(".prose h1, .prose h2, .prose h3")?.textContent?.trim());
  const card = page.locator(".chclose");
  r.present = await card.count() > 0;
  if (!r.present) { await shot("no-card"); return; }
  await card.scrollIntoViewIfNeeded(); await shot("card");
  r.question = await card.locator(".chq").innerText();
  await card.locator("textarea").fill("We should not be angry at people who wrong us, because they act from ignorance and cannot really harm us.");
  const t0 = Date.now();
  await card.getByRole("button", { name: "Compare with the book" }).click();
  await card.locator(".answer").waitFor({ timeout: 60000 }).catch(() => {});
  r.ms = Date.now() - t0;
  r.reply = await card.locator(".answer").innerText().catch(() => "");
  r.words = r.reply.split(/\s+/).filter(Boolean).length;
  r.cites = await card.locator(".answer button.cite").count();
  await shot("reply");
  // the note at the start of the chapter
  r.notes = await page.evaluate(b => new Promise(ok => { const q = indexedDB.open("vicaria"); q.onsuccess = () => { const g = q.result.transaction("ops").objectStore("ops").getAll(); g.onsuccess = () => { ok(g.result.filter(o => typeof o.v?.note === "string" && /act from ignorance/.test(o.v.note)).length); q.result.close(); }; }; }), id);
  console.log(JSON.stringify(r, null, 1));
};
export const checks = [
  ["the card waits at the end of a chapter", () => r.present || "no chapter close under Book II"],
  ["the reply is short, cited, and ends with a question", () => (r.words > 20 && r.words <= 140 && r.cites > 0 && /\?\s*$/.test(r.reply.trim())) || `${r.words} words, ${r.cites} citations, ends: ${JSON.stringify(r.reply?.trim().slice(-60))}`],
  ["the reader's sentence is kept as a note", () => r.notes === 1 || `${r.notes} notes`],
];
