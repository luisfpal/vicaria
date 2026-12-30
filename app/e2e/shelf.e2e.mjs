// Remove, undo, Recently removed, restore: the book comes back with its highlights.
import { chromium, row } from "./engine.mjs";
import { drawn, waitDrawn } from "./drawn.mjs";
const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
const SHOTS = process.argv[3] || "";
const b = await chromium.launch(); let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
for (const [label, viewport] of [["desktop", { width: 1280, height: 860 }], ["phone", { width: 390, height: 844 }]]) {
  const ctx = await b.newContext({ viewport }); const p = await ctx.newPage();
  const errors = []; p.on("pageerror", e => errors.push(String(e)));
  await p.goto(BASE + "/");
  await p.locator('.lib-tools input[type="file"]').setInputFiles("public/classics/meditations.epub");
  await p.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 30000 });
  const id = p.url().match(/\/book\/([0-9a-f]{16})/)?.[1];
  // a highlight to carry through
  await p.locator(".prose [data-b]").first().waitFor();
  await p.evaluate(() => { const el = [...document.querySelectorAll(".prose [data-b]")].find(e => e.textContent.length > 80); const t = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode(); const r = document.createRange(); r.setStart(t, 0); r.setEnd(t, Math.min(20, t.data.length)); getSelection().removeAllRanges(); getSelection().addRange(r); el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); });
  await p.locator(".seltools .sw.blue").click();
  if (!await waitDrawn(p, x => x.c === "blue")) fail(`${label}: highlight not made`);
  await p.goto(BASE + "/");
  await p.locator(".card-more").first().click();
  await row(p, "Remove");
  await p.locator(".toast", { hasText: "Removed" }).waitFor();
  await p.locator(".toast button", { hasText: "Undo" }).click();
  await p.locator(`a.book-card[href$="${id}"]`).waitFor({ timeout: 8000 }).catch(() => fail(`${label}: Undo did not bring the book back`));
  await p.locator(".card-more").first().click();
  await row(p, "Remove");
  await p.locator(".toast", { hasText: "Removed" }).waitFor(); // the removal is stored once the toast shows
  await p.goto(`${BASE}/settings`);
  await p.locator("#deleted-books summary").waitFor({ timeout: 5000 }).catch(() => fail(`${label}: Deleted books section not shown`));
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/shelf_${label}_removed.png`, fullPage: true });
  await p.goto(BASE + "/"); await p.waitForTimeout(400);
  if (await p.locator(`a.book-card[href$="${id}"]`).count()) fail(`${label}: removed book still on the shelf`);
  await p.goto(`${BASE}/settings`);
  await p.locator("#deleted-books summary").click();
  await p.getByRole("button", { name: "Restore" }).click();
  await p.locator(".toast", { hasText: "is back" }).waitFor({ timeout: 8000 }).catch(() => fail(`${label}: restore failed`));
  await p.goto(`${BASE}/book/${id}`); await p.locator(".prose [data-b]").first().waitFor();
  if (!await waitDrawn(p, x => x.c === "blue", 5000)) fail(`${label}: highlight lost after restore`);
  // a shelf, with an item and without any, goes with one tap, and one tap brings it back with what stood on it
  const chip = p.locator(".shelf-bar .chip", { hasText: "Stoics" }), gone = p.locator(".shelf-acts").getByRole("button", { name: "Remove shelf" });
  for (const full of [true, false]) {
    await p.goto(BASE + "/"); await p.getByRole("button", { name: /New shelf/ }).click(); await p.getByRole("textbox", { name: "Shelf name" }).fill("Stoics");
    if (full) await p.locator(".picks .sh-row").first().click();
    await p.locator(".shelfsheet button[type=submit]").click(); await p.locator(".sheetwrap").waitFor({ state: "detached" });
    await gone.click({ timeout: 4000 }).catch(() => fail(`${label}: ${full ? "a" : "an empty"} shelf shows no way to remove it`));
    await chip.waitFor({ state: "detached", timeout: 3000 }).catch(() => fail(`${label}: the shelf stayed after it was removed`));
    await p.locator(".toast button", { hasText: "Undo" }).click(); await chip.waitFor({ timeout: 3000 }).catch(() => fail(`${label}: Undo did not bring the shelf back`));
    if (!(await chip.textContent()).includes(full ? "(1)" : "(0)")) fail(`${label}: after Undo the shelf says "${await chip.textContent()}"`);
    await gone.click(); await chip.waitFor({ state: "detached" }); await p.waitForTimeout(400); await p.reload(); await p.locator(".shelf-bar").waitFor(); await p.waitForTimeout(700);
    if (await chip.count()) fail(`${label}: the removed shelf came back`);
  }
  // the ways out are never under something else: the cross of a sheet with a mouse too, a new bookmark's Remove, the
  // chat's field while a message is on screen
  await p.locator(".card-more").first().click(); if (viewport.width < 700) await p.locator(".sh-x").click(); else await p.keyboard.press("Escape"); await p.locator(".sheetwrap").waitFor({ state: "detached", timeout: 3000 }).catch(() => fail(`${label}: the cross does not close a sheet`));
  await p.goto(`${BASE}/book/${id}`); await p.locator(".prose [data-b]").first().waitFor(); await p.locator(".rbar > button").last().click(); await row(p, "Bookmark here");
  await p.locator(".popover.sheet").getByRole("button", { name: "Remove", exact: true }).click({ timeout: 2000 }).catch(() => fail(`${label}: a new bookmark cannot be removed at once`));
  await p.locator(".popover.sheet").waitFor({ state: "detached", timeout: 3000 }).catch(() => fail(`${label}: the bookmark's sheet stayed`));
  await p.goto(BASE + "/ideas?tab=chat"); await p.getByRole("button", { name: /disagree/ }).first().click(); await p.locator(".toast").first().waitFor();
  const into = await p.evaluate(() => Math.round(document.querySelector(".toasts").getBoundingClientRect().bottom - document.querySelector(".libchat-composer").getBoundingClientRect().top));
  if (into > 0) fail(`${label}: a message lies ${into} px into the chat's field`);
  if (errors.length) fail(`${label}: page errors ${errors.join(" | ")}`);
  console.log(`${label}: ok`); await ctx.close();
}
await b.close();
if (failed) { console.error("shelf e2e FAILED"); process.exit(1); }
console.log("shelf e2e passed");
