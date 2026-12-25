// What the reader wrote, chose or stopped stays so, whichever way they go on: a note closed by Escape or by another panel, an
// item of a shelf that is not on this device, a book when the storage is full, a video paused before it had loaded, a question
// asked twice or once more, and a conversation removed while it was being answered. All of these were lost or undone.
import { chromium } from "./engine.mjs";
import { build } from "rolldown";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clickMark, waitDrawn } from "./drawn.mjs";
const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next", tmp = mkdtempSync(join(tmpdir(), "vic-kept-"));
let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
await build({ input: "src/core/article.ts", platform: "node", output: { file: join(tmp, "a.mjs"), format: "esm", codeSplitting: false }, logLevel: "silent" });
const A = await import(join(tmp, "a.mjs")), text = "The harbour was quiet that day, and nothing happened that anyone would write down in a book. ".repeat(3);
for (const [f, title, kind, url] of [["essay", "On Labour", "article", "https://example.org/labour"], ["one", "First video", "video", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"], ["two", "Second video", "video", "https://www.youtube.com/watch?v=aaaaaaaaaaa"]])
  writeFileSync(join(tmp, `${f}.epub`), A.buildArticleEpub(Object.assign(A.articleFromText(title, [text, text, text].join("\n\n"), "Ana Ruiz", url), { kind })));
// the embed comes only after a while, as on a slow network, and writes down what it is told
const EMBED = `<!doctype html><script>window.cmds = []; addEventListener("message", e => { let d; try { d = JSON.parse(e.data); } catch { return; }
  if (d.event === "listening") setTimeout(() => parent.postMessage(JSON.stringify({ event: "onReady" }), "*"), 700); else if (d.event === "command") cmds.push(d.func); });</script>`;
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 860 } }), calls = []; let mode = "ok";
await ctx.route(/youtube(-nocookie)?\.com\/embed\//, async r => { await new Promise(ok => setTimeout(ok, 2000)); await r.fulfill({ status: 200, contentType: "text/html", body: EMBED }).catch(() => {}); }); await ctx.route(/i\.ytimg\.com/, r => r.fulfill({ status: 404, body: "" }));
await ctx.route("https://api.deepseek.com/chat/completions", async r => {
  const h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }; if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: h });
  calls.push(r.request().postData()); if (mode === "hang") { await new Promise(ok => setTimeout(ok, 8000)); return r.abort().catch(() => {}); }
  if (mode === "refuse") return r.fulfill({ status: 500, headers: h, body: "{}" });
  return r.fulfill({ status: 200, headers: h, contentType: "text/event-stream", body: `data: ${JSON.stringify({ choices: [{ delta: { content: "A quiet harbour." } }] })}\n\ndata: [DONE]\n\n` });
});
const p = await ctx.newPage(), errors = []; p.on("pageerror", e => errors.push(String(e)));
const kv = (store, key) => p.evaluate(([s, k]) => new Promise(ok => { const r = indexedDB.open("vicaria"); r.onsuccess = () => { const o = r.result.transaction(s).objectStore(s), q = k ? o.get(k) : o.getAll(); q.onsuccess = () => { r.result.close(); ok(q.result); }; }; }), [store, key]);
const notes = async () => (await kv("ops")).filter(o => o.k === "mark" && typeof o.v.note === "string").map(o => o.v.note);
await p.addInitScript(() => localStorage.setItem("vic:aikey:deepseek", "sk-mock-not-a-real-key"));
await p.goto(BASE + "/"); await p.locator('.lib-tools input[type="file"]').setInputFiles(["essay", "one", "two"].map(f => join(tmp, `${f}.epub`)));
await p.waitForFunction(() => document.querySelectorAll(".book-card").length >= 3, null, { timeout: 30000 });
const ids = Object.fromEntries((await kv("books")).map(x => [x.title, x.id])), essay = `${BASE}/book/${ids["On Labour"]}`;
const open = async url => { await p.goto(url); await p.locator(".prose [data-b]").first().waitFor(); };

// a note
await open(essay);
const n = await p.evaluate(() => { const el = [...document.querySelectorAll(".prose [data-b]")].find(e => e.textContent.length > 120), w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode(), r = document.createRange(); r.setStart(w, 4); r.setEnd(w, 21); const s = getSelection(); s.removeAllRanges(); s.addRange(r); el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); return el.dataset.b; });
if (!n) fail("no paragraph to mark"); await p.locator(".seltools .sw.green").click(); await waitDrawn(p, x => x.c === "green");
const card = p.locator(".popover.sheet");
for (const [how, leave] of [["Escape", () => p.keyboard.press("Escape")], ["Back", () => p.goBack()], ["a panel", () => p.evaluate(() => [...document.querySelectorAll(".rbar button")].find(x => /^Ask/.test(x.getAttribute("aria-label") ?? "")).click())]]) {
  await p.keyboard.press("Escape").catch(() => {}); await open(essay); await waitDrawn(p, x => x.c === "green");
  await clickMark(p, { c: "green" }); await card.waitFor(); await card.locator("textarea").fill(`Written before ${how}`); await p.waitForTimeout(150); await leave();
  await card.waitFor({ state: "detached", timeout: 3000 }).catch(() => fail(`${how} did not close the card`)); await p.waitForTimeout(400);
  if (!(await notes()).includes(`Written before ${how}`)) fail(`what was written before ${how} is lost`);
}

// a shelf with an item that has not arrived here yet
await p.goto(BASE + "/"); await p.getByRole("button", { name: /New shelf/ }).click(); await p.getByRole("textbox", { name: "Shelf name" }).fill("Physics"); await p.locator(".picks .sh-row", { hasText: "On Labour" }).click(); await p.locator(".shelfsheet .btn").click();
await p.locator(".sheetwrap").waitFor({ state: "detached" }); await p.waitForTimeout(400);
const far = "feedfacefeedface", shelves = async () => (await kv("ops")).filter(o => o.k === "doc" && o.v.key === "shelves" && o.v.id === far).sort((x, y) => y.t - x.t)[0]?.v.val;
await p.evaluate(id => new Promise(ok => { const r = indexedDB.open("vicaria"); r.onsuccess = () => { const t = r.result.transaction("ops", "readwrite"); t.objectStore("ops").put({ id: "dfar00000000.1", dev: "dfar00000000", t: Date.now(), k: "doc", v: { key: "shelves", id, val: ["Physics"] } }); t.oncomplete = () => { r.result.close(); ok(); }; }; }), far);
await p.goto(BASE + "/"); await p.locator(".shelf-bar .chip", { hasText: "Physics" }).click(); await p.waitForTimeout(1200);
await p.getByRole("button", { name: "Edit shelf" }).click(); await p.getByRole("textbox", { name: "Shelf name" }).fill("Mechanics"); await p.keyboard.press("Enter"); await p.locator(".shelf-bar .chip", { hasText: "Mechanics (1)" }).waitFor({ timeout: 5000 }).catch(() => fail("the shelf was not renamed")); await p.waitForTimeout(600);
if ((await shelves())?.join() !== "Mechanics") fail(`an item that is not on this device stands on "${await shelves()}" after its shelf was renamed`);

// a video, paused before it has loaded, and another one opened after it
const told = () => p.frames().find(f => /embed\//.test(f.url()))?.evaluate(() => window.cmds).catch(() => []);
const twice = async when => {
  await p.locator(".pl-play").first().click(); await p.locator(".pl-play").first().click();
  if (/Pause/.test(await p.locator(".pl-play").first().getAttribute("aria-label"))) fail(`paused ${when}, the player says that the video plays`);
  await p.waitForTimeout(4200);
  if (/Pause/.test(await p.locator(".pl-play").first().getAttribute("aria-label"))) fail(`paused ${when}, the video says a while later that it plays`);
  const said = await told() ?? []; if (said.lastIndexOf("playVideo") > said.lastIndexOf("pauseVideo")) fail(`a video paused ${when} started by itself: ${said}`);
};
await p.goto(`${BASE}/book/${ids["First video"]}`, { waitUntil: "commit" }); await p.locator(".pl-play").first().waitFor(); await twice("before its player came"); await twice("while it loaded");
await p.reload(); await p.locator(".pl-play").first().waitFor(); await p.locator(".pl-play").first().click(); await p.locator(`a.icon[href$="/"]`).first().click(); await p.locator(".book-card", { hasText: "Second video" }).first().click(); await p.locator(".yt-host iframe").waitFor({ timeout: 5000 }); await p.waitForTimeout(4200);
if ((await told())?.includes("playVideo")) fail("the second video plays by itself, because the first was started and left");

// a question sent twice by a quick finger, and asked once more after it failed
await open(essay); await p.getByRole("button", { name: /^Ask about/ }).click(); const q = p.getByLabel("Question"), mine = p.locator(".turn.user, .turn.me");
await q.fill("Was it quiet?"); mode = "refuse"; const was = calls.length;
await p.evaluate(() => { const e = [...document.querySelectorAll("textarea")].find(x => x.value === "Was it quiet?"); for (let i = 0; i < 2; i++) e.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
const retry = p.getByRole("button", { name: "Try again" }); await retry.waitFor({ timeout: 20000 }).catch(() => fail("no way to try again")); const spent = calls.length - was;
mode = "ok"; await retry.click(); await p.locator(".turn.ai .answer").last().waitFor({ timeout: 8000 }); await p.waitForTimeout(500);
const rows = () => p.evaluate(() => new Promise(ok => { const r = indexedDB.open("vicaria"); r.onsuccess = () => { const s = r.result.transaction("kv").objectStore("kv"), k = s.getAllKeys(), v = s.getAll(); v.onsuccess = () => { r.result.close(); ok(k.result.map((x, i) => [String(x), v.result[i]])); }; }; }));
const asked = ((await rows()).find(([k]) => k.startsWith(`chat:${ids["On Labour"]}:`))?.[1] ?? []).filter(t => t.role === "user").length;
if (asked !== 1) fail(`one question, sent twice and tried again, stands ${asked} times in the conversation (${spent} calls)`);

// a conversation removed while it is answered
await p.goto(BASE + "/ideas?tab=chat"); mode = "hang"; await p.locator(".libchat-starter").first().click(); await p.waitForTimeout(700);
await p.locator(".libchat-desk-act.danger").click(); await p.waitForTimeout(1200);
const kept = JSON.stringify((await rows()).filter(([k]) => !k.startsWith("chat:")));
if (/"turns":\[\{/.test(kept)) fail(`a conversation that was removed is back: ${kept.slice(0, 160)}`);

// the storage of the browser is full
await p.addInitScript(() => { Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); }; });
await p.goto(essay); await p.locator(".prose [data-b]").first().waitFor({ timeout: 6000 }).catch(() => fail("with the storage full, a book does not open"));
if (errors.filter(e => !/Quota|full/.test(e)).length) fail(`page errors: ${errors.join(" | ")}`);
await b.close(); rmSync(tmp, { recursive: true, force: true }); console.log(failed ? `kept e2e: ${failed} FAILED` : "kept e2e passed"); process.exit(failed ? 1 : 0);
