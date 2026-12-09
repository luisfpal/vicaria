// Every view a reader can reach, one screenshot each, with the words on screen and whether anything spills sideways:
// the top-level pages and Settings' sub-pages, then inside a book every panel and popover (contents, search, marks,
// text, Ask with its four tabs, the selection toolbar, look up, a note, a mark, a footnote, translation, the listen
// bar, read along, the chapter close), then Wiser's lesson and the share sheet. Seeded profile. Run it at --phone and
// --desktop, --dark and light; look at every picture.
import { voiceTap, seededBook } from "../lib/senses.mjs";

const rows = [];
let bar = null, sayWord = null;
export default async ({ page, ctx, base, shot, words, note }) => {
  await voiceTap(ctx, { paceMs: 2500 });
  const snap = async (name, sel = "body") => {
    await page.waitForTimeout(500);
    await shot(name);
    const m = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth > innerWidth + 1, height: document.documentElement.scrollHeight }));
    rows.push({ name, words: await words(sel).catch(() => 0), ...m });
  };
  const tryDo = async (name, f) => { try { await f(); } catch (e) { rows.push({ name, error: String(e.message).split("\n")[0].slice(0, 160) }); } };
  const pages = [["library", "/"], ["ideas-list", "/ideas"], ["places", "/places"], ["discover", "/discover"], ["settings", "/settings"],
    ["settings-models", "/settings#models"], ["settings-skills", "/settings#skills"], ["settings-ai", "/settings#ai"], ["wiser-today", "/wiser"],
    ["wiser-thoughts", "/wiser/thoughts"], ["wiser-lessons", "/wiser/lessons"], ["privacy", "/privacy"]];
  for (const [name, path] of pages) await tryDo(name, async () => { await page.goto(base + path); await page.waitForTimeout(1300); await snap(name, "main"); });
  await tryDo("ideas-graph", async () => { await page.goto(base + "/ideas"); await page.waitForTimeout(800); await page.getByRole("tab", { name: "Graph" }).click(); await page.waitForTimeout(3500); await snap("ideas-graph", "main"); });
  await tryDo("settings-appearance", async () => { await page.goto(base + "/settings"); await page.waitForTimeout(800); await page.getByRole("button", { name: /Appearance/ }).first().click(); await snap("settings-appearance", "main"); });
  await tryDo("lesson", async () => { await page.goto(base + "/wiser/lessons"); await page.waitForTimeout(1000); await page.locator(".lessons a").first().click(); await page.waitForTimeout(1200); await snap("lesson", "main"); });
  await tryDo("book-menu", async () => { await page.goto(base + "/"); await page.waitForTimeout(1000); await page.locator(".card-more").first().click(); await snap("book-menu"); await page.keyboard.press("Escape"); });

  // inside a book
  const book = seededBook("Meditations");
  const open = async () => { await page.goto(`${base}/book/${book}`); await page.locator("[data-b]").first().waitFor(); await page.waitForTimeout(600); };
  const panel = async (label, name) => tryDo(name, async () => { await open(); await page.getByRole("button", { name: label, exact: true }).first().click(); await page.waitForTimeout(900); await snap(name, ".panel"); });
  await tryDo("reader", async () => { await open(); await snap("reader", ".prose"); });
  await panel("Contents", "panel-contents");
  await tryDo("panel-search", async () => { await open(); await page.keyboard.press("/"); await page.locator(".search input").fill("anger"); await page.waitForTimeout(1200); await snap("panel-search", ".panel"); });
  await panel("Marks", "panel-marks");
  await panel("Text settings", "panel-text");
  await panel("Ask about this book", "panel-ask");
  for (const tab of ["Chapter card", "Book podcast"]) await tryDo(`ask-${tab}`, async () => { await open(); await page.getByRole("button", { name: "Ask about this book" }).click(); await page.waitForTimeout(700); await page.getByRole("button", { name: "More", exact: true }).click(); await page.getByRole("radio", { name: tab }).click(); await page.waitForTimeout(1200); await snap(`ask-${tab.toLowerCase().replace(/ /g, "-")}`, ".panel"); });
  await tryDo("translate-menu", async () => { await open(); await page.getByRole("button", { name: "Translate chapter" }).click(); await snap("translate-menu"); });
  const select = async () => { const p = page.locator("p[data-b]").nth(4); await p.scrollIntoViewIfNeeded(); await p.dblclick({ position: { x: 40, y: 10 } }); await page.locator(".seltools").waitFor({ timeout: 4000 }); };
  await tryDo("selection", async () => { await open(); await select(); await snap("selection"); });
  await tryDo("lookup", async () => {
    await open(); await select(); const word = (await page.evaluate(() => getSelection().toString())).trim();
    await page.locator(".seltools button", { hasText: "Look up" }).click(); await page.locator(".lookup-sheet").waitFor({ timeout: 8000 }); await snap("lookup");
    const n = await page.evaluate(() => (window.__said || []).length);
    await page.getByRole("button", { name: "Say it aloud" }).click(); await page.waitForTimeout(1500);
    sayWord = { word, said: await page.evaluate(n => (window.__said || []).slice(n).map(x => x.text ?? x).join(" "), n) };
  });
  await tryDo("tag-row", async () => { await open(); await select(); await page.locator(".seltools button", { hasText: "Tag" }).click(); await snap("tag-row"); });
  await tryDo("note-draft", async () => { await open(); await select(); await page.locator(".seltools button", { hasText: "Note" }).click(); await snap("note-draft"); });
  await tryDo("mark-sheet", async () => { await open(); await select(); await page.locator(".seltools .sw").first().click(); await page.waitForTimeout(500); const p = page.locator("p[data-b]").nth(4); await p.click({ position: { x: 40, y: 10 } }); await page.locator(".popover.sheet").waitFor({ timeout: 4000 }); await snap("mark-sheet"); });
  await tryDo("footnote", async () => { await open(); const n = page.locator("a.nref").first(); await n.scrollIntoViewIfNeeded(); await n.click(); await page.waitForTimeout(600); await snap("footnote"); });
  await tryDo("listen-bar", async () => { await open(); await page.getByRole("button", { name: "Listen", exact: true }).first().click(); await page.waitForTimeout(5000); await snap("listen-bar"); bar = { rows: await page.evaluate(() => new Set([...document.querySelectorAll(".listenbar > button, .listenbar > .lleft")].map(e => (r => Math.round((r.top + r.height / 2) / 12))(e.getBoundingClientRect()))).size) }; });
  await tryDo("read-along", async () => { await open(); await page.getByRole("button", { name: "Listen", exact: true }).first().click(); await page.waitForTimeout(2000); await page.getByRole("button", { name: /Read the sentence aloud yourself/ }).click(); await page.waitForTimeout(2500); await snap("read-along"); });
  await tryDo("chapter-end", async () => { await open(); await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(1200); await snap("chapter-end"); });
  await tryDo("share", async () => { await page.goto(base + "/wiser"); await page.waitForTimeout(1500); await page.getByRole("button", { name: "Share" }).first().click(); await page.waitForTimeout(900); await snap("share"); });
  note("every-view", rows);
  for (const r of rows) console.log(`${r.name.padEnd(22)} ${r.error ? "ERROR " + r.error : `${String(r.words).padStart(4)} words, ${r.height} px${r.overflow ? ", OVERFLOWS sideways" : ""}`}`);
};
export const checks = [
  ["every view opens", () => !rows.some(r => r.error) || rows.filter(r => r.error).map(r => `${r.name}: ${r.error}`).join(" | ")],
  ["no view spills sideways", () => !rows.some(r => r.overflow) || rows.filter(r => r.overflow).map(r => r.name).join(", ")],
  // one row: play, back, forward, speed, read along, Save, minutes, close (a voice download adds a line above)
  ["Look up says the word aloud", () => !sayWord || (sayWord.word && sayWord.said.includes(sayWord.word)) || JSON.stringify(sayWord)],
  ["the listen bar's controls are one row", () => !bar || bar.rows === 1 || `${bar.rows} rows`],
];
