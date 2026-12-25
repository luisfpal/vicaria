// Reading progress on the library card: none before reading, a bar that matches where the reader stopped after.
import { chromium } from "playwright";
import { zipSync, strToU8 } from "fflate";
const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
const b = await chromium.launch();
let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
for (const [label, viewport] of [["desktop", { width: 1280, height: 860 }], ["phone", { width: 390, height: 844 }]]) {
  const ctx = await b.newContext({ viewport, hasTouch: label === "phone" });
  const p = await ctx.newPage();
  const errors = []; p.on("pageerror", e => errors.push(String(e)));
  await p.goto(BASE + "/");
  await p.locator('.lib-tools input[type="file"]').setInputFiles("public/classics/meditations.epub");
  await p.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 30000 });
  const id = p.url().match(/\/book\/([0-9a-f]{16})/)?.[1];
  await p.goto(BASE + "/");
  await p.locator(".book-card").first().waitFor();
  if (await p.locator(".book-card .prog").count()) fail(`${label}: a bar before any reading`);
  await p.goto(`${BASE}/book/${id}?s=4&b=0`); await p.locator(".prose [data-b]").first().waitFor();
  await p.waitForFunction(() => !!localStorage.getItem("vic:progress"), null, { timeout: 5000 }).catch(() => fail(`${label}: progress not stored`));
  await p.goto(BASE + "/"); await p.locator(".book-card").first().waitFor();
  const bar = p.locator(".book-card .prog").first();
  if (!await bar.count()) fail(`${label}: no bar after reading`);
  else {
    const w = await bar.locator("i").evaluate(e => e.getBoundingClientRect().width / e.parentElement.getBoundingClientRect().width), stored = await p.evaluate(i => JSON.parse(localStorage.getItem("vic:progress"))[i], id);
    if (Math.abs(w - stored) > 0.02) fail(`${label}: bar ${w} but stored ${stored}`);
    if (!/^\d+% read$/.test(await bar.getAttribute("aria-label"))) fail(`${label}: label ${await bar.getAttribute("aria-label")}`);
    console.log(`${label}: bar at ${Math.round(w * 100)}%`);
  }
  // a paragraph longer than the screen: coming back, and loading the page again, return to the line, not to its start
  await p.goto(`${BASE}/book/${id}?s=1&b=0`); await p.locator(".prose [data-b]").first().waitFor(); await p.waitForTimeout(500);
  const long = await p.evaluate(() => { const e = [...document.querySelectorAll(".prose [data-b]")].sort((a, b) => b.offsetHeight - a.offsetHeight)[0]; const r = e.getBoundingClientRect(); scrollBy(0, r.top + r.height * 0.6 - 90); return +e.dataset.b; });
  const top = () => p.evaluate(b => Math.round(document.querySelector(`.prose [data-b="${b}"]`)?.getBoundingClientRect().top ?? 9999), long);
  await p.waitForTimeout(700); const was = await top();
  await p.locator(`a.icon[href$="/"]`).first().click(); await p.locator(".book-card").first().click();
  await p.locator(`.prose [data-b="${long}"]`).waitFor(); await p.waitForTimeout(700);
  if (Math.abs(await top() - was) > 30) fail(`${label}: back in the book, the line moved ${await top() - was} px`);
  await p.reload(); await p.locator(`.prose [data-b="${long}"]`).waitFor(); await p.waitForTimeout(700);
  if (Math.abs(await top() - was) > 30) fail(`${label}: loaded again, the line moved ${await top() - was} px`);
  // opening a paragraph and leaving again keeps that paragraph: the one before it, hidden behind the bar, was taken for the
  // place, so a book went up by a paragraph each time another device opened it
  if (label === "phone") await p.addInitScript(() => { window.VicariaInsets = { get: () => "50,48,0,0" }; });
  for (const at of [7, 12]) {
    await p.goto(`${BASE}/book/${id}?s=4&b=${at}`); await p.locator(`.prose [data-b="${at}"]`).waitFor(); await p.waitForTimeout(2800);
    const kept = await p.evaluate(i => new Promise(ok => { const r = indexedDB.open("vicaria"); r.onsuccess = () => { r.result.transaction("ops").objectStore("ops").getAll().onsuccess = e => ok(e.target.result.filter(o => o.k === "pos" && o.v.book === i).sort((a, b) => b.t - a.t)[0]?.v.block); }; }), id);
    if (kept !== at) fail(`${label}: opened at paragraph ${at}, remembered ${kept}`);
  }
  if (errors.length) fail(`${label}: page errors ${errors.join("; ")}`);
  await ctx.close();
}
// a book written top to bottom, right to left: it opens at the beginning of its chapter and keeps its place. Its page was
// as wide as the whole chapter, so nothing scrolled: only the chapter's last lines could ever be read (until 1.4.0)
{
  const chapter = n => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="ja"><head><title>${n}</title><link rel="stylesheet" href="s.css"/></head><body><h1>第${n}章</h1>${Array.from({ length: 60 }, (_, i) => `<p>${n}の${i}。山路を登りながら、こう考えた。智に働けば角が立つ。情に棹させば流される。意地を通せば窮屈だ。とかくに人の世は住みにくい。</p>`).join("")}</body></html>`;
  const files = { mimetype: "application/epub+zip", "META-INF/container.xml": '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="c.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    "c.opf": '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">v1</dc:identifier><dc:title>草枕</dc:title><dc:language>ja</dc:language></metadata><manifest><item id="s" href="s.css" media-type="text/css"/><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine page-progression-direction="rtl"><itemref idref="a"/><itemref idref="b"/></spine></package>',
    "s.css": "html { writing-mode: vertical-rl }", "a.xhtml": chapter(1), "b.xhtml": chapter(2) };
  const epub = Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])), { level: 0 }));
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true }), p = await ctx.newPage();
  await p.goto(BASE + "/"); await p.locator('.lib-tools input[type="file"]').setInputFiles({ name: "kusamakura.epub", mimeType: "application/epub+zip", buffer: epub });
  await p.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 30000 }); await p.locator(".prose [data-b]").first().waitFor();
  const seen = () => p.evaluate(() => [...document.querySelectorAll(".prose [data-b]")].find(x => { const r = x.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })?.textContent.slice(0, 6) ?? "nothing");
  if (!/^第1章/.test(await seen())) fail(`top to bottom: opens at "${await seen()}"`);
  await p.waitForTimeout(400); await p.evaluate(() => { document.querySelector(".prose").scrollLeft = -1500; }); await p.waitForTimeout(400);
  const there = await seen(); if (!/^1の[1-3]\d/.test(there)) fail(`top to bottom: moved to "${there}"`);
  for (let i = 0; i < 2; i++) { await p.reload(); await p.locator(".prose [data-b]").first().waitFor(); await p.waitForTimeout(500); if (await seen() !== there) fail(`top to bottom: left at "${there}", came back at "${await seen()}"`); }
  await p.locator(".chapnav-next").click(); await p.waitForURL(/s=1/); await p.waitForTimeout(400);
  if (!/^第2章/.test(await seen())) fail(`top to bottom: the next chapter opens at "${await seen()}"`);
  await ctx.close();
}
await b.close();
if (failed) { console.error(`failures (${failed})`); process.exit(1); }
console.log("progress e2e passed");
