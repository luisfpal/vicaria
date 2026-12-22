// Empirical end-to-end verification for Iteration 4:
// 1. EPUB image integrity (raster PNG + inline SVG render with naturalWidth > 0)
// 2. Canonical TOC + header subtitle sync across multi-subchapter spine sections
// 3. Mobile .chapnav layout (no arrow clipping, >=44px touch targets, no horizontal overflow)
// 4. Back button navigation across top-level tabs, Settings sub-views, and overlays
// 5. Graph full-screen button inactive state & full-screen toggle + Back exit
// 6. Wiser deduplication (Today != Daily Review) & 365-thought scalability (pagination + search)
//
// Usage: node e2e/iteration4.e2e.mjs <url> [screenshotDir]
import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { zipSync, strToU8 } from "fflate";

const BASE_URL = (process.argv[2] || "http://127.0.0.1:4173/").replace(/\/?$/, "/");
const SHOT_DIR = process.argv[3] || "/tmp/vicaria-iter4-shots";
fs.mkdirSync(SHOT_DIR, { recursive: true });

// Valid 8x8 PNG image
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC",
  "base64",
);

function buildMultiSubchapterEpub() {
  const fillers = (prefix, count) =>
    Array.from({ length: count }, (_, i) => `<p>${prefix} paragraph ${i + 1}. Reading carefully builds lasting judgment and clear mental models over time.</p>`).join("\n");

  const files = {
    mimetype: strToU8("application/epub+zip"),
    "META-INF/container.xml": strToU8(
      `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    ),
    "OEBPS/content.opf": strToU8(`<?xml version="1.0"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>The Almanack Test Edition</dc:title>
          <dc:creator>Naval Test</dc:creator>
          <dc:language>en</dc:language>
        </metadata>
        <manifest>
          <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
          <item id="s0" href="text/s0.xhtml" media-type="application/xhtml+xml"/>
          <item id="s1" href="text/s1.xhtml" media-type="application/xhtml+xml"/>
          <item id="s2" href="text/s2.xhtml" media-type="application/xhtml+xml"/>
          <item id="img1" href="Images/Meditation.PNG" media-type="application/octet-stream"/>
        </manifest>
        <spine>
          <itemref idref="s0"/>
          <itemref idref="s1"/>
          <itemref idref="s2"/>
        </spine>
      </package>`),
    "OEBPS/nav.xhtml": strToU8(`<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
        <body>
          <nav epub:type="toc"><ol>
            <li><a href="text/s0.xhtml">Now, here is Naval in his own words on building wealth and peace</a></li>
            <li><a href="text/s1.xhtml#wealth">Building Wealth</a>
              <ol>
                <li><a href="text/s1.xhtml#lucky">How to Get Lucky</a></li>
                <li><a href="text/s1.xhtml#patient">Be Patient</a></li>
              </ol>
            </li>
            <li><a href="text/s2.xhtml">Important Notes On This Book (Disclaimer and Extended Edition Guide)</a></li>
          </ol></nav>
        </body>
      </html>`),
    "OEBPS/text/s0.xhtml": strToU8(`<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml"><body>
        <h1>Now, here is Naval in his own words on building wealth and peace</h1>
        ${fillers("Intro", 4)}
      </body></html>`),
    "OEBPS/text/s1.xhtml": strToU8(`<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml"><body>
        <h1 id="wealth">Building Wealth</h1>
        ${fillers("Wealth", 8)}
        <img src="../images/meditation.png" alt="Meditation diagram"/>
        <svg viewBox="0 0 120 40"><rect x="2" y="2" width="116" height="36" fill="#222" stroke="#e8c47a"/><text x="12" y="24" fill="#fff">Vector Diagram</text></svg>
        <h2 id="lucky">How to Get Lucky</h2>
        ${fillers("Lucky", 12)}
        <h2 id="patient">Be Patient</h2>
        ${fillers("Patient", 12)}
      </body></html>`),
    "OEBPS/text/s2.xhtml": strToU8(`<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml"><body>
        <h1>Important Notes On This Book (Disclaimer and Extended Edition Guide)</h1>
        ${fillers("Notes", 4)}
      </body></html>`),
    "OEBPS/Images/Meditation.PNG": new Uint8Array(PNG_BYTES),
  };
  return Buffer.from(zipSync(files, { level: 0 }));
}

const epubPath = path.join(SHOT_DIR, "almanack-test.epub");
fs.writeFileSync(epubPath, buildMultiSubchapterEpub());

const browser = await chromium.launch({ headless: true });
const errors = [];

try {
  // ===== 1. MOBILE (390x844, dark mode) =====
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: "dark" });
  const page = await mctx.newPage();
  page.on("pageerror", e => errors.push(`mobile pageerror: ${e.message}`));

  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.evaluate(() => localStorage.setItem("vic:prefs", JSON.stringify({ theme: "dark", font: "serif", size: 19, leading: 1.65, width: 38, justify: false })));
  await page.reload({ waitUntil: "networkidle" });

  // Import test EPUB (automatically opens the reader at /book/<id>)
  const fileInput = page.locator('.lib-tools input[type="file"]').first();
  await fileInput.setInputFiles(epubPath);
  await page.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 20000 });
  await page.locator(".prose [data-b]").first().waitFor({ timeout: 10000 });

  // Jump to "How to Get Lucky" via Contents drawer (in section 1, shared with "Be Patient")
  await page.getByRole("button", { name: "Contents" }).click();
  await page.locator(".toc").waitFor();
  await page.locator(".toc button", { hasText: "How to Get Lucky" }).click();
  await page.waitForTimeout(300);

  // Verify header subtitle matches "How to Get Lucky" (NOT "Be Patient"!)
  const headerSub1 = await page.locator(".rtitle span").textContent();
  assert.equal(headerSub1?.trim(), "How to Get Lucky", `Expected header subtitle "How to Get Lucky", got "${headerSub1}"`);

  // Verify TOC highlight matches "How to Get Lucky"
  await page.getByRole("button", { name: "Contents" }).click();
  const activeToc1 = await page.locator(".toc li.on button").textContent();
  assert.equal(activeToc1?.trim(), "How to Get Lucky", `Expected TOC highlight "How to Get Lucky", got "${activeToc1}"`);
  await page.screenshot({ path: path.join(SHOT_DIR, "mobile-toc-sync.png") });

  // Verify Back button closes Contents drawer first without leaving the book!
  await page.goBack();
  await page.waitForTimeout(200);
  assert.equal(await page.locator(".toc").count(), 0, "Back button should close Contents drawer first");
  assert.ok(page.url().includes("/book/"), "Back button from drawer should stay inside the book");

  // Now jump to "Be Patient" and verify both header subtitle and TOC highlight update to "Be Patient"
  await page.getByRole("button", { name: "Contents" }).click();
  await page.locator(".toc button", { hasText: "Be Patient" }).click();
  await page.waitForTimeout(300);
  const headerSub2 = await page.locator(".rtitle span").textContent();
  assert.equal(headerSub2?.trim(), "Be Patient", `Expected header subtitle "Be Patient", got "${headerSub2}"`);

  // Verify both raster PNG and inline vector SVG images loaded with naturalWidth > 0 (they sit above "How to Get
  // Lucky", and the reader renders only the blocks near the view, so go back to them first)
  await page.getByRole("button", { name: "Contents" }).click();
  await page.locator(".toc button", { hasText: /^Building Wealth$/ }).click();
  await page.locator(".prose img").nth(1).waitFor({ timeout: 5000 });
  const imgStats = await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll(".prose img")];
    await Promise.all(imgs.map(im => im.complete ? Promise.resolve() : new Promise(r => { im.onload = r; im.onerror = r; setTimeout(r, 2000); })));
    return imgs.map(im => ({ src: im.src.slice(0, 20), complete: im.complete, w: im.naturalWidth, h: im.naturalHeight }));
  });
  assert.equal(imgStats.length, 2, `Expected 2 rendered images (PNG + inline SVG), got ${imgStats.length}`);
  for (const st of imgStats) {
    assert.ok(st.complete && st.w > 0 && st.h > 0, `Image failed to load cleanly: ${JSON.stringify(st)}`);
  }

  // Verify mobile .chapnav layout (arrows visible & not clipped, >= 44px height, no horizontal overflow)
  await page.locator(".chapnav").scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  const navCheck = await page.evaluate(() => {
    const prev = document.querySelector(".chapnav-prev");
    const next = document.querySelector(".chapnav-next");
    const prevIco = prev?.querySelector(".chapnav-ico")?.getBoundingClientRect();
    const prevBtn = prev?.getBoundingClientRect();
    const nextIco = next?.querySelector(".chapnav-ico")?.getBoundingClientRect();
    const nextBtn = next?.getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      prevH: prevBtn?.height ?? 0,
      nextH: nextBtn?.height ?? 0,
      prevIcoInside: !!prevIco && !!prevBtn && prevIco.left >= prevBtn.left && prevIco.right <= prevBtn.right,
      nextIcoInside: !!nextIco && !!nextBtn && nextIco.left >= nextBtn.left && nextIco.right <= nextBtn.right,
    };
  });
  assert.equal(navCheck.overflow, false, "Mobile reader should not overflow horizontally");
  assert.ok(navCheck.prevH >= 44 && navCheck.nextH >= 44, `Chapter nav buttons must be >= 44px tall: ${JSON.stringify(navCheck)}`);
  assert.ok(navCheck.prevIcoInside && navCheck.nextIcoInside, `Chapter nav arrows must not be clipped: ${JSON.stringify(navCheck)}`);
  await page.screenshot({ path: path.join(SHOT_DIR, "mobile-chapnav.png") });

  // Return to Library and test Back-button navigation across top-level tabs & Settings sub-views
  await page.locator(".rbar a.icon").click();
  await page.locator(".shelf").waitFor();

  // Ideas -> Discover -> Settings -> Back should return cleanly to Library (NOT Discover or Places!)
  await page.locator("header.bar nav a", { hasText: "Ideas" }).click();
  await page.waitForTimeout(150);
  await page.locator("header.bar nav a", { hasText: "Discover" }).click();
  await page.waitForTimeout(150);
  await page.locator("header.bar nav a", { hasText: "Settings" }).click();
  await page.locator(".setnav-row").first().waitFor();

  // Settings -> Wiser sub-view -> Back -> Settings overview -> Back -> Library!
  await page.locator(".setnav-row", { hasText: "Thoughts and lessons" }).click();
  await page.locator(".set-subhead").waitFor();
  await page.goBack();
  await page.locator(".setnav-row").first().waitFor({ timeout: 5000 });
  await page.goBack();
  await page.locator(".shelf").waitFor({ timeout: 5000 });
  assert.ok(new URL(page.url()).pathname === "/" || new URL(page.url()).pathname.endsWith("/"), `Expected Library root after Back from Settings, got ${page.url()}`);

  // Import a second book so Ideas Graph (requires >= 2 books) is enabled
  await page.locator('.lib-tools input[type="file"]').first().setInputFiles("public/classics/meditations.epub");
  await page.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 20000 });
  await page.locator(".rbar a.icon").click();
  await page.locator(".shelf").waitFor();

  // Test Ideas Graph full-screen button state (must use chip, not solid active .btn!) and full-screen Back exit
  await page.locator("header.bar nav a", { hasText: "Ideas" }).click();
  await page.getByRole("tab", { name: "Graph" }).click();
  await page.locator(".graph-toolbar").waitFor();
  const fsBtnClass = await page.locator(".graph-toolbar button", { hasText: "Full screen" }).getAttribute("class");
  assert.ok(fsBtnClass?.includes("chip") && !fsBtnClass.includes("btn"), `Full screen button should not use active .btn style when inactive, got "${fsBtnClass}"`);
  await page.screenshot({ path: path.join(SHOT_DIR, "mobile-graph.png") });

  await page.locator(".graph-toolbar button", { hasText: "Full screen" }).click();
  await page.locator(".graphbox.expanded").waitFor();
  await page.goBack();
  await page.waitForTimeout(200);
  assert.equal(await page.locator(".graphbox.expanded").count(), 0, "Back button should exit full-screen graph");

  // Test Wiser: no duplicate Today vs Daily Review + 365-thought scalability
  await page.goto(BASE_URL + "wiser", { waitUntil: "networkidle" });
  await page.locator(".wisercard").waitFor({ timeout: 10000 });
  const todayQuote = (await page.locator(".wisercard .wtext").textContent())?.trim();
  const reviewCount = await page.locator(".revcard .wtext").count();
  if (reviewCount > 0) {
    const revQuote = (await page.locator(".revcard .wtext").textContent())?.trim();
    assert.notEqual(todayQuote, revQuote, `Today and Daily Review must NEVER duplicate the same quote: "${todayQuote}"`);
  }
  await page.screenshot({ path: path.join(SHOT_DIR, "mobile-wiser.png") });

  // Seed 365 thoughts directly into IDB ops store to test 1-year scalability
  await page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("vicaria");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = db.transaction("ops", "readwrite");
    const st = tx.objectStore("ops");
    const now = Date.now();
    for (let i = 0; i < 365; i++) {
      const id = `scale-th-${i}`;
      st.put({
        id: `op-scale-${i}`,
        k: "thought",
        t: now - i * 86400000,
        d: "testdev",
        v: {
          id,
          text: i === 200 ? "Unique stoic needle about inversion and patience." : `Daily insight number ${i + 1} on compounding knowledge and judgment.`,
          by: i % 2 === 0 ? "Naval Ravikant" : "Charlie Munger",
          domain: i % 3 === 0 ? "Wisdom" : "Business",
          kind: "note",
          src: "mine",
          day: "2026-01-01",
          made: now - i * 86400000,
        },
      });
    }
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
    db.close();
  });

  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /Saved thoughts/i }).click();
  await page.locator("ul.saved li").first().waitFor();
  const initialRendered = await page.locator("ul.saved li").count();
  assert.equal(initialRendered, 25, `Expected progressive pagination to render 25 items initially, got ${initialRendered}`);

  // Search inside 365 thoughts
  await page.locator('input[placeholder*="Search thoughts"]').fill("Unique stoic needle");
  await page.waitForTimeout(100);
  const filteredCount = await page.locator("ul.saved li").count();
  assert.equal(filteredCount, 1, `Expected search across 365 thoughts to find 1 exact match, got ${filteredCount}`);

  // ===== 2. DESKTOP (1280x800, dark mode) =====
  const dctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "dark" });
  const dpage = await dctx.newPage();
  dpage.on("pageerror", e => errors.push(`desktop pageerror: ${e.message}`));
  await dpage.goto(BASE_URL + "wiser", { waitUntil: "networkidle" });
  await dpage.locator(".wisercard").waitFor({ timeout: 10000 });
  await dpage.screenshot({ path: path.join(SHOT_DIR, "desktop-wiser.png") });

  assert.equal(errors.length, 0, `Unexpected page errors:\n${errors.join("\n")}`);
  console.log("iteration4.e2e.mjs PASSED: image integrity, TOC sync, mobile chapnav, Back navigation, Graph FS, Wiser dedupe & 365-thought scale");
} finally {
  await browser.close();
}
