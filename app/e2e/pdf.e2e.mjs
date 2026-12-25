// End to end: add a PDF from the library, read it as printed pages, the invisible words line up with the ink,
// highlight on a page and find it again after a reload, jump by the outline, keep the place, search it, dark pages,
// and a scanned PDF (pictures only). PDF.js is not downloaded before a PDF is added. Desktop and phone, screenshots.
// Usage: node e2e/pdf.e2e.mjs [baseUrl] [shotsDir]
import { chromium, option, tool } from "./engine.mjs";
import { mkdirSync } from "node:fs";
import { waitDrawn } from "./drawn.mjs";
import { line, pdfOf } from "../tests/pdf-of.ts";
const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
const SHOTS = process.argv[3] || ""; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const FX = new URL("../tests/fixtures/", import.meta.url).pathname;
const failures = [];
const fail = m => { console.error("FAIL " + m); failures.push(m); process.exitCode = 1; };
// the last line names every failure, so a log cut to its tail still says what went wrong
process.on("exit", () => { if (failures.length) console.error(`failures (${failures.length}): ${failures.join(" || ")}`); });
const b = await chromium.launch();

async function add(p, file) {
  await p.goto(BASE + "/"); await p.locator('input[type="file"][accept*="pdf"]').first().waitFor({ state: "attached" });
  await p.locator('input[type="file"][accept*="pdf"]').first().setInputFiles(typeof file === "string" ? FX + file : file);
  await p.waitForURL(/\/book\//, { timeout: 30000 });
  await p.locator(".pdfpage").first().waitFor({ timeout: 15000 });
  return p.url().match(/\/book\/([^/?]+)/)[1];
}
// share of dark pixels of the drawn page under a word's box: the word's invisible copy sits on its ink
const inkUnder = (p, sel) => p.evaluate(sel => {
  const s = document.querySelector(sel); const pg = s.closest(".pdfpage"); const c = pg.querySelector("canvas");
  const pr = pg.getBoundingClientRect(), r = s.getBoundingClientRect(), k = c.width / pr.width;
  const x = Math.max(0, Math.round((r.left - pr.left) * k)), y = Math.max(0, Math.round((r.top - pr.top) * k));
  const w = Math.max(1, Math.round(r.width * k)), h = Math.max(1, Math.round(r.height * k));
  const d = c.getContext("2d").getImageData(x, y, w, h).data; let dark = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 384) dark++;
  return dark / (d.length / 4);
}, sel);

// one finger drawn over the screen, and two moving apart around a point (Chromium: as the system sends them; elsewhere
// as events made by hand, which scroll nothing by themselves: the page is moved with the finger)
const touches = async (p, frames) => {
  const cdp = await p.context().newCDPSession(p).catch(() => null);
  for (const [i, pts] of [...frames, []].entries()) {
    const type = !pts.length ? "touchEnd" : i === 0 ? "touchStart" : "touchMove";
    if (cdp) await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    else await p.evaluate(([type, pts, first, moved]) => {
      const el = window.__under ??= document.elementFromPoint(...first), touch = ([clientX, clientY], identifier) => ({ clientX, clientY, identifier, target: el });
      el.dispatchEvent(Object.assign(new Event(type.toLowerCase(), { bubbles: true, cancelable: true }), { touches: pts.map(touch), changedTouches: (pts.length ? pts : [first]).map(touch) }));
      if (moved) el.closest(".prose")?.scrollBy(-moved, 0);
      if (!pts.length) delete window.__under;
    }, [type, pts, frames[0][0], pts.length === 1 && i ? pts[0][0] - frames[i - 1][0][0] : 0]);
    await p.waitForTimeout(12);
  }
};
const steps = [0, .15, .3, .45, .6, .75, .9, 1];
const drag = (p, a, b) => touches(p, steps.map(k => [[a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]]));
const spread = (p, x, y, from, to) => touches(p, steps.map(k => { const d = (from + (to - from) * k) / 2; return [[x - d, y], [x + d, y]]; }));

for (const [label, viewport] of [["desktop", { width: 1280, height: 860 }], ["phone", { width: 390, height: 844 }]]) {
  const ctx = await b.newContext({ viewport, deviceScaleFactor: label === "phone" ? 3 : 1, hasTouch: label === "phone" });
  const p = await ctx.newPage();
  const errors = []; p.on("pageerror", e => errors.push(String(e)));
  const fetched = []; p.on("request", r => fetched.push(r.url()));
  await p.goto(BASE + "/"); await p.waitForFunction(() => performance.getEntriesByName("vic:library").length > 0, null, { timeout: 15000 }); await p.waitForTimeout(1500);
  if (fetched.some(u => /assets\/pdf/.test(u))) fail(`${label}: PDF code was downloaded before any PDF was added`);

  const t0 = Date.now();
  const id = await add(p, "ledger.pdf");
  await p.locator(".pdfpage.drawn").first().waitFor({ timeout: 15000 }).catch(() => fail(`${label}: the first page was not drawn`));
  const opened = Date.now() - t0;
  const title = await p.locator("header, .rtop").first().innerText().catch(() => "");
  if (!/Steward's Ledger/.test(title)) fail(`${label}: title not shown (${title.slice(0, 80)})`);
  // the words line up with the ink: under a word there is ink, under the same box moved into the margin there is none
  const ink = await inkUnder(p, '.pdfpage[data-page="0"] .pl span');
  if (!(ink > 0.06)) fail(`${label}: the invisible words do not sit on the printed ones (ink ${ink.toFixed(3)})`);
  const widths = await p.evaluate(() => [...document.querySelectorAll('.pdfpage[data-page="0"] .pl span')].slice(0, 30).map(s => { const pw = s.closest(".pdfpage").clientWidth; return s.getBoundingClientRect().width / (+s.dataset.w / 100 * pw); }));
  if (widths.some(r => Math.abs(r - 1) > 0.03)) fail(`${label}: words stretched to the wrong width (${widths.map(r => r.toFixed(2)).join(",")})`);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/pdf_${label}_page.png` });

  // highlight a phrase on the page
  const blk = await p.evaluate(() => +[...document.querySelectorAll(".prose [data-b]")].find(e => /paragraph 2\./.test(e.textContent)).dataset.b);
  await p.evaluate(b => {
    const el = document.querySelector(`.prose [data-b="${b}"]`); el.scrollIntoView({ block: "center" });
    const text = el.textContent, from = text.indexOf("keeps a ledger"), to = from + "keeps a ledger".length;
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n, off = 0, s, e;
    while ((n = w.nextNode())) { const L = n.data.length; if (!s && from < off + L) s = [n, from - off]; if (!e && to <= off + L) { e = [n, to - off]; break; } off += L; }
    const r = document.createRange(); r.setStart(...s); r.setEnd(...e); getSelection().removeAllRanges(); getSelection().addRange(r);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  }, blk);
  await p.locator(".seltools").waitFor({ timeout: 3000 }).catch(() => fail(`${label}: no selection tools on a PDF page`));
  await p.locator(".seltools .sw.yellow").click();
  if (!await waitDrawn(p, x => x.c === "yellow" && /keeps a ledger/.test(x.text))) fail(`${label}: highlight not drawn on the PDF page`);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/pdf_${label}_highlight.png` });
  // the printed words stay dark under a highlight (the color goes under the ink, not over it)
  {
    const box = await p.evaluate(b => { const r = window.__vicPaintedRanges?.().find(r => /keeps a ledger/.test(r.toString())); const q = (r || document.querySelector(`.prose [data-b="${b}"] mark`))?.getClientRects?.()[0] ?? r?.getBoundingClientRect(); return q && { x: q.left, y: q.top, width: q.width, height: q.height }; }, blk);
    if (!box) fail(`${label}: highlight box not found`);
    else {
      const png = await p.screenshot({ clip: box });
      {
        const min = await p.evaluate(async b64 => { const img = new Image(); img.src = "data:image/png;base64," + b64; await img.decode(); const c = new OffscreenCanvas(img.width, img.height); const x = c.getContext("2d"); x.drawImage(img, 0, 0); const d = x.getImageData(0, 0, img.width, img.height).data; let m = 765; for (let i = 0; i < d.length; i += 4) m = Math.min(m, d[i] + d[i + 1] + d[i + 2]); return m; }, png.toString("base64"));
        if (min > 270) fail(`${label}: ink washed out under the highlight (darkest ${min}/765)`);
      }
    }
  }
  if (!/Chapter One/.test(await p.locator(".rtitle .rwhere").innerText())) fail(`${label}: header names "${await p.locator(".rtitle .rwhere").innerText()}" instead of the chapter`);
  await p.reload(); await p.locator(".pdfpage").first().waitFor();
  if (!await waitDrawn(p, x => x.c === "yellow" && /keeps a ledger/.test(x.text), 6000)) fail(`${label}: highlight not found again after a reload`);

  // a larger text size zooms the pages, which then scroll sideways, drawn sharp at the new size
  {
    const w0 = await p.locator(".pdfpage").first().evaluate(e => e.clientWidth);
    await p.evaluate(() => { const k = "vic:prefs"; const v = JSON.parse(localStorage.getItem(k) || "{}"); localStorage.setItem(k, JSON.stringify({ ...v, size: 30 })); });
    await p.reload(); await p.locator(".pdfpage.drawn").first().waitFor({ timeout: 10000 });
    const z = await p.locator(".pdfpage.drawn").first().evaluate(e => ({ w: e.clientWidth, c: e.querySelector("canvas").width, sw: e.closest(".prose").scrollWidth, cw: e.closest(".prose").clientWidth }));
    if (!(z.w > w0 * 1.4)) fail(`${label}: text size did not zoom the page (${w0} -> ${z.w})`);
    if (z.c < z.w) fail(`${label}: zoomed page drawn blurry (${z.c} pixels for ${z.w})`);
    if (label === "phone" && !(z.sw > z.cw)) fail("phone: zoomed page does not scroll sideways");
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/pdf_${label}_zoom.png` });
    await p.evaluate(() => { const k = "vic:prefs"; const v = JSON.parse(localStorage.getItem(k) || "{}"); localStorage.setItem(k, JSON.stringify({ ...v, size: 19 })); });
    await p.reload(); await p.locator(".pdfpage").first().waitFor();
  }
  // as text that fits the screen: same blocks, the highlight stays, headings found, the place holds, and back
  {
    await p.locator(`.prose [data-b="${blk}"]`).evaluate(e => e.scrollIntoView({ block: "start" })); await p.evaluate(() => scrollBy(0, -70)); await p.waitForTimeout(300);
    await tool(p, "Text settings");
    await p.getByRole("radio", { name: "Text that fits the screen" }).click();
    await p.locator(".prose.pdftext p[data-b]").first().waitFor({ timeout: 3000 }).catch(() => fail(`${label}: text view not shown`));
    if (!await p.locator(".prose.pdftext h2", { hasText: "Chapter One: The Ledger" }).count()) fail(`${label}: chapter heading not found in the text view`);
    if (!await waitDrawn(p, x => x.c === "yellow" && /keeps a ledger/.test(x.text))) fail(`${label}: highlight missing in the text view`);
    const top = await p.evaluate(() => { for (const x of document.querySelectorAll(".prose [data-b]")) if (x.getBoundingClientRect().bottom > 80) return +x.dataset.b; });
    if (Math.abs(top - blk) > 1) fail(`${label}: switching to text moved from block ${blk} to ${top}`);
    await p.getByRole("button", { name: "Close" }).click();
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/pdf_${label}_text.png` });
    await tool(p, "Text settings");
    await p.getByRole("radio", { name: "Pages as printed" }).click();
    await p.locator(".pdfpage.drawn").first().waitFor({ timeout: 10000 }).catch(() => fail(`${label}: pages not back`));
    await p.getByRole("button", { name: "Close" }).click();
  }
  // the outline jumps to its chapter; the place is kept. The drawer before it was closed a moment ago, and the step back
  // in the history that closing takes comes late, as it does on a slow phone (WebKit, 2 runs of 8, 2026-12-24)
  await p.evaluate(() => { const back = history.back.bind(history); history.back = () => { delete history.back; setTimeout(back, 400); }; });
  await tool(p, "Contents"); await p.locator(".panel .ptop .icon").click();
  await tool(p, "Contents");
  await p.locator(".panel").getByText("Chapter Three: The Reckoning").click();
  await p.waitForURL(/s=2/, { timeout: 5000 }).catch(() => fail(`${label}: the outline did not open chapter three`));
  await p.waitForTimeout(700); if (!/s=2/.test(p.url())) fail(`${label}: the late step of a closed drawer undid the jump`);
  await p.locator(".pdfpage.drawn").first().waitFor({ timeout: 10000 }).catch(() => fail(`${label}: chapter three not drawn`));
  await p.evaluate(() => scrollBy(0, 500)); await p.waitForTimeout(2600);
  const before = new URL(p.url()).search;
  await p.reload(); await p.locator(".pdfpage").first().waitFor(); await p.waitForTimeout(500);
  if (new URL(p.url()).searchParams.get("s") !== "2") fail(`${label}: place not kept (${before} -> ${new URL(p.url()).search})`);

  // search finds words on a page
  await tool(p, "Search in this PDF");
  await p.locator(".panel input[type=search]").fill("frost");
  await p.locator(".panel").getByText(/before the frost/).first().waitFor({ timeout: 5000 }).catch(() => fail(`${label}: search did not find words in the PDF`));
  await p.getByRole("button", { name: "Close" }).click();

  if (label === "desktop") {
    // dark pages
    await p.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await p.waitForTimeout(200);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/pdf_desktop_dark.png` });
    await p.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    // a scan: pages drawn, nothing to select, a plain word about it in the library
    await add(p, "scan.pdf");
    await p.locator(".pdfpage.drawn").first().waitFor({ timeout: 15000 }).catch(() => fail("scan: page not drawn"));
    if (await p.locator(".pdfpage").count() !== 2) fail("scan: expected 2 pages");
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/pdf_desktop_scan.png` });
    // right to left: the words sit on their ink and the book reads right to left
    await add(p, "hebrew.pdf");
    await p.locator(".pdfpage.drawn").first().waitFor({ timeout: 15000 }).catch(() => fail("hebrew: page not drawn"));
    const inkHe = await inkUnder(p, '.pdfpage[data-page="0"] .pl[dir="rtl"] span');
    if (!(inkHe > 0.06)) fail(`hebrew: words do not sit on the printed ones (ink ${inkHe.toFixed(3)})`);
    if (await p.locator(".reader").getAttribute("dir") !== "rtl") fail("hebrew: the reader is not right to left");
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/pdf_desktop_hebrew.png` });
    // a paper as arXiv serves it: the stamp up its margin lay across the page, so a tap on the words there met the stamp
    await add(p, "paper.pdf");
    await p.locator(".pdfpage.drawn").first().waitFor({ timeout: 15000 }).catch(() => fail("paper: page not drawn"));
    if (await p.locator(".rtitle .rwhere").innerText() !== "Introduction") fail(`paper: its chapter is named "${await p.locator(".rtitle .rwhere").innerText()}"`);
    const met = await p.evaluate(() => {
      const st = [...document.querySelectorAll(".pl")].find(x => x.textContent.startsWith("arXiv")), words = [...document.querySelectorAll(".pl span")].find(x => x.textContent.startsWith("mistake they met"));
      words.scrollIntoView({ block: "center" }); const r = words.getBoundingClientRect(), s = st.getBoundingClientRect();
      return { at: document.elementFromPoint(r.left + 30, r.top + r.height / 2)?.textContent.slice(0, 40), tall: s.height > s.width * 5 };
    });
    if (!/^mistake they/.test(met.at) || !met.tall) fail(`paper: a tap on its words met "${met.at}", the stamp is ${met.tall ? "tall" : "wide"}`);
    // the library shows a PDF with its first page as the cover, a paper with a see-through figure too
    await p.goto(BASE + "/"); await p.locator("a.book-card").first().waitFor();
    const card = p.locator("a.book-card", { hasText: "Steward" });
    if (!await card.count()) fail("library: the PDF is not on the shelf");
    const paper = p.locator("a.book-card", { hasText: "Small Models that Read and See" });
    if (!await paper.count()) fail("library: the paper is not on the shelf by its title");
    else if (!await p.waitForFunction(() => [...document.querySelectorAll("a.book-card")].filter(c => /Small Models/.test(c.textContent)).some(c => c.querySelector("img")?.naturalWidth >= 300), null, { timeout: 5000 }).catch(() => null)) fail("library: the paper has no picture of its first page");
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/pdf_desktop_library.png` });
  }
  if (errors.length) fail(`${label}: page errors: ${errors.join(" | ")}`);
  console.log(`${label}: opened and drew the first page in ${opened} ms; ink under words ${ink.toFixed(2)}`);
  await ctx.close();
}
const column = (x, side, n) => Array.from({ length: 40 }, (_, i) => line(x, 730 - i * 12 - Math.floor(i / 10) * 14, [10, `${side} ${n}.${i} is one line of column ${"abcdefghijklmnopqrstuvwx"[n].repeat(3)}, as long as a paper's.`]));
const columns = { name: "columns.pdf", mimeType: "application/pdf", buffer: Buffer.from(pdfOf(Array.from({ length: 24 }, (_, n) => [...column(54, "Left", n), ...column(318, "Right", n)]))) };
// A two-column paper on a phone: at the width of the screen its type is 6 px high, and two fingers did nothing in
// Android's WebView. Two taps on a column bring it to the width of the screen, two fingers make the page any size, the
// words stay sharp and the voice is followed sideways; or the paper is read as text, offered once.
{
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
  await ctx.addInitScript(() => {
    window.__said = []; let timer = 0, cur = null;
    const voice = { getVoices: () => [{ name: "Daniel", lang: "en-GB", localService: true, default: true }], speaking: false, pending: false, paused: false, pause() {}, resume() {}, addEventListener() {}, removeEventListener() {},
      speak(u) { if (!u.text) return; cur = u; window.__said.push(u.text); setTimeout(() => u.onstart?.({}), 5); timer = setTimeout(() => { cur = null; u.onend?.({}); }, 500); }, cancel() { clearTimeout(timer); const u = cur; cur = null; u?.onerror?.({ error: "interrupted" }); } };
    Object.defineProperty(window, "speechSynthesis", { value: voice, configurable: true });
    window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
  });
  await ctx.route(u => u.hostname !== "127.0.0.1", r => r.abort()); // the Studio voice is not fetched: it would take over from the stand-in
  const p = await ctx.newPage(), errors = []; p.on("pageerror", e => errors.push(String(e)));
  await add(p, columns);
  await p.locator(".pdfpage.drawn").first().waitFor({ timeout: 15000 }).catch(() => fail("paper on a phone: not drawn"));
  // where a line stands on the screen, how high its type is, and how sharp its page is drawn
  const at = text => p.evaluate(text => {
    const el = [...document.querySelectorAll(".pl span")].find(x => x.textContent.startsWith(text)); if (!el) return null;
    const r = el.getBoundingClientRect(), pg = el.closest(".pdfpage"), root = el.closest(".prose");
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, right: r.right, type: parseFloat(getComputedStyle(el).fontSize), page: Math.round(pg.getBoundingClientRect().width), sharp: pg.querySelector("canvas").width / pg.clientWidth, side: root.scrollLeft, own: visualViewport.scale };
  }, text);
  // the type has its new size only when the pages have come to rest: until then their width is that of a moving picture
  const until = async (what, text, ok, ms = 5000) => {
    let a; for (const end = Date.now() + ms; Date.now() < end; await p.waitForTimeout(60)) { a = await at(text); if (a && ok(a)) return a; }
    fail(`paper on a phone: ${what} (${JSON.stringify(a)})`); return null;
  };
  // in the middle of the screen, clear of the player
  const middle = async text => { await p.evaluate(text => { const el = [...document.querySelectorAll(".pl span")].find(x => x.textContent.startsWith(text)); scrollBy(0, el.getBoundingClientRect().top - 380); dispatchEvent(new Event("touchmove")); /* by hand: the voice does not pull the page back */ }, text); await p.waitForTimeout(100); return at(text); };
  const twice = async text => { const a = await middle(text); await p.touchscreen.tap(a.x, a.y); await p.touchscreen.tap(a.x, a.y); return a; };
  const whole = await at("Left 0.12"); if (!(whole.type < 7)) fail(`paper on a phone: the test's print is not small (${whole.type} px)`);

  // offered once: the same paper as text
  const asText = p.getByRole("button", { name: "Read as text" });
  await asText.click({ timeout: 4000 }).then(() => p.locator(".prose.pdftext p[data-b]").first().waitFor({ timeout: 4000 })).catch(() => fail("paper on a phone: no way to read it as text"));
  await p.evaluate(() => localStorage.setItem("vic:prefs", JSON.stringify({ ...JSON.parse(localStorage.getItem("vic:prefs") || "{}"), pdf: "page" })));
  await p.reload(); await p.locator(".pdfpage.drawn").first().waitFor({ timeout: 10000 }); await p.waitForTimeout(700);
  if (await asText.count()) fail("paper on a phone: the offer comes back");

  // two taps: the column is as wide as the screen, where the finger was, and drawn sharp
  const t0 = await twice("Left 0.12");
  const now = await until("two taps did not bring the column to the width of the screen", "Left 0.12", a => a.page > 800 && a.type > 12 && a.left >= 4 && a.right <= 386 && a.right - a.left > 300);
  if (now) {
    if (Math.abs(now.y - t0.y) > 30) fail(`paper on a phone: the line under the finger went from ${t0.y | 0} to ${now.y | 0}`);
    await until("the column is not drawn sharp at its new size", "Left 0.12", a => a.sharp > 1.9);
    if (now.own !== 1) fail(`paper on a phone: the browser zoomed too (${now.own})`);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/pdf_phone_column.png` });
    // the voice goes on in the other column, and the page goes with it
    await middle("Left 0.39");
    await p.locator(".rlisten").click();
    await p.waitForFunction(() => window.__said.length > 0, null, { timeout: 5000 }).catch(() => fail("paper on a phone: the voice did not start"));
    const last = await middle("Left 0.39"); await p.touchscreen.tap(last.x, last.y);
    await p.waitForFunction(() => window.__said.some(x => x.startsWith("Right 0.0")), null, { timeout: 8000 }).catch(() => fail("paper on a phone: the voice did not reach the other column"));
    await until("the voice reads in a column that is off the screen", "Right 0.0", a => a.left >= 0 && a.right <= 390 && a.y > 60 && a.y < 700, 9000); // it waits 4 s after a hand has moved the page
    // two taps are for the page: the voice does not go to the sentence under them, one tap sends it there
    await twice("Right 0.30"); await until("two taps while it reads did not bring the whole page back", "Right 0.30", a => a.page < 380 && a.type < 7);
    await twice("Right 0.30"); await until("two taps while it reads did not bring the column", "Right 0.30", a => a.page > 800 && a.type > 12 && a.left >= 0);
    if (await p.evaluate(() => window.__said.some(x => x.startsWith("Right 0.30")))) fail("paper on a phone: two taps sent the voice to the sentence under them");
    // the sentence that was touched, also when the page moves under the finger before the browser calls it a tap
    const there = await middle("Right 0.35"); await p.evaluate(() => addEventListener("touchstart", e => { window.__touched = e.target.textContent.slice(0, 10); scrollBy(0, 100); }, { once: true }));
    await p.touchscreen.tap(there.x, there.y);
    await p.waitForFunction(() => /^Right 0\.3/.test(window.__touched) && window.__said.some(x => x.startsWith(window.__touched)), null, { timeout: 8000 }).catch(() => fail("paper on a phone: one tap did not send the voice there"));
    await p.getByRole("button", { name: "Pause", exact: true }).first().click();
    // a finger drawn sideways moves over the page: it does not turn to the next part of the paper
    await middle("Right 0.20"); await drag(p, [330, 400], [90, 400]);
    await p.waitForTimeout(600);
    if (new URL(p.url()).searchParams.get("s") !== "0") fail("paper on a phone: moving over the page turned to the next part");
    // where it comes to rest, a column is whole: a flick to the edge of the page left the first letters of each line outside
    await drag(p, [90, 400], [330, 400]); await until("after a flick, the first column is not whole", "Left 0.20", a => a.left >= 0 && a.right <= 390);
    await drag(p, [330, 400], [60, 400]); await until("after a flick, the second column is not whole", "Right 0.20", a => a.left >= 0 && a.right <= 390);
    // Listen begins with what is on the screen, not with the column beside it
    await option(p, "Stop reading aloud"); await middle("Right 0.35"); await p.evaluate(() => { window.__said = []; dispatchEvent(new Event("touchmove")); scrollBy(0, -60); }); // a little up, and the bar is back
    await p.waitForFunction(() => !document.documentElement.classList.contains("down")); await p.locator(".rlisten").click(); await p.waitForFunction(() => window.__said.length > 0, null, { timeout: 5000 }).catch(() => {});
    const first = await p.evaluate(() => window.__said[0] ?? ""); if (!/^Right 0\.[23]/.test(first)) fail(`paper on a phone: Listen began with "${first}", off the screen`);
    await option(p, "Stop reading aloud");
  }
  // two taps again: the whole page
  await twice("Right 0.25"); await until("two taps did not bring the whole page back", "Right 0.25", a => a.page < 380 && a.type < 7 && a.side === 0);
  // two fingers: the page grows with them, and what was under them stays there
  const p0 = await middle("Left 0.22"); await spread(p, p0.x, p0.y, 80, 200);
  const big = await until("two fingers did not make the page larger", "Left 0.22", a => a.page > 750 && a.page < 1100 && a.sharp > 1.9);
  if (big && (Math.abs(big.y - p0.y) > 30 || big.own !== 1)) fail(`paper on a phone: the line under two fingers went from ${p0.y | 0} to ${big.y | 0}, the browser's own zoom is ${big.own}`);
  // pages far from the screen let go of their pictures: at this size each is some 20 MB
  await p.evaluate(async () => { for (const n of [4, 8, 12, 16]) { document.querySelector(`.pdfpage[data-page="${n}"]`).scrollIntoView(); await new Promise(r => setTimeout(r, 400)); } });
  const kept = await p.evaluate(() => [...document.querySelectorAll(".pdfpage canvas")].filter(c => c.width > 400).length);
  if (kept > 10) fail(`paper on a phone: ${kept} pages keep their pictures`);
  await p.evaluate(() => scrollTo(0, 0)); await until("a page that let go of its picture was not drawn again", "Left 0.12", a => a.sharp > 1.9);
  if (errors.length) fail(`paper on a phone: page errors: ${errors.join(" | ")}`);
  await ctx.close();
}
// A scanned book: PDF.js fetches the decoders of its pictures by name, and nobody had told it where from, so every page
// was white, and the cover. Fonts that a PDF names without carrying them come the same way.
{
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" }), p = await ctx.newPage();
  await add(p, "old-scan.pdf"); await p.locator(".pdfpage.drawn").nth(1).waitFor({ timeout: 15000 }).catch(() => fail("scanned book: not drawn"));
  // how dark the middle of each picture is: 0 white, 1 black
  const dark = sel => p.evaluate(async sel => Promise.all([...document.querySelectorAll(sel)].map(async el => {
    const c = new OffscreenCanvas(60, 80), x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, 60, 80); if (el.decode) await el.decode(); x.drawImage(el, 0, 0, 60, 80);
    const d = x.getImageData(0, 0, 60, 60).data; let n = 0; for (let i = 0; i < d.length; i += 4) n += 765 - d[i] - d[i + 1] - d[i + 2]; return n / (d.length / 4 * 765);
  })), sel);
  // on Android the graphics chip gave two pages one memory, and page 3 of a paper was painted over page 2; it shows only there
  if (!await p.locator(".pdfpage canvas").first().evaluate(c => c.getContext("2d").getContextAttributes().willReadFrequently)) fail("scanned book: its pages are drawn by the graphics chip");
  const [photo, print] = await dark(".pdfpage canvas");
  if (!(photo > 0.4)) fail(`scanned book: a page photographed in JPEG 2000 is ${photo} dark`);
  if (!(print > 0.005 && print < 0.3)) fail(`scanned book: a page printed in JBIG2 is ${print} dark`);
  // in the dark theme the print goes dark with its paper; a photograph stays as it was taken, not its negative
  const seen = async n => {
    const at = p.locator(`.pdfpage[data-page="${n}"]`); await at.evaluate(e => e.scrollIntoView({ block: "center" })); await p.locator(`.pdfpage.drawn[data-page="${n}"]`).waitFor({ timeout: 10000 }); await p.waitForTimeout(300);
    const r = await at.boundingBox(), png = (await p.screenshot({ clip: { x: r.x + r.width * 0.3, y: 300, width: r.width * 0.4, height: 200 } })).toString("base64");
    return p.evaluate(async src => { const i = new Image(); i.src = `data:image/png;base64,${src}`; await i.decode(); const c = new OffscreenCanvas(i.width, i.height), y = c.getContext("2d"); y.drawImage(i, 0, 0); const d = y.getImageData(0, 0, i.width, i.height).data; let n = 0; for (let k = 0; k < d.length; k += 4) n += d[k] + d[k + 1] + d[k + 2]; return n / (d.length / 4 * 765); }, png);
  };
  const day = [await seen(0), await seen(1)]; await p.emulateMedia({ colorScheme: "dark" }); const night = [await seen(0), await seen(1)]; await p.emulateMedia({ colorScheme: "light" }); const again = await seen(0);
  if (Math.abs(day[0] - night[0]) > 0.03 || Math.abs(day[0] - again) > 0.03) fail(`scanned book: a photograph is ${day[0]} bright by day, ${night[0]} by night, ${again} by day again`);
  if (!(day[1] > 0.7 && night[1] < 0.4)) fail(`scanned book: print is ${day[1]} bright by day and ${night[1]} by night`);
  await p.goto(BASE + "/"); await p.locator("a.book-card img").first().waitFor({ timeout: 10000 }); let cover = 0;
  for (let k = 0; k < 20 && !(cover > 0.4); k++) { [cover] = await dark("a.book-card img"); await p.waitForTimeout(100); } // WebKit calls a picture complete a moment before it can be drawn
  if (!(cover > 0.4)) fail(`scanned book: its cover is ${cover} dark`);
  const plain = Buffer.from(Buffer.from(pdfOf([Array.from({ length: 20 }, (_, i) => line(60, 720 - i * 30, [26, `Print in a font not in the file ${i}`]))])).toString("latin1").replace("/Times-Roman", "/Helvetica"), "latin1");
  await add(p, { name: "plain.pdf", mimeType: "application/pdf", buffer: plain }); await p.goto(BASE + "/"); await p.locator("a.book-card img").nth(1).waitFor({ timeout: 10000 });
  const [letters] = await dark("a.book-card img"); if (!(letters > 0.02 && letters < 0.4)) fail(`a PDF that carries no fonts has a cover ${letters} dark`);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/pdf_scan_library.png` });
  await ctx.close();
}
// A trackpad's pinch on a computer: Chromium and WebView2 send it as a wheel with Control held, WebKit as gestures (made by
// hand here: no driver can pinch in WebKit)
{
  const ctx = await b.newContext({ viewport: { width: 1000, height: 800 }, serviceWorkers: "block" }), p = await ctx.newPage(), errors = []; p.on("pageerror", e => errors.push(String(e)));
  await add(p, columns); await p.locator(".pdfpage.drawn").first().waitFor({ timeout: 10000 }); await p.waitForTimeout(500);
  const at = () => p.evaluate(() => { const el = [...document.querySelectorAll(".pl span")].find(x => x.textContent.startsWith("Right 0.12")), r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, page: el.closest(".pdfpage").getBoundingClientRect().width, own: visualViewport.scale, dpr: devicePixelRatio, side: el.closest(".prose").scrollLeft }; });
  const pinch = async (kind, k) => {
    const a = await at(); await p.mouse.move(a.x, a.y);
    if (kind === "wheel") { await p.keyboard.down("Control"); for (let i = 0; i < 10; i++) { await p.mouse.wheel(0, Math.round(-Math.log(k) * 10)); await p.waitForTimeout(20); } await p.keyboard.up("Control"); }
    else await p.evaluate(async ({ x, y, k }) => {
      const el = document.elementFromPoint(x, y), send = (type, scale) => { const e = new Event(type, { bubbles: true, cancelable: true }); for (const [n, v] of Object.entries({ scale, clientX: x, clientY: y })) Object.defineProperty(e, n, { value: v }); el.dispatchEvent(e); };
      send("gesturestart", 1); for (let i = 1; i <= 10; i++) { send("gesturechange", 1 + (k - 1) * i / 10); await new Promise(ok => setTimeout(ok, 20)); } send("gestureend", k);
    }, { ...a, k });
    await p.waitForTimeout(300); return [a, await at()];
  };
  for (const kind of ["wheel", "gesture"]) {
    const [a, big] = await pinch(kind, 2);
    if (Math.abs(big.page / a.page - 2) > 0.1 || Math.abs(big.y - a.y) > 10 || Math.abs(big.x - a.x) > 40 /* in the middle until it fills the window */ || big.own !== 1 || big.dpr !== a.dpr) fail(`trackpad (${kind}): a pinch went from ${JSON.stringify(a)} to ${JSON.stringify(big)}`);
    const [, back] = await pinch(kind, 0.3); if (Math.abs(back.page - a.page) > 1 || back.side) fail(`trackpad (${kind}): the page did not come back to its size: ${JSON.stringify(back)}`);
  }
  if (errors.length) fail(`trackpad: page errors: ${errors.join(" | ")}`);
  await ctx.close();
}
// A phone whose browser is some months old. PDF.js asked for features that only the newest engines have, so on Android's
// Chrome 133 no PDF opened at all, and a shared paper "waited for a better connection" for ever.
{
  const young = `for (const [o, ks] of [[Map.prototype, ["getOrInsert", "getOrInsertComputed"]], [WeakMap.prototype, ["getOrInsert", "getOrInsertComputed"]], [Math, ["sumPrecise"]],
    [Uint8Array, ["fromBase64", "fromHex"]], [Uint8Array.prototype, ["toBase64", "toHex", "setFromBase64", "setFromHex"]]]) for (const k of ks) delete o[k];\n`;
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" }), p = await ctx.newPage(); let workers = 0;
  await ctx.addInitScript(young);
  await ctx.route(/worker[^/]*\.m?js$/, async r => { const res = await r.fetch(); workers++; await r.fulfill({ response: res, body: young + await res.text() }); });
  await p.goto(BASE + "/"); if (await p.evaluate(() => "sumPrecise" in Math || "fromBase64" in Uint8Array)) fail("older browser: the test did not take the features away");
  await add(p, "paper.pdf").catch(() => fail("older browser: the PDF was not added"));
  await p.locator(".pdfpage.drawn").first().waitFor({ timeout: 15000 }).catch(() => fail("older browser: the page was not drawn"));
  if (!workers) fail("older browser: the test did not reach the workers");
  await ctx.close();
}
await b.close();
console.log(process.exitCode ? "pdf e2e FAILED" : "pdf e2e passed");
