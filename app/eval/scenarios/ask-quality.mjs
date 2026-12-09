// Ask, judged by a reader who has not read the book (live: needs VIC_AI_KEY_FILE; about $0.01 a run on DeepSeek).
// Real questions through the real panel; answers saved to ask-quality.json for a judge (eval/ears is not needed):
// read them, or score them with the rubric below. Rubric (each 0-2): answers the question in the first sentence;
// every person, place and term is introduced the first time (who/what, in a few words); stands alone for someone who
// never read the book; every claim carries a valid citation; length fits the question; plain words.
import { aiKey, seededBook } from "../lib/senses.mjs";
const CASES = [
  ["Pride and Prejudice", "Who is Mr. Wickham and why does he matter?"],
  ["Meditations", "What is the core idea of this book, for someone who never read it?"],
  ["The Prince", "What is the main argument of this chapter?"],
  ["The Tail End", "Explain the main idea simply."],
];
const answers = [];
export default async ({ page, ctx, base, note, shot }) => {
  if (!await aiKey(ctx)) throw new Error("set VIC_AI_KEY_FILE");
  for (const [title, q] of CASES) {
    const id = seededBook(title);
    await page.goto(`${base}/book/${id}`); await page.locator("[data-b]").first().waitFor(); await page.waitForTimeout(600);
    await page.locator("button.icon.ask").click(); await page.waitForTimeout(800);
    await page.getByRole("button", { name: "Clear" }).click().catch(() => {});
    await page.getByRole("textbox", { name: "Question" }).fill(q);
    const t0 = Date.now(); await page.getByRole("button", { name: "Ask", exact: true }).last().click();
    for (let i = 0; i < 600; i++) { await page.waitForTimeout(150); if (i > 8 && !(await page.evaluate(() => [...document.querySelectorAll("button")].some(b => b.textContent.trim() === "Stop")))) break; }
    await page.locator(".panel .turn.ai").last().scrollIntoViewIfNeeded().catch(() => {});
    const text = await page.evaluate(() => [...document.querySelectorAll(".panel .turn.ai")].pop()?.innerText || "");
    answers.push({ id, q, ms: Date.now() - t0, words: text.split(/\s+/).length, text });
    await shot("ask-" + answers.length);
  }
  note("ask-quality", answers);
  for (const a of answers) console.log(`\n## ${a.q} (${a.ms} ms, ${a.words} words)\n${a.text}`);
};
