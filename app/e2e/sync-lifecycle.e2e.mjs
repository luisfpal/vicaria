// End-to-end cross-device sync lifecycle suite covering:
//   Experiment A: Device A has 3 books + highlights; fresh Device B generates pairing code; A joins B -> both converge.
//   Experiment B: Device B adds 2 more books + highlight/note -> A and B converge to all 5 books and all marks.
//   Experiment C: Fresh Device C joins -> receives all 5 books -> C adds a 6th book and edits a highlight -> A, B, C converge.
//   Experiment D: Duplicate book import (same SHA-256 on A & B, no duplicate cards) + offline concurrent edits -> reconnect -> converge.
// Usage: node e2e/sync-lifecycle.e2e.mjs [baseUrl]
import { chromium } from "playwright";
import { zipSync, strToU8 } from "fflate";
import { createHash } from "node:crypto";
import { startRelay } from "./relay.mjs";

const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
const failures = [];
const fail = m => { console.error("FAIL " + m); failures.push(m); process.exitCode = 1; };
process.on("exit", () => { if (failures.length) console.error(`failures (${failures.length}): ${failures.join(" || ")}`); });

const relay = await startRelay(47835);
const browser = await chromium.launch({ args: ["--disable-features=WebRtcHideLocalIpsWithMdns,LocalNetworkAccessChecks"] });
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

function makeEpub(id, title, author, bodyText) {
  const files = {
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    "OEBPS/content.opf": strToU8(`<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${id}</dc:identifier><dc:title>${title}</dc:title><dc:creator>${author}</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest><spine><itemref idref="c1"/></spine></package>`),
    "OEBPS/nav.xhtml": strToU8('<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/ops"><body><nav epub:type="toc"><ol><li><a href="c1.xhtml">Chapter 1</a></li></ol></nav></body></html>'),
    "OEBPS/c1.xhtml": strToU8(`<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter 1</title></head><body><h1>Chapter 1</h1><p>${bodyText}</p><p>Second paragraph about inversion, compounding, first principles, and second-order consequences in systems.</p></body></html>`),
  };
  const bytes = zipSync(files);
  const sha = createHash("sha256").update(bytes).digest("hex");
  return { bytes, sha, id: sha.slice(0, 16), title };
}

async function device(label) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 860 } });
  await ctx.addInitScript(url => localStorage.setItem("vic:relaysOnly", JSON.stringify([url])), relay.url);
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", e => errors.push(String(e)));
  return { label, ctx, p, errors };
}

const state = p => p.evaluate(() => new Promise(ok => {
  const r = indexedDB.open("vicaria");
  r.onsuccess = () => {
    const t = r.result.transaction(["ops", "segs", "books"]);
    const out = { ops: [], books: [] };
    t.objectStore("ops").getAll().onsuccess = e => { for (const o of e.target.result) out.ops.push(o); };
    t.objectStore("segs").getAll().onsuccess = e => { for (const s of e.target.result) out.ops.push(...s.ops); };
    t.objectStore("books").getAll().onsuccess = e => { out.books = e.target.result.map(b => b.sha256).sort(); };
    t.oncomplete = () => {
      const clean = o => {
        const x = { id: o.id, dev: o.dev, t: o.t, k: o.k, v: o.v };
        if (o.c !== undefined) x.c = o.c;
        if (o.b !== undefined && o.v?.book === undefined) x.b = o.b;
        return JSON.stringify(x);
      };
      const lib = JSON.parse(localStorage.getItem("vic:lib1") || "[]");
      r.result.close();
      ok({ ops: [...new Set(out.ops.map(clean))].sort(), books: out.books, libCount: lib.length, libShas: lib.map(x => x.sha256).sort() });
    };
  };
}));

async function converged(devs, expectedBooks, what) {
  const states = await Promise.all(devs.map(d => state(d.p)));
  const ref = states[0];
  if (expectedBooks !== undefined && ref.books.length < expectedBooks) {
    return { ok: false, reason: `${devs[0].label} has ${ref.books.length}/${expectedBooks} books`, states };
  }
  for (let i = 1; i < states.length; i++) {
    const s = states[i];
    if (s.books.join() !== ref.books.join()) {
      return { ok: false, reason: `books mismatch ${devs[0].label}(${ref.books.length}) vs ${devs[i].label}(${s.books.length})`, states };
    }
    const only0 = ref.ops.filter(x => !s.ops.includes(x));
    const onlyI = s.ops.filter(x => !ref.ops.includes(x));
    if (only0.length || onlyI.length) {
      return { ok: false, reason: `ops mismatch ${devs[0].label} vs ${devs[i].label} (+${only0.length}/-${onlyI.length})`, states };
    }
  }
  return { ok: true, states, what };
}

async function until(f, ms, what) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await f();
    if (last?.ok ?? last) return last;
    await new Promise(r => setTimeout(r, 500));
  }
  fail(`${what} (timed out: ${last?.reason || ""})`);
  return last;
}

async function importEpub(dev, epub, filename) {
  await dev.p.goto(BASE + "/");
  await dev.p.locator('input[type="file"]').first().setInputFiles({
    name: filename,
    mimeType: "application/epub+zip",
    buffer: Buffer.from(epub.bytes),
  });
  await dev.p.waitForFunction(sha => JSON.parse(localStorage.getItem("vic:lib1") || "[]").some(b => b.sha256 === sha), epub.sha, { timeout: 25000 });
}

async function openBook(p, id) {
  await p.goto(`${BASE}/book/${id}`);
  await p.locator(".prose [data-b]").first().waitFor({ timeout: 15000 });
}

async function highlightBlock(p, block, from, len, color = "green") {
  await p.evaluate(({ block, from, len }) => {
    const el = document.querySelector(`.prose [data-b="${block}"]`);
    el.scrollIntoView({ block: "center" });
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let n, off = 0, s, e;
    while ((n = w.nextNode())) {
      const L = n.data.length;
      if (!s && from < off + L) s = [n, from - off];
      if (!e && from + len <= off + L) { e = [n, from + len - off]; break; }
      off += L;
    }
    const r = document.createRange();
    r.setStart(...s);
    r.setEnd(...e);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  }, { block, from, len });
  await p.locator(".seltools").waitFor({ timeout: 5000 });
  await p.locator(`.seltools .sw.${color}`).click();
}

const books = [
  makeEpub("sync-1", "Mental Models Vol 1", "Author One", "A latticework of mental models connects physics, biology, psychology, and economics into durable judgment."),
  makeEpub("sync-2", "First Principles Notes", "Author Two", "Reason from fundamental truths rather than by analogy when designing systems under tight constraints."),
  makeEpub("sync-3", "Essays on Leverage", "Author Three", "Code and media create permissionless leverage that compounds quietly over long time horizons."),
  makeEpub("sync-4", "Systems Thinking", "Author Four", "Feedback loops and delays govern how complex systems respond to interventions over time."),
  makeEpub("sync-5", "Decision Journals", "Author Five", "Writing down expectations before outcomes arrive prevents hindsight bias and sharpens calibration."),
  makeEpub("sync-6", "Compounding Craft", "Author Six", "Small daily improvements in reading comprehension compound into rare clarity across decades."),
  makeEpub("sync-dup", "Shared Classic Duplicate", "Author Dup", "Importing the exact same book file independently on two devices must deduplicate by SHA-256."),
];

const A = await device("A");
const B = await device("B");

// ---- EXPERIMENT A: A has 3 books + highlight; fresh B generates pairing code; A joins B ----
log("Experiment A: importing 3 books on A before pairing...");
for (let i = 0; i < 3; i++) await importEpub(A, books[i], `book-${i}.epub`);
await openBook(A.p, books[0].id);
await highlightBlock(A.p, 1, 2, 28, "green");

log("Experiment A: fresh Device B generates pairing code, A joins B...");
await B.p.goto(BASE + "/settings");
await B.p.locator(".devices .btn", { hasText: "Pair a device" }).click();
const pairCode = await B.p.locator('.devices .pair input[aria-label="Pairing code"]').inputValue();
if (!/^EXC1\.cp-[a-z0-9]+\.[A-Za-z0-9_-]{43}$/.test(pairCode)) fail("Experiment A: invalid pairing code " + pairCode);

await A.p.goto(BASE + "/settings");
await A.p.locator('.devices input[aria-label="Pairing code"]').fill(pairCode);
await A.p.locator(".devices .btn", { hasText: "Join" }).click();
await A.p.locator(".devices", { hasText: "Connected to 1 device" }).waitFor({ timeout: 30000 }).catch(() => fail("Experiment A: A did not connect to B"));

let res = await until(() => converged([A, B], 3), 40000, "Experiment A: A and B did not converge to 3 books + highlight");
log("Experiment A PASSED:", res?.states?.map(s => `${s.books.length} books / ${s.ops.length} ops`).join(" | "));

// ---- EXPERIMENT B: B adds 2 more books + highlight -> A & B converge to 5 books ----
log("Experiment B: B adds 2 books + highlight...");
await importEpub(B, books[3], "book-3.epub");
await importEpub(B, books[4], "book-4.epub");
await openBook(B.p, books[3].id);
await highlightBlock(B.p, 1, 0, 24, "yellow");

res = await until(() => converged([A, B], 5), 40000, "Experiment B: A and B did not converge to 5 books");
log("Experiment B PASSED:", res?.states?.map(s => `${s.books.length} books / ${s.ops.length} ops`).join(" | "));

// ---- EXPERIMENT C: Fresh Device C joins -> gets all 5 books -> C adds 6th book + highlight -> A, B, C converge ----
log("Experiment C: fresh Device C joins...");
const C = await device("C");
await C.p.goto(BASE + "/settings");
await C.p.locator('.devices input[aria-label="Pairing code"]').fill(pairCode);
await C.p.locator(".devices .btn", { hasText: "Join" }).click();

res = await until(() => converged([A, B, C], 5), 45000, "Experiment C (join): A, B, C did not converge to 5 books");
log("Experiment C (join) converged to 5 books across A, B, C");

await importEpub(C, books[5], "book-5.epub");
await openBook(C.p, books[5].id);
await highlightBlock(C.p, 1, 6, 30, "blue");

res = await until(() => converged([A, B, C], 6), 45000, "Experiment C (post-edit): A, B, C did not converge to 6 books");
log("Experiment C PASSED:", res?.states?.map(s => `${s.books.length} books / ${s.ops.length} ops`).join(" | "));

// ---- EXPERIMENT D: Duplicate book import + offline concurrent edits ----
log("Experiment D: duplicate import of same book on A and B simultaneously...");
await Promise.all([
  importEpub(A, books[6], "dup-a.epub"),
  importEpub(B, books[6], "dup-b.epub"),
]);
res = await until(() => converged([A, B, C], 7), 45000, "Experiment D (duplicate import): devices did not converge to 7 unique books");
for (const [i, d] of [A, B, C].entries()) {
  const s = res.states[i];
  const uniqLib = new Set(s.libShas).size;
  if (s.libCount !== uniqLib || s.books.length !== 7) {
    fail(`Experiment D: ${d.label} has duplicate or wrong book count (lib=${s.libCount}, uniq=${uniqLib}, idb=${s.books.length})`);
  }
}
log("Experiment D (duplicate import) PASSED: 7 unique books, 0 duplicates across A, B, C");

log("Experiment D: offline concurrent edits on A and B (C closed, B offline)...");
await C.p.close();
await B.p.close();
// A makes a pink highlight while B and C are offline
await openBook(A.p, books[1].id);
await highlightBlock(A.p, 1, 0, 20, "pink");
await A.p.waitForTimeout(3000); // allow relay mailbox flush
await A.p.close();

// B reopens while A is closed, makes a different highlight on books[2], then A reopens
B.p = await B.ctx.newPage();
B.p.on("pageerror", e => B.errors.push(String(e)));
await openBook(B.p, books[2].id);
await highlightBlock(B.p, 1, 0, 22, "green");
await B.p.waitForTimeout(3000);

A.p = await A.ctx.newPage();
A.p.on("pageerror", e => A.errors.push(String(e)));
await A.p.goto(BASE + "/settings");
C.p = await C.ctx.newPage();
C.p.on("pageerror", e => C.errors.push(String(e)));
await C.p.goto(BASE + "/settings");

res = await until(() => converged([A, B, C], 7), 45000, "Experiment D (offline concurrent edits): A, B, C did not converge");
const finalOps = res?.states?.[0]?.ops || [];
if (!finalOps.some(o => o.includes('"color":"pink"')) || !finalOps.some(o => o.includes('"color":"blue"'))) {
  fail("Experiment D: concurrent offline highlights were lost");
}
log("Experiment D (offline concurrent edits) PASSED:", res?.states?.map(s => `${s.books.length} books / ${s.ops.length} ops`).join(" | "));

for (const d of [A, B, C]) {
  if (d.errors.length) fail(`${d.label}: page errors: ${d.errors.join(" | ")}`);
}
await browser.close();
await relay.close();
if (process.exitCode) console.error("sync-lifecycle e2e FAILED");
else console.log("sync-lifecycle e2e PASSED (Experiments A, B, C, D)");
