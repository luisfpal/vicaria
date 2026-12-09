// A reader who does everything wrong, on purpose: the same book twice, a corrupt file, an empty one, a text file, a
// giant note, absurd tags, Listen hammered, a book deleted and restored, two tabs at once, Ask with no network,
// Back pressed again and again. Records what the screen said for each and every page error. Seeded profile.
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { voiceTap, seededBook, aiKey } from "../lib/senses.mjs";

const r = { steps: [] };
const say = (name, v) => r.steps.push({ name, ...v });
export default async ({ page, ctx, base, out, shot }) => {
  await voiceTap(ctx, { paceMs: 800 });
  await aiKey(ctx);
  const errs = []; page.on("pageerror", e => errs.push(String(e).slice(0, 200)));
  const toasts = () => page.locator(".toast span").allInnerTexts().then(x => x.join(" | "));
  const files = join(out, "files"); mkdirSync(files, { recursive: true });
  writeFileSync(join(files, "corrupt.epub"), Buffer.from("PK\u0003\u0004 this is not a book at all ".repeat(50)));
  writeFileSync(join(files, "empty.epub"), Buffer.alloc(0));
  writeFileSync(join(files, "notes.txt"), "just some text");
  writeFileSync(join(files, "Meditations.epub"), readFileSync(new URL("../../../tests/corpus/meditations-se.epub", import.meta.url)));
  const count = () => page.evaluate(() => new Promise(ok => { const q = indexedDB.open("vicaria"); q.onsuccess = () => { const c = q.result.transaction("books").objectStore("books").count(); c.onsuccess = () => { ok(c.result); q.result.close(); }; }; }));
  const pick = async names => { await page.goto(base + "/"); await page.waitForTimeout(800); await page.locator('.lib-tools input[type="file"]').setInputFiles(names.map(n => join(files, n))); await page.waitForTimeout(4000); };

  await page.goto(base + "/"); await page.waitForTimeout(1000);
  const n0 = await count();
  await pick(["Meditations.epub"]); say("same book twice", { books: (await count()) - n0, toast: await toasts(), url: page.url().split("/").slice(-2).join("/") });
  await pick(["corrupt.epub", "empty.epub", "notes.txt"]); say("corrupt, empty and text files", { books: (await count()) - n0, toast: await toasts() }); await shot("bad-files");

  // a giant note and absurd tags
  const book = seededBook("Meditations");
  const open = async () => { await page.goto(`${base}/book/${book}`); await page.locator("[data-b]").first().waitFor(); await page.waitForTimeout(500); };
  await open();
  const p = page.locator("p[data-b]").nth(6); await p.scrollIntoViewIfNeeded(); await p.dblclick({ position: { x: 30, y: 8 } });
  await page.locator(".seltools button", { hasText: "Note" }).click();
  await page.locator(".popover.sheet textarea").fill("x".repeat(70000));
  say("70,000-character note", { saveDisabled: await page.locator(".popover.sheet .btn", { hasText: "Save" }).isDisabled(), hint: await page.locator(".popover.sheet small").innerText().catch(() => "") });
  await page.keyboard.press("Escape"); await page.locator(".popover.sheet .link", { hasText: "Cancel" }).click().catch(() => {});
  await p.dblclick({ position: { x: 30, y: 8 } });
  await page.locator(".seltools button", { hasText: "Tag" }).click();
  await page.locator(".seltools input.tagnew").fill("🔥".repeat(30) + " a very long tag name that goes on and on and on"); await page.keyboard.press("Enter");
  await page.waitForTimeout(800); say("emoji and very long tag", { toast: await toasts() }); await shot("long-tag");

  // Listen hammered
  await open();
  const listenBtn = page.getByRole("button", { name: "Listen", exact: true }).first();
  for (let i = 0; i < 12; i++) { await listenBtn.click().catch(() => {}); await page.waitForTimeout(60); }
  await page.waitForTimeout(2500);
  say("Listen pressed 12 times fast", { bar: await page.locator(".listenbar").count(), saidLast: await page.evaluate(() => window.__said?.length ?? 0) });
  await page.getByRole("button", { name: "Stop reading aloud" }).click().catch(() => {});

  // delete and restore
  await page.goto(base + "/"); await page.waitForTimeout(1000);
  const before = await count();
  await page.locator(".card-more").first().click(); await page.getByRole("button", { name: "Remove" }).click();
  await page.waitForTimeout(600); const removedToast = await toasts();
  await page.locator(".toast button", { hasText: "Undo" }).click().catch(() => {}); await page.waitForTimeout(1500);
  say("remove, then Undo", { before, after: await count(), toast: removedToast });

  // two tabs
  const p2 = await ctx.newPage(); p2.on("pageerror", e => errs.push("tab2: " + String(e).slice(0, 200)));
  await p2.goto(`${base}/book/${book}`); await p2.locator("[data-b]").first().waitFor();
  await open();
  const q = page.locator("p[data-b]").nth(8); await q.scrollIntoViewIfNeeded(); await q.dblclick({ position: { x: 30, y: 8 } });
  await page.locator(".seltools .sw").nth(2).click(); await page.waitForTimeout(2000);
  const marksIn = pg => pg.evaluate(() => CSS.highlights ? [...CSS.highlights.keys()].length : -1);
  say("highlight in one tab", { highlightLayersTab1: await marksIn(page), highlightLayersTab2: await marksIn(p2) });
  await p2.close();

  // Ask offline
  await open(); await page.locator("button.icon.ask").click(); await page.waitForTimeout(700);
  await ctx.setOffline(true);
  await page.getByRole("textbox", { name: "Question" }).fill("What is the first lesson?");
  await page.getByRole("button", { name: "Ask", exact: true }).last().click(); await page.waitForTimeout(5000);
  say("Ask with no network", { answer: (await page.evaluate(() => [...document.querySelectorAll(".panel .turn.ai")].pop()?.innerText || "")).slice(0, 200) });
  await shot("offline-ask");
  await ctx.setOffline(false);

  // Back, again and again
  await page.goto(base + "/"); for (const path of ["/ideas", "/places", "/discover", "/settings", `/book/${book}`]) { await page.goto(base + path); await page.waitForTimeout(300); }
  for (let i = 0; i < 8; i++) { await page.goBack().catch(() => {}); await page.waitForTimeout(150); }
  await page.waitForTimeout(800); say("Back pressed 8 times", { url: page.url().replace(base, "") || "/" });

  r.pageErrors = errs;
  console.log(JSON.stringify(r, null, 1));
};
const step = n => r.steps.find(s => s.name === n) || {};
export const checks = [
  ["no page errors", () => !r.pageErrors?.length || r.pageErrors.join(" | ")],
  ["the same book again is not added twice, and the reader is told", () => (step("same book twice").books === 0 && /already in your library/.test(step("same book twice").toast)) || JSON.stringify(step("same book twice"))],
  ["an empty file says it is empty", () => /empty\.epub is empty|^empty is empty|empty is empty/.test(step("corrupt, empty and text files").toast || "") || step("corrupt, empty and text files").toast],
  ["remove then Undo keeps every book", () => step("remove, then Undo").after === step("remove, then Undo").before || JSON.stringify(step("remove, then Undo"))],
];
