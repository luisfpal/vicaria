// "Add" in the library takes links, one or many, and files. A link is on disk before it is fetched: a page closed in the
// middle, as an iPhone does with an app that is left, goes on with it the next time it opens.
import { readFileSync } from "node:fs";
import { chromium } from "./engine.mjs";
const BASE = process.argv[2] || "http://127.0.0.1:8472";
const failures = [], fail = m => { console.error("FAIL " + m); failures.push(m); process.exitCode = 1; };
const essay = n => `<!doctype html><html><head><title>Essay ${n}</title><meta name="author" content="Ada Writer"></head><body><article><h1>Essay ${n}</h1>${Array.from({ length: 8 }, (_, i) => `<p>Paragraph ${i} of essay ${n}. A long enough sentence, so that the reader takes it for the text of a page and not for its menu.</p>`).join("")}</article></body></html>`;
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
let hold = false;
await ctx.route("https://essays.example/**", async r => { if (hold) return; await r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "text/html", body: essay(r.request().url().split("/").pop()) }); });
let p = await ctx.newPage(); const errors = []; p.on("pageerror", e => errors.push(String(e)));
const shelf = () => p.evaluate(async () => { const d = await new Promise(ok => { const r = indexedDB.open("vicaria"); r.onsuccess = () => ok(r.result); }); const q = d.transaction("books").objectStore("books").getAll(); const l = await new Promise(ok => { q.onsuccess = () => ok(q.result); }); d.close(); return l.map(x => x.title).sort().join("|"); });
const until = async (want, what) => { for (let i = 0; i < 60; i++) { if (await shelf() === want) return; await p.waitForTimeout(250); } fail(`${what}: the library holds "${await shelf()}"`); };
await p.goto(BASE + "/"); await p.locator('.lib-tools input[type="file"]').setInputFiles("public/classics/meditations.epub");
await p.waitForURL(/\/book\//); await p.goto(BASE + "/");
const add = p.getByRole("button", { name: "Add", exact: true }), box = p.locator(".sheet textarea");

// an empty library takes links as well as files: the first thing somebody has is often a link
{ const c = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" }), q = await c.newPage(); await q.goto(BASE + "/"); await q.getByRole("button", { name: "Add your own" }).click();
  await q.locator(".sheet textarea").waitFor({ timeout: 3000 }).catch(() => fail("a first library takes no link"));
  // a phrase shared to Vicaria is shown where it went: Places, on its Clips side
  await q.evaluate(() => new Promise(ok => { const r = indexedDB.open("vic-share-queue", 1); r.onupgradeneeded = () => r.result.createObjectStore("items", { keyPath: "id", autoIncrement: true }); r.onsuccess = () => { const x = r.result.transaction("items", "readwrite"); x.objectStore("items").add({ t: 1, text: "Invent the future, then live in it." }); x.oncomplete = () => { r.result.close(); ok(); }; }; }));
  await q.goto(BASE + "/?shared=1"); await q.getByText("Invent the future, then live in it.").first().waitFor({ timeout: 8000 }).catch(() => fail("a shared phrase is not on the screen it opened")); await c.close(); }

// two links at once
await add.click(); await box.waitFor(); if (!await p.getByRole("button", { name: "Save link" }).isDisabled()) fail("an empty field can be saved");
await box.fill("https://essays.example/one\nhttps://essays.example/two");
if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + "/add.png" });
await p.getByRole("button", { name: "Save 2 links" }).click(); await until("Essay one|Essay two|Meditations", "two links");
if (await p.locator(".sheet").count()) fail("the sheet stayed open"); if (!/\/(next)?$|\/$/.test(new URL(p.url()).pathname)) fail(`two links moved the reader to ${p.url()}`);

// the page is closed while the link is fetched
hold = true; await add.click(); await box.fill("essays.example/three"); await p.getByRole("button", { name: "Save link" }).click(); await p.waitForTimeout(800);
await p.close(); hold = false; p = await ctx.newPage(); p.on("pageerror", e => errors.push(String(e))); await p.goto(BASE + "/"); await until("Essay one|Essay three|Essay two|Meditations", "a link whose page was closed"); await p.waitForTimeout(1000); // the link leaves the waiting list just after its item is there

// files, from the same place
await p.goto(BASE + "/"); await p.getByRole("button", { name: "Add", exact: true }).click();
const [chooser] = await Promise.all([p.waitForEvent("filechooser", { timeout: 5000 }).catch(() => [null]), p.getByRole("button", { name: "Choose EPUB or PDF files" }).click()]);
if (!chooser?.setFiles) fail("no file chooser"); else { await chooser.setFiles("public/classics/almohadon-de-pluma.epub"); await p.waitForURL(/\/book\//, { timeout: 15000 }).catch(() => fail("the chosen file did not open")); }

// a paper's page on arXiv is the paper: the PDF opens, not its summary. A summary saved before (the paper was not to be had then) makes
// room for it, and the same paper by its other addresses is not a second item
let paper = false; const paste = async l => { await p.goto(BASE + "/"); await p.getByRole("button", { name: "Add", exact: true }).click(); await p.locator(".sheet textarea").fill(l); await p.getByRole("button", { name: /^Save / }).click(); };
await ctx.route("https://arxiv.org/**", r => !/\/pdf\//.test(r.request().url()) ? r.fulfill({ status: 200, contentType: "text/html", body: essay("summary") }) : paper ? r.fulfill({ status: 200, contentType: "application/pdf", body: readFileSync(new URL("../tests/fixtures/ledger.pdf", import.meta.url)) }) : r.fulfill({ status: 404, body: "" }));
await paste("https://arxiv.org/abs/2310.03744"); await p.waitForURL(/\/book\//, { timeout: 15000 }).catch(() => fail("a paper with no PDF is not saved as its page")); for (let i = 0; i < 20 && !/Essay summary/.test(await shelf()); i++) await p.waitForTimeout(100); /* the list is written just after the page opens */ if (!/Essay summary/.test(await shelf())) fail(`the page of a paper with no PDF is not in the library: ${await shelf()}`);
paper = true; const had = (await shelf()).split("|").length;
await paste("https://www.arxiv.org/pdf/2310.03744"); await p.locator(".pdfpage").first().waitFor({ timeout: 15000 }).catch(() => fail("an arXiv link did not open as the paper"));
if (/Essay summary/.test(await shelf())) fail(`the summary saved before stays beside the paper: ${await shelf()}`);
await paste("https://arxiv.org/pdf/2310.03744v1\nhttps://huggingface.co/papers/2310.03744"); await p.waitForTimeout(3000); if ((await shelf()).split("|").length !== had) fail(`the same paper is there twice: ${await shelf()}`);

// a file that came and cannot be opened is told as that: it "waited for a better connection" and was fetched again at every start
await ctx.route("https://files.example/**", r => r.fulfill({ status: 200, contentType: "application/pdf", body: "%PDF-1.4 nothing here" }));
await paste("https://files.example/broken.pdf"); await p.getByText(/files\.example.*this PDF could not be read/).first().waitFor({ timeout: 8000 }).catch(() => fail("a broken PDF from a link is not told as broken"));

// a burst with links that can never be an item ends in one message, a line for each reason: six cards once lay over the library
await paste("https://essays.example/four\nhttps://www.goodreads.com/book/show/1\nhttps://www.amazon.com/dp/1\nhttps://open.spotify.com/track/x\nhttps://www.tiktok.com/@x/video/1\nhttps://essays.example/five");
await p.getByText(/^2 links saved\./).waitFor({ timeout: 15000 }).catch(() => fail("a burst does not say what it saved")); await p.waitForTimeout(500);
const told = await p.locator(".toast").evaluateAll(l => l.map(e => [...e.querySelectorAll("p")].map(x => x.textContent))); if (told.length !== 1 || told[0].length !== 4) fail(`a burst ends in ${JSON.stringify(told)}`);
if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + "/burst.png" });

// a phone's keyboard lies over the page (iOS, and Chrome on Android): what is docked at the bottom stands on it, and comes down with it
// on a computer the field takes the keyboard every time, not only the first
{ const w = await ctx.newPage(); await w.setViewportSize({ width: 1100, height: 800 }); await w.goto(BASE + "/");
  for (const k of [1, 2]) { await w.getByRole("button", { name: "Add", exact: true }).click(); await w.waitForTimeout(400);
    if (await w.evaluate(() => document.activeElement?.tagName) !== "TEXTAREA") fail(`Add opened for the ${k}. time does not take the keyboard`); await w.keyboard.press("Escape"); await w.waitForTimeout(500); }
  await w.close(); }
const ph = await ctx.newPage(); await ph.setViewportSize({ width: 390, height: 844 }); await ph.goto(BASE + "/"); await ph.getByRole("button", { name: "Add", exact: true }).click(); await ph.locator(".sheet textarea").click(); await ph.waitForTimeout(500);
const keys = async h => { await ph.evaluate(h => { Object.defineProperty(visualViewport, "height", { configurable: true, get: () => innerHeight - h }); visualViewport.dispatchEvent(new Event("resize")); }, h); await ph.waitForTimeout(100); return ph.evaluate(() => Math.round(innerHeight - document.querySelector(".sheet .btn").getBoundingClientRect().bottom)); };
const small = await ph.evaluate(() => { const i = document.querySelector(".sheet textarea"); return matchMedia("(pointer: coarse)").matches ? parseFloat(getComputedStyle(i).fontSize) : 16; }); if (small < 16) fail(`a field of ${small} px makes iOS zoom the page`);
const down = await keys(0), up = await keys(336); if (up < 336 || await keys(0) !== down) fail(`the button stands ${up} px from the bottom with a keyboard of 336 (${down} without)`);
// iOS cuts everything fixed at the page's lower edge and shows the page itself behind its glass keys: from there down the page has the sheet's colour
const under = () => ph.evaluate(() => { const box = document.querySelector(".sheet"), edge = scrollY + innerHeight, e = [...document.body.children].find(x => getComputedStyle(x).position === "absolute" && Math.abs(x.getBoundingClientRect().top + scrollY - edge) < 2 && x.offsetHeight > 300); return !e ? "nothing" : getComputedStyle(e).backgroundColor === getComputedStyle(box).backgroundColor ? "sheet" : "another colour"; });
await keys(336); await ph.evaluate(() => scrollTo(0, 60)); await ph.waitForTimeout(100); if (await under() !== "sheet") fail(`behind the keys lies ${await under()}, not the sheet's colour`);
await keys(0); if (await under() !== "nothing") fail("the colour behind the keys stays when they are gone");
if (errors.length) fail("page errors: " + errors.join(" | "));
console.log(failures.length ? `add e2e FAILED (${failures.length})` : "add e2e passed"); await b.close(); process.exit(failures.length ? 1 : 0);
