// The shell on a phone and on a wide window: the sections are one tap away under the thumb, step aside while reading
// down a list or typing, never cover the player, and stand along the top where there is room.
// Usage: node e2e/shell.e2e.mjs [baseUrl]
import { chromium } from "./engine.mjs";
import { seedLibrary } from "./synth-library.mjs";
const BASE = (process.argv[2] || "http://127.0.0.1:47812/vicaria/next").replace(/\/$/, "");
// mobile WebKit has no wheel: the page gets the event and the scroll that follows it
const wheel = (p, x, y) => process.env.VIC_ENGINE === "webkit" ? p.evaluate(d => { dispatchEvent(new WheelEvent("wheel", { deltaY: d })); scrollBy(0, d); }, y) : p.mouse.wheel(x, y);
let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
const b = await chromium.launch();
const box = (p, sel) => p.locator(sel).first().boundingBox();
const seen = (p, sel) => p.evaluate(s => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(), c = getComputedStyle(e); return c.visibility !== "hidden" && +c.opacity > 0.5 && r.top < innerHeight - 8 && r.bottom > 0; }, sel);
const TABS = [["Library", "/"], ["Discover", "/discover"], ["Ideas", "/ideas"], ["Places", "/places"], ["Wiser", "/wiser"]];

for (const [label, viewport, locale] of [["phone", { width: 390, height: 844 }, "en-US"], ["small phone, Spanish", { width: 360, height: 640 }, "es-ES"], ["wide", { width: 1280, height: 800 }, "en-US"]]) {
  const phone = viewport.width < 720, ctx = await b.newContext({ viewport, locale, hasTouch: phone, isMobile: phone }), p = await ctx.newPage();
  const errors = []; p.on("pageerror", e => errors.push(String(e)));
  await p.goto(BASE + "/"); await p.waitForFunction(() => performance.getEntriesByName("vic:library").length > 0, null, { timeout: 30000 });
  await seedLibrary(p, 60); await p.evaluate(() => { localStorage.removeItem("vic:lib1"); localStorage.setItem("vic:libview", "covers"); localStorage.setItem("vic:wiser:off", "1"); });
  await p.goto(BASE + "/"); await p.locator(".book-card").first().waitFor(); await p.waitForTimeout(500);

  // where they stand, and that every name fits
  const tabs = p.locator("header.bar nav a"); if (await tabs.count() !== 5) fail(`${label}: ${await tabs.count()} sections`);
  const nav = await box(p, "header.bar nav");
  if (phone ? nav.y + nav.height < viewport.height - 30 || nav.y < viewport.height * 0.8 : nav.y > 40) fail(`${label}: the sections stand at ${Math.round(nav.y)}`);
  const cut = await p.evaluate(() => [...document.querySelectorAll("header.bar nav a")].filter(a => { const s = a.querySelector("span"), r = a.getBoundingClientRect(), q = s.getBoundingClientRect(); return q.left < r.left - 1 || q.right > r.right + 1 || r.height < 44; }).map(a => a.textContent));
  if (cut.length) fail(`${label}: cut or small: ${cut.join(", ")}`);
  if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) fail(`${label}: the page scrolls sideways`);

  // each one opens its screen from the top, and only its tab is lit
  await wheel(p, 0, 600); await p.waitForTimeout(300); await wheel(p, 0, -200); await p.waitForTimeout(450);
  for (const [k, [, path]] of [...TABS.entries(), [0, TABS[0]]]) {
    await tabs.nth(k).click(); await p.waitForFunction(u => location.pathname.replace(/\/$/, "") === u.replace(/\/$/, ""), new URL(BASE + path).pathname, { timeout: 5000 }).catch(() => fail(`${label}: tab ${k} did not open ${path}`));
    await p.waitForFunction(() => scrollY === 0, null, { timeout: 1500 }).catch(() => fail(`${label}: ${path} opened part way down`));
    if (await p.locator("header.bar nav a.on").count() !== 1 || !(await tabs.nth(k).getAttribute("class")).includes("on")) fail(`${label}: the wrong tab is lit on ${path}`);
  }
  await p.locator("header.bar .gear").click(); await p.locator(".page.settings").waitFor(); await tabs.nth(0).click(); await p.locator(".book-card").first().waitFor();

  if (phone) {
    // the first covers are on the first screen
    const first = await box(p, ".book-card"); if (first.y > viewport.height * 0.45) fail(`${label}: the first cover starts at ${Math.round(first.y)} of ${viewport.height}`);
    // reading down it steps aside, back up it returns; the tab that is open goes to the top
    for (let k = 0; k < 6; k++) { await wheel(p, 0, 120); await p.waitForTimeout(40); } await p.waitForTimeout(450);
    if (await seen(p, "header.bar nav")) fail(`${label}: the sections stay over the list while reading down`);
    for (let k = 0; k < 3; k++) { await wheel(p, 0, -60); await p.waitForTimeout(40); } await p.waitForTimeout(450);
    if (!await seen(p, "header.bar nav")) fail(`${label}: the sections do not come back`);
    await tabs.nth(0).click(); await p.waitForFunction(() => scrollY === 0, null, { timeout: 3000 }).catch(() => fail(`${label}: the open tab does not go to the top`));
    if ((await p.evaluate(() => history.length)) > 30) fail(`${label}: tabs pile up in the history`);
    // the search opens over the whole row and makes room for the keyboard
    const find = p.locator(".lib-tools .find input"), shut = await find.boundingBox(); if (shut.width > 60) fail(`${label}: the search is open at rest`);
    await find.click(); await p.waitForTimeout(100); const open = await find.boundingBox(); if (open.width < viewport.width - 60) fail(`${label}: the search opens to ${Math.round(open.width)} px`);
    if (await seen(p, "header.bar nav")) fail(`${label}: the sections stand over the keyboard`);
    const title = (await p.locator(".book-card .t").nth(3).innerText()).trim(); await find.fill(title); await p.waitForTimeout(200);
    if (!(await p.locator(".book-card .t").allInnerTexts()).some(x => x.trim() === title)) fail(`${label}: the search does not find "${title}"`);
    await p.evaluate(() => document.activeElement.blur()); if (!await p.locator(".lib-tools.open").count()) fail(`${label}: what was searched for is hidden`);
    // a button under the field is where the finger went down: the tabs wait for the tap to end
    const [there, after] = await p.evaluate(async () => { const f = document.querySelector(".lib-tools .find input"); f.focus(); await new Promise(r => setTimeout(r, 400)); const tabs = () => getComputedStyle(document.body).getPropertyValue("--tabs").trim(); f.blur(); await new Promise(r => requestAnimationFrame(r)); const a = tabs(); await new Promise(r => setTimeout(r, 600)); return [a, tabs()]; });
    if (there !== "0px" || after === "0px") fail(`${label}: the tabs come back under the finger (${there}, then ${after})`);
    await find.fill(""); await p.evaluate(() => document.activeElement.blur()); await p.waitForTimeout(100); if ((await find.boundingBox()).width > 60) fail(`${label}: the search stays open`);
  }
  // the order is one tap away on every screen
  await p.locator(".sortby select").selectOption("title"); await p.waitForTimeout(200);
  const names = await p.locator(".book-card .t").allTextContents(), key = s => s.toLowerCase().replace(/^(the|a|an) /, ""); if (names.slice(0, 10).some((n, i, l) => i && key(l[i - 1]) > key(n))) fail(`${label}: not sorted by title: ${names.slice(0, 4).join(" | ")}`);
  if (errors.length) fail(`${label}: page errors: ${errors.join(" | ")}`);
  await ctx.close();
}
await b.close(); console.log(failed ? `${failed} FAILED` : "shell e2e passed"); process.exit(failed ? 1 : 0);
