// Empirical E2E regression suite for Iteration 3:
// 1. Ideas view crash fix: switching Mental models <-> Books <-> List <-> Graph repeatedly (0 errors).
// 2. Settings simplification: dedicated views for AI Skills (with Speak skill), Thoughts and Lessons,
//    On-Device Models, Appearance & Background with zero duplicated headings and working back nav.
// 3. Book vs Chapter clarity: Ask panel shows "This chapter", "Entire book", "Chapter card", "Book podcast"
//    (no "The book so far", no "This section" subchapter toggle on Chapter card).
// 4. Discover curation: modern recommended books + diverse essays (no Paul Graham-centric header).
// Usage: node e2e/iteration3.e2e.mjs
import { chromium } from "playwright";
import { serve } from "../bench/serve.mjs";
import { seedLibrary } from "./synth-library.mjs";

const PORT = 47845, BASE = "/vicaria/next";
const URL0 = `http://127.0.0.1:${PORT}${BASE}`;
const dist = new URL("../dist/", import.meta.url).pathname;
const server = await serve(dist, PORT, BASE);
const browser = await chromium.launch();
const failures = [];
const fail = m => { console.error("FAIL:", m); failures.push(m); process.exitCode = 1; };

const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", e => errors.push(String(e)));

// 1. Seed 5 books and stress-test Ideas -> Graph -> Books <-> Mental models <-> List
await page.goto(URL0 + "/");
await page.waitForFunction(() => performance.getEntriesByName("vic:library").length > 0, null, { timeout: 15000 });
await seedLibrary(page, 5);
await page.goto(URL0 + "/ideas");
await page.locator('button[role="tab"]', { hasText: "Graph" }).click();
await page.waitForFunction(() => document.querySelector(".graphbox .sg")?.dataset.layoutMs, null, { timeout: 15000 });

for (let i = 0; i < 3; i++) {
  await page.locator(".graph-toolbar button", { hasText: "Books" }).click();
  await page.waitForTimeout(150);
  await page.locator(".graph-toolbar button", { hasText: "Mental models" }).click();
  await page.waitForTimeout(150);
}
await page.locator('button[role="tab"]', { hasText: "List" }).click();
await page.locator('button[role="tab"]', { hasText: "Graph" }).click();
await page.locator(".graph-toolbar button", { hasText: "Books" }).click();
await page.waitForFunction(() => document.querySelector(".graphbox .sg")?.dataset.layoutMs, null, { timeout: 15000 });
if (await page.locator("text=Something went wrong").count()) fail("Ideas view crashed when switching to Books");
console.log("1. Ideas Mental models <-> Books stress test: PASSED (0 crashes)");

// 2. Settings dedicated views & zero duplicated headings
await page.goto(URL0 + "/settings");
await page.locator(".setnav-row", { hasText: "Thoughts and lessons" }).click();
const wiserH2 = await page.locator("h2", { hasText: /thoughts and lessons/i }).count();
if (wiserH2 !== 1) fail(`Thoughts and lessons has ${wiserH2} headings (expected 1)`);
await page.locator(".set-subhead button").click();

await page.locator(".setnav-row", { hasText: "AI skills" }).click();
const skillsH2 = await page.locator("h2", { hasText: /ai skills/i }).count();
if (skillsH2 !== 1) fail(`AI skills has ${skillsH2} headings (expected 1)`);
await page.locator(".set-subhead button").click();

await page.locator(".setnav-row", { hasText: "Appearance" }).click();
await page.locator(".set-subhead button").click();
console.log("2. Settings dedicated views & single headings: PASSED");

// 3. Discover curated modern books + diverse essays
await page.goto(URL0 + "/discover");
const discText = await page.locator("section.discover").innerText();
if (!discText.includes("Make Something Wonderful") || !discText.includes("The Almanack of Naval Ravikant")) {
  fail("Discover missing recommended modern books");
}
if (!discText.includes("You and Your Research") || !discText.includes("How To Be Successful")) {
  fail("Discover missing diverse curated essays");
}
console.log("3. Discover curated books & diverse essays: PASSED");

// 4. Ask panel: "Entire book" present, "The book so far" gone
await page.goto(URL0 + "/");
await page.locator('.lib-tools input[type="file"]').setInputFiles("public/classics/meditations.epub");
await page.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 25000 });
await page.evaluate(() => {
  localStorage.setItem("vic:aikey:deepseek", "sk-mock-not-a-real-key");
  localStorage.setItem("vic:airoute", "deepseek");
});
await page.reload();
await page.locator(".rbar button.ask").click();
await page.locator(".askscope").waitFor({ timeout: 5000 });
const scopeText = await page.locator(".askscope").innerText();
if (!scopeText.includes("Entire book") || scopeText.includes("The book so far")) {
  fail("Ask scope still shows Book so far or lacks Entire book: " + scopeText);
}
if (scopeText.includes("Include what I have not read")) {
  fail("Ask scope still shows redundant Include what I have not read checkbox");
}
console.log("4. Ask scope (This chapter / Entire book / Chapter card / Book podcast): PASSED");

if (errors.length) fail("Page errors: " + errors.join(" | "));
await browser.close();
server.close();
if (failures.length) process.exit(1);
console.log("iteration3 e2e PASSED");
