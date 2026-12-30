// End to end: highlight in every color and style, note, sticky note, bookmarks (selection and ribbon), loved, tags,
// the marks panel with filters, remove and undo, reload keeps everything. Desktop and phone sizes, with screenshots.
// Usage: node e2e/marks.e2e.mjs [baseUrl] [shotsDir]
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { chromium, tool } from "./engine.mjs";
import { drawn, waitDrawn, clickMark } from "./drawn.mjs";
import { mkdirSync } from "node:fs";
const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
const SHOTS = process.argv[3] || "";
const failures = [];
const fail = m => { console.error("FAIL " + m); failures.push(m); process.exitCode = 1; };
// the last line names every failure, so a log cut to its tail still says what went wrong
process.on("exit", () => { if (failures.length) console.error(`failures (${failures.length}): ${failures.join(" || ")}`); });
const b = await chromium.launch();
async function select(p, block, from, len, low = false) {
  await p.evaluate(b => { document.querySelector(`.prose [data-b="${b}"]`).scrollIntoView({ block: "center" }); }, block);
  if (low) await p.evaluate(b => scrollBy(0, document.querySelector(`.prose [data-b="${b}"]`).getBoundingClientRect().top - innerHeight + 40), block); // its first line is the last on screen
  await p.waitForTimeout(100);
  await p.evaluate(({ block, from, len }) => {
    const el = document.querySelector(`.prose [data-b="${block}"]`);
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n, off = 0, s, e;
    while ((n = w.nextNode())) { const L = n.data.length; if (!s && from < off + L) s = [n, from - off]; if (!e && from + len <= off + L) { e = [n, from + len - off]; break; } off += L; }
    const r = document.createRange(); r.setStart(...s); r.setEnd(...e);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  }, { block, from, len });
  await p.locator(".seltools").waitFor({ timeout: 3000 });
}
// "contrast" runs with prefers-contrast: more, where marks are drawn as elements instead of CSS highlights
for (const [label, viewport] of [["desktop", { width: 1280, height: 860 }], ["phone", { width: 390, height: 844 }], ["contrast", { width: 1280, height: 860 }]]) {
  const ctx = await b.newContext({ viewport, deviceScaleFactor: label === "phone" ? 3 : 1, hasTouch: label === "phone", contrast: label === "contrast" ? "more" : "no-preference" });
  const p = await ctx.newPage();
  const errors = []; p.on("pageerror", e => errors.push(String(e)));
  await p.goto(BASE + "/");
  await p.locator('.lib-tools input[type="file"]').setInputFiles("public/classics/meditations.epub");
  await p.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 30000 });
  const id = p.url().match(/\/book\/([0-9a-f]{16})/)?.[1];
  await p.locator(".prose [data-b]").first().waitFor();
  const blocks = await p.evaluate(() => [...document.querySelectorAll(".prose [data-b]")].filter(e => (e.textContent || "").length > 120).slice(0, 8).map(e => +e.dataset.b));
  if (blocks.length < 6) { fail(`${label}: not enough long paragraphs`); continue; }
  const colors = ["yellow", "green", "blue", "pink", "purple", "orange"];
  for (let i = 0; i < 6; i++) { await select(p, blocks[i % 3], 10 + (i % 2) * 50, 30); await p.locator(`.seltools .sw.${colors[i]}`).click(); if (!await waitDrawn(p, x => x.c === colors[i])) fail(`${label}: ${colors[i]} highlight not drawn`); }
  // every selection above starts and ends inside a word: what is kept is whole words, with no space around them
  const cut = await p.evaluate(() => new Promise((ok, no) => { const r = indexedDB.open("vicaria"); r.onerror = no; r.onsuccess = () => { const q = r.result.transaction("ops").objectStore("ops").getAll(); q.onsuccess = () => ok(q.result.map(o => o.v?.set?.at).filter(a => a?.exact && a.offset !== a.endOffset).filter(a => /[a-z]$/i.test(a.prefix) && /^[a-z]/i.test(a.exact) || /[a-z]$/i.test(a.exact) && /^[a-z]/i.test(a.suffix) || a.exact !== a.exact.trim()).map(a => a.exact)); }; }));
  if (cut.length) fail(`${label}: ${cut.length} highlight(s) cut inside a word: ${cut[0]}`);
  // style: underline on the first mark
  if (!await clickMark(p, { c: "yellow" })) fail(`${label}: no yellow mark to tap`);
  await p.locator(".popover.sheet").waitFor({ timeout: 3000 }).catch(() => fail(`${label}: tapping a highlight did not open it`));
  await p.locator('.popover.sheet .st.underline').click();
  if (!await waitDrawn(p, x => x.s === "underline")) fail(`${label}: underline style not drawn`);
  // note + tag + loved on it
  await p.locator(".popover.sheet textarea").fill("A long note.\n".repeat(40));
  await p.locator(".popover.sheet .tagchips button").last().click();
  await p.locator(".popover.sheet .tagin").fill("stoic"); await p.locator(".popover.sheet .tagin").press("Enter");
  await p.locator(".popover.sheet .chip", { hasText: "Loved" }).click();
  await p.locator(".popover.sheet .btn", { hasText: "Done" }).click();
  // typing a note and going straight to Done (which also blurs the box) writes it once
  const noteOps = () => p.evaluate(() => new Promise((ok, no) => { const r = indexedDB.open("vicaria"); r.onerror = no; r.onsuccess = () => { const q = r.result.transaction("ops").objectStore("ops").getAll(); q.onsuccess = () => { ok(q.result.filter(o => typeof o.v?.note === "string").length); r.result.close(); }; }; }));
  const before = await noteOps();
  if (!await clickMark(p, { c: "green" })) fail(`${label}: no green mark to tap`);
  await p.locator(".popover.sheet textarea").fill("Once.");
  await p.locator(".popover.sheet .btn", { hasText: "Done" }).click();
  await p.waitForTimeout(400);
  if (await noteOps() !== before + 1) fail(`${label}: one note was written ${await noteOps() - before} times`);
  // Back closes the card of a mark, and a new note, and not the book; what was written stays a note, unless it is cancelled
  const card = p.locator(".popover.sheet"), stay = async what => { await card.waitFor({ state: "detached", timeout: 3000 }).catch(() => fail(`${label}: Back did not close ${what}`)); if (!/\/book\//.test(p.url())) fail(`${label}: Back left the book instead of closing ${what}`); };
  await clickMark(p, { c: "green" }); await card.waitFor(); await p.waitForTimeout(150); await p.goBack(); await stay("the card of a mark");
  for (const [how, more] of [["Back", 1], ["Cancel", 0]]) {
    const n = await noteOps(); await select(p, blocks[4], 0, 12); await p.locator(".seltools button", { hasText: "Note" }).click();
    await card.locator("textarea").fill("Half a thought"); await p.waitForTimeout(150);
    if (how === "Back") await p.goBack(); else await card.locator("button", { hasText: "Cancel" }).click();
    await stay("a new note"); await p.waitForTimeout(400); if (await noteOps() - n !== more) fail(`${label}: ${how} on a new note wrote ${await noteOps() - n} notes`);
  }
  // looking a word up: a curly apostrophe finds the word, and Back closes the look-up without leaving the book
  const asked = []; await p.route("**/api/v2/entries/**", r => { asked.push(decodeURIComponent(new URL(r.request().url()).pathname.split("/").pop())); return r.fulfill({ json: [{ word: "couldn't", meanings: [{ partOfSpeech: "verb", definitions: [{ definition: "could not" }] }] }] }); });
  await p.evaluate(b => { document.querySelector(`.prose [data-b="${b}"]`).firstChild.before("couldn\u2019t "); }, blocks[5]);
  const sheet = p.locator(".lookup-sheet"), lookUp = async () => { await select(p, blocks[5], 0, 8); await p.locator(".seltools button", { hasText: "Look up" }).click(); await sheet.waitFor({ timeout: 5000 }); };
  await lookUp(); await sheet.getByText("could not").waitFor({ timeout: 3000 }).catch(() => fail(`${label}: no meaning for couldn\u2019t`));
  if (asked[0] !== "couldn't") fail(`${label}: the dictionary was asked for ${JSON.stringify(asked[0])}`);
  const inBook = async what => { await p.waitForTimeout(300); if (!/\/book\//.test(p.url()) || !await p.locator(".prose [data-b]").count()) { fail(`${label}: Back ${what} left the book`); await p.goto(`${BASE}/book/${id}`); await p.locator(".prose [data-b]").first().waitFor(); } };
  await p.goBack(); await inBook("over the look-up"); if (await sheet.count()) fail(`${label}: Back did not close the look-up`);
  // closed by its own button it leaves nothing behind: the next Back is a real one
  const steps = () => p.evaluate(() => history.state?.vicOverlay ?? false);
  await lookUp(); await p.waitForTimeout(100); if (!await steps()) fail(`${label}: the look-up takes no step`);
  await sheet.getByRole("button", { name: "Close" }).click(); await p.waitForTimeout(300); if (await steps() || await sheet.count()) fail(`${label}: the closed look-up is still in the history`);
  // a word already highlighted can be looked up too, from its card
  if (!await clickMark(p, { c: "pink" })) fail(`${label}: no pink mark to tap`);
  await p.locator(".popover.sheet .chip", { hasText: "Look up" }).click(); await sheet.waitFor({ timeout: 5000 }).catch(() => fail(`${label}: a highlight cannot be looked up`));
  if (await p.locator(".popover.sheet").count()) fail(`${label}: the highlight's card stayed over the look-up`); await sheet.getByRole("button", { name: "Close" }).click(); await p.waitForTimeout(300);
  // a phrase is explained at once: no screen that only says which button to press
  await select(p, blocks[4], 5, 40); await p.locator(".seltools button", { hasText: "Look up" }).click(); await sheet.waitFor({ timeout: 5000 });
  await sheet.locator(".chip", { hasText: "Define" }).click(); await sheet.getByText("Add an AI key").waitFor({ timeout: 3000 }).catch(() => fail(`${label}: a phrase with no AI does not say what is missing`));
  if (await sheet.getByRole("button", { name: /Explain in context/ }).count()) fail(`${label}: a button that cannot work is offered`); await sheet.getByRole("button", { name: "Close" }).click(); await p.waitForTimeout(300);
  // a message never covers the tools of a selection
  await select(p, blocks[4], 5, 20); await p.evaluate(() => { navigator.clipboard.writeText = async () => {}; }); await p.locator(".seltools button", { hasText: "Copy" }).click(); await p.locator(".toast").first().waitFor({ timeout: 3000 });
  await select(p, blocks[4], 5, 20); await p.waitForTimeout(300);
  const over = await p.evaluate(() => { const a = document.querySelector(".toast")?.getBoundingClientRect(), b = document.querySelector(".seltools")?.getBoundingClientRect(); return !a ? "no message" : !b ? "no tools" : a.top < b.bottom && b.top < a.bottom && a.left < b.right && b.left < a.right ? "covered" : ""; });
  if (over) fail(`${label}: message over the selection's tools: ${over}`); await p.keyboard.press("Escape"); await p.evaluate(() => getSelection().removeAllRanges()); await p.waitForTimeout(200);
  // what is read beside an open drawer stays on screen when the drawer closes, by its button or by Back
  for (const how of ["Back", "its button"]) {
    await tool(p, "Marks"); await p.locator(".marks").waitFor(); await p.waitForTimeout(100);
    await p.evaluate(() => scrollBy(0, 700)); await p.waitForTimeout(300); const y = await p.evaluate(() => scrollY);
    if (how === "Back") await p.goBack(); else await p.locator(".panel .ptop .icon").click();
    await p.waitForTimeout(400); const now = await p.evaluate(() => scrollY); if (await p.locator(".marks").count() || Math.abs(now - y) > 2) fail(`${label}: closed by ${how}, the page went from ${y} to ${now}`);
  }
  await p.goBack(); await p.waitForTimeout(500); if (/\/book\//.test(p.url())) fail(`${label}: Back after closing the marks stays in the book`);
  await p.goForward(); await p.waitForURL(/\/book\//); await p.locator(".prose [data-b]").first().waitFor(); await p.waitForTimeout(300);
  // sticky note from a selection at the very bottom of the screen: the card's buttons are on screen all the same
  await select(p, blocks[4], 5, 20, true); await p.locator(".seltools button", { hasText: "Note" }).click();
  const low = await p.evaluate(() => Math.round(document.querySelector(".popover.sheet").getBoundingClientRect().bottom - innerHeight)); if (low > -8) fail(`${label}: the note card ends ${low} px past the screen`);
  await p.locator(".popover.sheet label.check input").check();
  await p.locator(".popover.sheet textarea").fill("Remember this when rereading book two.");
  await p.locator(".popover.sheet .btn", { hasText: "Save" }).click();
  await p.locator(".stickycard").first().waitFor({ timeout: 3000 }).catch(async () => fail(`${label}: sticky note not in the margin ${await p.evaluate(() => JSON.stringify([...document.querySelectorAll(".stickycard")].map(e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height, getComputedStyle(e).display]; })))}`));
  // bookmarks come from the ribbon (the selection toolbar keeps six actions in two rows on a phone)
  await p.evaluate(b => document.querySelector(`.prose [data-b="${b}"]`).scrollIntoView({ block: "start" }), blocks[5]); await p.waitForTimeout(300);
  await tool(p, "Bookmark here");
  await p.locator(".popover.sheet").getByRole("button", { name: "Done" }).click({ timeout: 3000 }).catch(() => fail(`${label}: a new bookmark does not open to be named, or something lies on its Done`));
  await p.evaluate(() => scrollBy(0, 900)); await p.waitForTimeout(300);
  await tool(p, "Bookmark here");
  await p.waitForTimeout(400);
  // a tap on the text while the tag field is open closes the tools
  await select(p, blocks[6] ?? blocks[3], 0, 18); await p.locator(".seltools button", { hasText: "Tag" }).click(); await p.waitForTimeout(500);
  await p.evaluate(b => document.querySelector(`.prose [data-b="${b}"]`).dispatchEvent(new PointerEvent("pointerup", { bubbles: true })), blocks[5]); await p.waitForTimeout(500);
  if (await p.locator(".seltools").count()) fail(`${label}: a tap elsewhere left the tag field open`);
  // a new tag while highlighting: Tag, type it, Enter
  await select(p, blocks[6] ?? blocks[3], 0, 18); await p.locator(".seltools button", { hasText: "Tag" }).click();
  await p.waitForTimeout(700); await p.keyboard.type("rereading", { delay: 60 }); await p.waitForTimeout(500); // at a person's pace
  if (!await p.locator(".seltools input.tagnew").count()) fail(`${label}: the tag field closed while a tag was being typed`); await p.keyboard.press("Enter");
  await p.waitForFunction(() => new Promise(ok => { const r = indexedDB.open("vicaria"); r.onsuccess = () => { const q = r.result.transaction("ops").objectStore("ops").getAll(); q.onsuccess = () => { ok(q.result.some(o => o.v?.tag === "rereading")); r.result.close(); }; }; }), null, { timeout: 4000 })
    .catch(() => fail(`${label}: a new tag typed while highlighting was not saved`));
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.evaluate(b => document.querySelector(`.prose [data-b="${b}"]`).scrollIntoView({ block: "start" }), blocks[0]); await p.evaluate(() => scrollBy(0, -80)); await p.waitForTimeout(200); await p.screenshot({ path: `${SHOTS}/marks_${label}_page.png` }); }
  // panel: counts and filters
  await tool(p, "Marks");
  await p.locator(".marks .fchips[role='tablist']").waitFor();
  const chipText = await p.locator(".marks .fchips[role='tablist']").innerText();
  for (const want of ["All", "Highlight", "Idea", "Quote", "Question", "Word", "Important", "Notes", "Sticky", "Bookmarks", "Loved"]) if (!chipText.includes(want)) fail(`${label}: filter "${want}" missing in "${chipText.replace(/\n/g, " ")}"`);
  await p.locator(".marks .fchips[role='tablist'] .chip", { hasText: "Bookmarks" }).click();
  const bms = await p.locator(".marks .hits li").count();
  if (bms !== 2) fail(`${label}: ${bms} bookmarks listed, want 2`);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/marks_${label}_panel.png` });
  await p.locator(".panel .ptop .icon").click();
  // remove the green highlight, undo
  await clickMark(p, { c: "green" });
  await p.locator(".popover.sheet .danger", { hasText: "Remove" }).click();
  await p.waitForTimeout(300);
  if ((await drawn(p)).some(x => x.c === "green")) fail(`${label}: green highlight still drawn after Remove`);
  await p.locator(".toast button", { hasText: "Undo" }).click();
  if (!await waitDrawn(p, x => x.c === "green")) fail(`${label}: Undo did not bring the highlight back`);
  // reload keeps all of it
  await p.reload(); await p.locator(".prose [data-b]").first().waitFor(); await p.waitForTimeout(500);
  await p.evaluate(b => document.querySelector(`.prose [data-b="${b}"]`).scrollIntoView(), blocks[0]);
  const d = await drawn(p);
  const after = { marks: d.length, sticky: await p.locator(".stickycard").count(), notes: d.filter(x => x.n).length, mode: await p.evaluate(() => (window.__vicPainted?.() ?? []).length ? "highlight" : "elements") };
  if (after.mode !== (label === "contrast" ? "elements" : "highlight")) fail(`${label}: marks drawn as ${after.mode}`);
  if (after.marks < 7 || after.sticky < 1 || after.notes < 2) fail(`${label}: after reload ${JSON.stringify(after)}`);
  // Places: bookmarks from every book, and one tap goes back to the spot
  await p.goto(`${BASE}/places`); await p.locator(".places").waitFor();
  await p.locator(".plist li").first().waitFor({ timeout: 4000 }).catch(() => fail(`${label}: Places is empty`));
  const nb = await p.locator(".plist li").count(); if (nb < 2) fail(`${label}: Places shows ${nb} bookmarks`);
  const navOk = await p.evaluate(() => { const n = document.querySelector(".bar"); return n.scrollWidth <= n.clientWidth + 1; }); if (!navOk) fail(`${label}: top bar overflows`);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/marks_${label}_places.png` });
  await p.locator(".plist li button").first().click(); await p.locator(".prose [data-b]").first().waitFor();
  if (!/\/book\/[0-9a-f]{16}\?s=\d+&b=\d+/.test(p.url())) fail(`${label}: place did not open its spot (${p.url()})`);
  // export: the zip holds a Markdown file with the color names and notes, and the Web Annotation file
  await p.goto(`${BASE}/settings`);
  const [dl] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "Export marks" }).click()]);
  const zip = unzipSync(new Uint8Array(readFileSync(await dl.path())));
  const md = Object.keys(zip).find(k => k.endsWith(".md")), anno = zip["annotations.jsonld"];
  if (!md || !anno) fail(`${label}: export is missing files (${Object.keys(zip)})`);
  else { const t = strFromU8(zip[md]); if (!/## Bookmarks/.test(t) || !/\*Idea|\*Question|\*Highlight/.test(t)) fail(`${label}: export Markdown lacks bookmarks or color names`); if (JSON.parse(strFromU8(anno)).total < 7) fail(`${label}: export has too few annotations`); }
  if (errors.length) fail(`${label}: page errors ${errors.join(" | ")}`);
  console.log(`${label}: ${JSON.stringify(after)}`);
  await ctx.close();
}
await b.close();
console.log(process.exitCode ? "marks e2e FAILED" : "marks e2e passed");
