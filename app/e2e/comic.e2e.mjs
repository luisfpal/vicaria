// A comic: every page is one picture, laid out by its maker. On a phone its words are too small to read, and nothing could
// make them larger: the page stood in a frame that swallowed every touch. A page with words of its own stays in its frame.
import { chromium } from "playwright";
import { zipSync, strToU8 } from "fflate";
const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
const b = await chromium.launch();
let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
const page = body => strToU8(`<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>p</title><meta name="viewport" content="width=800, height=1200"/><style>body{margin:0} img{width:800px;height:1200px}</style></head><body>${body}</body></html>`);
const art = (a, b2) => strToU8(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 1200" width="800" height="1200"><rect width="800" height="1200" fill="${a}"/><circle cx="400" cy="600" r="250" fill="${b2}"/></svg>`);
const comic = turn => Buffer.from(zipSync({
  mimetype: strToU8("application/epub+zip"),
  "META-INF/container.xml": strToU8(`<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="O/c.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`),
  "O/c.opf": strToU8(`<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">urn:test:comic</dc:identifier><dc:title>A Small Comic</dc:title><dc:creator>Nobody</dc:creator><dc:language>en</dc:language><meta property="rendition:layout">pre-paginated</meta></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/><item id="p" href="one.svg" media-type="image/svg+xml"/><item id="q" href="two.svg" media-type="image/svg+xml"/></manifest><spine${turn}><itemref idref="a"/><itemref idref="b"/></spine></package>`),
  "O/a.xhtml": page(`<div><img src="one.svg" alt="A red page"/></div>`), "O/b.xhtml": page(`<img src="two.svg" alt=""/><p>Words set over the picture by its maker.</p>`),
  "O/one.svg": art("#c0392b", "#f1c40f"), "O/two.svg": art("#2c3e50", "#ecf0f1"),
}, { level: 0 }));
// a manga is read from right to left: its pages were shifted out of the screen, and it was blank
for (const [label, viewport, turn] of [["phone", { width: 390, height: 844 }, ""], ["desktop", { width: 1280, height: 860 }, ""], ["manga", { width: 390, height: 844 }, ' page-progression-direction="rtl"']]) {
  const ctx = await b.newContext({ viewport, hasTouch: viewport.width < 500, serviceWorkers: "block" }), p = await ctx.newPage(), errors = []; p.on("pageerror", e => errors.push(String(e)));
  await p.goto(BASE + "/"); await p.locator('.lib-tools input[type="file"]').setInputFiles({ name: "comic.epub", mimeType: "application/epub+zip", buffer: comic(turn) });
  await p.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 30000 }); const id = p.url().match(/\/book\/([0-9a-f]{16})/)[1];
  await p.locator(".fixed-page").waitFor(); await p.waitForTimeout(400);
  const wrap = await p.locator(".fixed-wrap").boundingBox(), it = await p.locator(".fixed-page").boundingBox();
  if (Math.abs(it.width / it.height - 800 / 1200) > 0.01 || Math.abs(it.width - wrap.width) > 1 || Math.abs(it.x - wrap.x) > 1 || Math.abs(it.y - wrap.y) > 1 || it.x < 0 || it.x + it.width > viewport.width) fail(`${label}: the page is ${JSON.stringify(it)} in ${JSON.stringify(wrap)}`);
  await p.mouse.click(it.x + it.width / 2, it.y + it.height / 2);
  if (!await p.locator(".picview img").waitFor({ timeout: 3000 }).then(() => true).catch(() => false)) fail(`${label}: a tap on the page of a comic does nothing`);
  else {
    await p.waitForTimeout(400); const v = await p.locator(".pv-it").boundingBox(); await p.mouse.move(v.x + v.width / 2, v.y + v.height / 2); await p.mouse.wheel(0, -600); await p.waitForTimeout(100);
    const z = +await p.locator(".pv-stage").getAttribute("data-zoom"); if (!(z > 2)) fail(`${label}: it did not become larger: ${z}`);
    await p.keyboard.press("Escape"); await p.locator(".picview").waitFor({ state: "detached", timeout: 3000 }).catch(() => fail(`${label}: Escape did not put it away`));
  }
  await p.goto(`${BASE}/book/${id}?s=1&b=0`); await p.locator("iframe.fixed-page").waitFor({ timeout: 5000 }).catch(() => fail(`${label}: a page with words is not in its frame`));
  if (!/Words set over/.test(await p.frameLocator("iframe.fixed-page").locator("p").innerText().catch(() => ""))) fail(`${label}: the words of a page are gone`);
  await p.waitForTimeout(600); await p.goto(BASE + "/"); await p.locator(".book-card").first().waitFor(); await p.waitForTimeout(300);
  const far = await p.evaluate(i => JSON.parse(localStorage.getItem("vic:progress") || "{}")[i], id); if (!(far > 0.4)) fail(`${label}: on the last of two pages the library says ${far}`);
  if (errors.length) fail(`${label}: page errors: ${errors.join(" | ")}`);
  await ctx.close();
}
await b.close();
console.log(failed ? "comic e2e FAILED" : "comic e2e passed"); process.exit(failed ? 1 : 0);
