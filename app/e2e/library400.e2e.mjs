// The library after a year: 400 books on a phone. Covers alone made a page of 37,345 px. Past 60 books the library
// is rows (each at least 44 px, a thumb's target), the switch to covers is kept on this device, and sorted by title
// or author a rail of letters puts the first book under any letter on screen in one tap.
import { chromium } from "./engine.mjs";
import { seedLibrary } from "./synth-library.mjs";
const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
const b = await chromium.launch(); let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
const ctx = await b.newContext({ viewport: { width: 390, height: 844 } }); const p = await ctx.newPage();
const errors = []; p.on("pageerror", e => errors.push(String(e)));
await p.goto(BASE + "/");
await p.waitForFunction(() => performance.getEntriesByName("vic:library").length > 0, null, { timeout: 15000 });
await seedLibrary(p, 400);
await p.goto(BASE + "/"); await p.locator(".shelf").waitFor();
const height = () => p.evaluate(() => document.scrollingElement.scrollHeight);

if (!await p.locator(".shelf.rows").count()) fail("400 books are not shown as rows");
const rowsH = await height();
if (rowsH >= 20000) fail(`rows make a page of ${rowsH} px (under 20,000 wanted)`);
const short = await p.evaluate(() => [...document.querySelectorAll(".shelf.rows .book-card")].slice(0, 40).filter(e => e.getBoundingClientRect().height < 44).length);
if (short) fail(`${short} rows are shorter than 44 px`);

// the switch: covers, kept after a reload, and back
await p.getByRole("button", { name: "Show covers" }).click();
if (await p.locator(".shelf.rows").count()) fail("the switch did not show covers");
const coversH = await height();
await p.reload(); await p.locator(".shelf").waitFor();
if (await p.locator(".shelf.rows").count()) fail("the choice of covers was not kept on this device");
await p.getByRole("button", { name: "Show as a list" }).click();

// the rail: only when sorted by title or author; a letter brings its first book on screen
if (await p.locator(".rail").count()) fail("a rail is shown while sorted by most recent");
await p.getByLabel("Sort").selectOption("title");
const letters = await p.locator(".rail button").allTextContents();
if (letters.length < 5) fail(`the rail has ${letters.length} letters`);
for (const L of [letters[letters.length - 1], letters[Math.floor(letters.length / 2)]]) {
  await p.locator(".rail button", { hasText: new RegExp(`^${L}$`) }).click();
  await p.waitForTimeout(400);
  const seen = await p.evaluate(L => {
    const first = [...document.querySelectorAll(".shelf .book-card .t")].find(e => e.textContent.replace(/^(The|A|An) /, "")[0].toUpperCase() === L);
    const r = first?.getBoundingClientRect();
    return r ? { top: Math.round(r.top), title: first.textContent } : null;
  }, L);
  if (!seen || seen.top < 0 || seen.top > 844) fail(`tapping ${L} did not bring its first book on screen (${JSON.stringify(seen)})`);
}
await p.getByLabel("Sort").selectOption("recent");
if (errors.length) fail(`page errors: ${errors.join("; ")}`);
console.log(`400 books on a phone: rows ${rowsH} px, covers ${coversH} px, ${letters.length} letters in the rail`);
await b.close();
if (failed) { console.error(`failures (${failed})`); process.exit(1); }
console.log("library400 e2e passed");
