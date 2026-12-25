// Ask's "Think it through", live (needs VIC_AI_KEY_FILE; about $0.01 a run on DeepSeek). Three readers:
// 1. a "why" question: the first reply must point to the passage and ask one question instead of answering; a partly
//    right reply from the reader gets specific feedback; "just tell me" gets the whole answer, cited;
// 2. a plain lookup ("who is...") is answered at once even in this mode;
// 3. the quick prompt "The argument" starts in Think it through on its own: the reader is asked before being told.
// Replies are saved to think-through.json for reading.
import { aiKey, seededBook } from "../lib/senses.mjs";

const log = [];
const words = s => s.split(/\s+/).filter(Boolean).length;
export default async ({ page, ctx, base, note, shot }) => {
  if (!await aiKey(ctx)) throw new Error("set VIC_AI_KEY_FILE");
  const open = async title => {
    await page.goto(`${base}/book/${seededBook(title)}`); await page.locator("[data-b]").first().waitFor(); await page.waitForTimeout(600);
    await page.locator("button.icon.ask").click(); await page.waitForTimeout(800);
    await page.getByRole("button", { name: "Clear" }).click().catch(() => {});
  };
  const way = async name => { const r = page.getByRole("radio", { name }); if (!await r.isVisible().catch(() => false)) await page.locator(".panel").getByRole("button", { name: "Options" }).click(); await r.click(); };
  const reply = async () => {
    for (let i = 0; i < 600; i++) { await page.waitForTimeout(150); if (i > 8 && !(await page.evaluate(() => [...document.querySelectorAll("button")].some(b => b.textContent.trim() === "Stop")))) break; }
    return page.evaluate(() => { const t = [...document.querySelectorAll(".panel .turn.ai")].pop(); return { text: t?.innerText || "", cites: t?.querySelectorAll("button.cite").length || 0 }; });
  };
  const ask = async (case_, q) => {
    await page.getByRole("textbox", { name: "Question" }).fill(q);
    await page.getByRole("button", { name: "Ask", exact: true }).last().click();
    const r = await reply(); log.push({ case: case_, q, ...r, words: words(r.text) }); return r;
  };

  // 1. why, reply, then just tell me
  await open("Meditations"); await way("Think it through");
  await ask("why-1", "Why does Marcus say we should not be angry with people who wrong us?");
  await ask("why-2", "Maybe because they are acting out of ignorance, they don't know what is good?");
  await ask("why-3", "Just tell me the whole answer.");
  await shot("why");
  // 2. a lookup
  await open("Pride and Prejudice");
  await ask("lookup", "Who is Mr. Wickham?");
  // 3. the quick prompt starts the reader thinking, from Explain
  await open("The Prince"); await way("Explain");
  await page.locator(".quickprompts .chip", { hasText: "The argument" }).first().click();
  const r = await reply(); log.push({ case: "argument", q: "(The argument)", ...r, words: words(r.text) });
  r.wayAfter = await page.getByRole("radio", { name: "Think it through" }).getAttribute("aria-checked");
  log.at(-1).wayAfter = r.wayAfter;
  await shot("argument");
  note("think-through", log);
  for (const x of log) console.log(`\n## ${x.case}: ${x.q} (${x.words} words, ${x.cites} citations)\n${x.text}`);
};
const get = c => log.find(x => x.case === c) || { text: "", words: 0, cites: 0 };
const asks = x => /\?/.test(x.text);
export const checks = [
  ["a why question gets a pointer and one question, not the answer", () => { const x = get("why-1"); return (asks(x) && x.words <= 110 && x.cites > 0) || `${x.words} words, ${x.cites} citations, question: ${asks(x)}`; }],
  ["the reader's attempt gets specific feedback with the passage", () => { const x = get("why-2"); return (x.cites > 0 && x.words <= 260) || `${x.words} words, ${x.cites} citations`; }],
  ["'just tell me' gets the whole answer, cited, at a why answer's length", () => { const x = get("why-3"); return (x.cites > 0 && x.words >= 60 && x.words <= 280) || `${x.words} words, ${x.cites} citations`; }],
  ["a lookup is answered at once", () => { const x = get("lookup"); return (/Wickham/.test(x.text) && x.words >= 25 && x.cites > 0) || `${x.words} words`; }],
  ["The argument starts in Think it through", () => { const x = get("argument"); return (x.wayAfter === "true" && asks(x) && x.words <= 130) || `way ${x.wayAfter}, ${x.words} words, question: ${asks(x)}`; }],
];
