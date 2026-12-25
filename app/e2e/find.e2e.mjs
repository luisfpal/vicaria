// End to end: a word is searched in the whole book, as in a PDF reader. Every occurrence is counted (the count stopped at
// 200), each chapter says how many it has, and a small bar goes on to the next one across chapters with the word marked.
import { chromium } from "./engine.mjs";
const BASE = (process.argv[2] || "http://127.0.0.1:47812/vicaria/next").replace(/\/$/, ""), SHOTS = process.argv[3];
let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
const b = await chromium.launch();
for (const [w, h] of [[390, 844], [1180, 820]]) {
  const p = await (await b.newContext({ viewport: { width: w, height: h }, colorScheme: "dark" })).newPage(), errors = []; p.on("pageerror", e => errors.push(String(e)));
  await p.goto(BASE + "/"); await p.getByRole("button", { name: /Meditations/ }).click(); await p.locator(".prose p").first().waitFor({ timeout: 30000 }); await p.waitForTimeout(1500);
  const shot = n => SHOTS && p.screenshot({ path: `${SHOTS}/find-${w}-${n}.png` });
  if (w < 700) { // from the menu the field takes the keyboard at once: the menu, closing, took it back
    await p.locator(".rbar button[aria-haspopup]").last().click(); await p.getByRole("button", { name: "Search in this book" }).click(); await p.locator(".search input").waitFor(); await p.waitForTimeout(700);
    if (!await p.evaluate(() => document.activeElement?.matches(".search input"))) fail("the search field opens without the keyboard"); await p.keyboard.press("Escape"); await p.locator(".search").waitFor({ state: "detached" });
  }
  await p.keyboard.press("Control+f"); const box = p.locator(".search input"); await box.waitFor();
  const count = async q => { await box.fill(q); await p.waitForTimeout(900); return parseInt((await p.locator(".search [role=status]").textContent()).replace(/\D/g, "")); };
  // counted by hand from the text the book was stored with, whole words' beginnings, in every chapter
  const real = q => p.evaluate(q => new Promise(ok => { const r = indexedDB.open("vicaria"); r.onsuccess = () => { const g = r.result.transaction("sections").objectStore("sections").getAll(); g.onsuccess = () => { let n = 0; const secs = new Set(); for (const s of g.result) for (const t of s.blocks) { const k = (t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").replace(/[\u2018\u2019]/g, "'").toLowerCase().match(new RegExp(`(?<![\\p{L}\\p{N}])${q}`, "gu")) ?? []).length; n += k; if (k) secs.add(s.idx); } ok([n, secs.size]); }; }; }), q);
  const [most] = await real("the"); if (await count("the") !== most || most < 1000) fail(`"the" stands ${most} times and the panel says ${await count("the")}`);
  const [n, chapters] = await real("fortune"), said = await count("fortune"); if (said !== n || chapters < 4) fail(`"fortune" stands ${n} times in ${chapters} chapters and the panel says ${said}`);
  const per = await p.locator(".hits-in b").allTextContents(); if (per.reduce((a, x) => a + +x, 0) !== n) fail(`the chapters' numbers (${per}) do not add up to ${n}`);
  await shot("list"); await p.locator(".hits .link").first().click();
  const marked = () => p.waitForFunction(() => { const r = [...(CSS.highlights.get("find-hit") ?? [])][0], q = r?.getBoundingClientRect(); return r && r.startContainer.isConnected && /^fortune$/i.test(r.toString()) && q.top > 60 && q.bottom < document.querySelector(".finder").getBoundingClientRect().top && location.search; }, null, { timeout: 6000 }).then(x => x.jsonValue(), () => null);
  const seen = new Set();
  for (let i = 1; i <= n; i++) {
    const at = await marked(); if (!at) { fail(`${i} of ${n}: the word is not marked on the screen (${await p.evaluate(() => location.search)})`); break; }
    seen.add(/s=(\d+)/.exec(at)[1]); const says = await p.locator(".finder-at span").textContent(); if (says !== `${i} of ${n}`) fail(`the bar says "${says}", not ${i} of ${n}`);
    if (i === 2) await shot("bar"); await p.evaluate(() => CSS.highlights.delete("find-hit")); await p.getByRole("button", { name: "Next result" }).click();
  }
  if (seen.size !== chapters) fail(`the next result went through ${seen.size} chapters of ${chapters}`);
  if (await marked() && await p.locator(".finder-at span").textContent() !== `1 of ${n}`) fail("after the last one it does not begin again");
  await p.getByRole("button", { name: "Previous result" }).click(); if (await p.locator(".finder-at span").textContent() !== `${n} of ${n}`) fail("back from the first is not the last");
  await p.locator(".finder-at").click(); await box.waitFor(); if (await box.inputValue() !== "fortune") fail("the list does not open again from the bar");
  await p.keyboard.press("Escape"); await p.locator(".search").waitFor({ state: "detached" }); await p.waitForTimeout(300); await p.keyboard.press("Escape"); if (await p.locator(".finder").count()) fail("Escape does not close the bar");
  if (errors.length) fail(errors.join(" | "));
}
await b.close(); console.log(failed ? `find: ${failed} failure(s)` : "find: ok"); process.exit(failed ? 1 : 0);
