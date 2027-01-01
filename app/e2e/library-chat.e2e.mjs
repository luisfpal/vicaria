// "Where do my sources disagree?" over an essay, an episode, a post and a book: every kind is searched, the AI gets
// only numbered passages with what each source is, and a tap on a source opens the very passage.
// Usage: node e2e/library-chat.e2e.mjs [baseUrl]
import { chromium } from "./engine.mjs";
import { build } from "rolldown";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const BASE = (process.argv[2] || "http://127.0.0.1:47812/vicaria/next").replace(/\/$/, ""), tmp = mkdtempSync(join(tmpdir(), "vic-lc-"));
let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
await build({ input: "src/core/article.ts", platform: "node", output: { file: join(tmp, "a.mjs"), format: "esm", codeSplitting: false }, logLevel: "silent" });
const A = await import(join(tmp, "a.mjs")), FILL = Array.from({ length: 40 }, (_, i) => `The harbour was quiet on day ${i}, and nothing happened that anyone would write down.`);
const art = (title, ps, author, url, x) => A.buildArticleEpub(Object.assign(A.articleFromText(title, ps.join("\n\n"), author, url), x));
const F = {
  "essay.epub": art("On Labour", [...FILL, "Effort is the root of every success; fortune visits only those who work."], "Ana Ruiz", "https://example.org/labour", { kind: "article" }),
  "pod.epub": art("The Long Table 12", [...FILL.slice(0, 5), "Success was mostly luck: one dinner, one person, and everything followed."], "The Long Table", "https://example.org/pod", { kind: "podcast" }),
  "post.epub": art("Post by @slowwork", ["The lucky ones had success first. Discipline came second."], "Slow Work", "https://x.com/slowwork/status/1790000000000000000", { kind: "post", platform: "X" }),
};
for (const [f, b] of Object.entries(F)) writeFileSync(join(tmp, f), b);
const b = await chromium.launch();
for (const [label, viewport] of [["desktop", { width: 1280, height: 860 }], ["phone", { width: 390, height: 844 }]]) {
  const ctx = await b.newContext({ viewport, hasTouch: label === "phone" }), sent = [];
  await ctx.route("https://api.deepseek.com/chat/completions", r => {
    const h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }; if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: h });
    const m = JSON.parse(r.request().postData()).messages; sent.push(m); let text = '{"kind":"compare","queries":["success luck fortune","effort work success"],"items":[]}';
    if (!/You prepare a search/.test(m[0].content)) { const id = n => new RegExp(`\\[(\\d+\\.\\d+)\\] ${n}`).exec(m[0].content)?.[1] ?? "none"; text = `Yes. The essay says effort [${id("On Labour")}], the episode luck [${id("The Long Table 12")}]. Nobody said this [77.7].`; }
    return r.fulfill({ status: 200, headers: h, contentType: "text/event-stream", body: `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n` });
  });
  const p = await ctx.newPage(), errors = []; p.on("pageerror", e => errors.push(String(e)));
  await p.addInitScript(() => localStorage.setItem("vic:aikey:deepseek", "sk-mock-not-a-real-key"));
  await p.goto(BASE + "/"); await p.locator('.lib-tools input[type="file"]').setInputFiles(["public/classics/meditations.epub", ...Object.keys(F).map(f => join(tmp, f))]);
  await p.waitForFunction(() => document.querySelectorAll(".book-card").length >= 4, null, { timeout: 60000 });
  await p.goto(BASE + "/ideas?tab=chat"); await p.locator(".libchat-starter", { hasText: "Where do my sources disagree?" }).click();
  await p.locator(".libchat-stream .answer .cite").nth(1).waitFor({ timeout: 15000 }).catch(() => fail(`${label}: no sources under the answer`));
  // Sources opens as a floating sheet without crushing the chat stream or pushing the composer off-screen
  const bodyBefore = await p.locator(".libchat-body").evaluate(el => el.getBoundingClientRect().height);
  await p.getByRole("button", { name: "Sources" }).click();
  await p.locator(".sheetwrap > .sheet .libchat-src-sheet").waitFor({ timeout: 3000 }).catch(() => fail(`${label}: Sources did not open as a sheet`));
  const bodyWhile = await p.locator(".libchat-body").evaluate(el => el.getBoundingClientRect().height);
  if (Math.abs(bodyWhile - bodyBefore) > 4) fail(`${label}: Sources sheet resized the chat body (${bodyBefore} -> ${bodyWhile})`);
  await p.keyboard.press("Escape");
  await p.locator(".sheetwrap").waitFor({ state: "detached", timeout: 3000 }).catch(() => fail(`${label}: Escape did not close Sources sheet`));
  const sys = sent.at(-1)?.[0].content ?? "", chips = await p.locator(".libchat-stream .answer .cite").allInnerTexts();
  for (const [k, words] of [["article", "Effort is the root"], ["podcast", "mostly luck"], ["post", "lucky ones"]]) if (!sys.includes(`(${k})`) || !sys.includes(words)) fail(`${label}: the ${k} was not searched to its last line`);
  if (sent.length !== 2) fail(`${label}: ${sent.length} calls to the AI for one question`);
  if (chips.join("|") !== "On Labour|The Long Table 12") fail(`${label}: the sources read "${chips.join("|")}"`);
  if ((await p.locator(".libchat-stream .answer").innerText()).includes("77.7")) fail(`${label}: a source that does not exist is shown`);
  // the answer keeps its sources after a reload, and one of them opens where the words are
  await p.waitForTimeout(400); await p.reload(); await p.locator(".libchat-stream .answer .cite", { hasText: "On Labour" }).click();
  await p.waitForURL(/\/book\/[0-9a-f]{16}\?s=\d+&b=\d+/); await p.waitForTimeout(1200);
  if (!await p.evaluate(() => [...document.querySelectorAll(".prose [data-b]")].some(e => { const r = e.getBoundingClientRect(); return e.textContent.includes("Effort is the root") && r.top >= 0 && r.bottom <= innerHeight; }))) fail(`${label}: the source does not open at its passage`);
  // One shelf: made and filled in one sheet, asked alone, and never mixed with the conversation over everything
  await p.goto(BASE + "/"); await p.getByRole("button", { name: /New shelf/ }).click(); await p.getByRole("textbox", { name: "Shelf name" }).fill("Luck");
  for (const n of ["The Long Table 12", "Post by @slowwork"]) await p.locator(".picks .sh-row", { hasText: n }).click();
  await p.screenshot({ path: join(process.env.SHOTS || tmp, `shelf-sheet-${label}.png`) });
  await p.locator(".shelfsheet .btn").click(); await p.locator(".sheetwrap").waitFor({ state: "detached" });
  if (await p.locator(".book-card").count() !== 2) fail(`${label}: the new shelf shows ${await p.locator(".book-card").count()} items`);
  await p.screenshot({ path: join(process.env.SHOTS || tmp, `shelf-${label}.png`) });
  await p.getByRole("button", { name: "Ask this shelf" }).click(); await p.locator(".libchat-empty h2", { hasText: "Ask “Luck”" }).waitFor();
  await p.screenshot({ path: join(process.env.SHOTS || tmp, `shelf-chat-${label}.png`) });
  const before = sent.length; await p.locator(".libchat-starter", { hasText: "disagree" }).click(); await p.locator(".libchat-stream .answer").waitFor();
  const all = sent.slice(before).map(m => m[0].content).join("\n"); if (!all.includes("mostly luck") || !all.includes("lucky ones")) fail(`${label}: the shelf's own sources were not read`);
  for (const out of ["On Labour", "Effort is the root", "Meditations"]) if (all.includes(out)) fail(`${label}: "${out}" is not on the shelf and was sent`);
  await p.waitForTimeout(400); await p.reload(); await p.locator(".scope span", { hasText: "Luck" }).waitFor({ timeout: 5000 }).catch(() => fail(`${label}: the saved chat forgot its shelf`));
  await p.locator(".scope select").selectOption(""); await p.locator(".libchat-empty h2", { hasText: "Ask your library" }).waitFor({ timeout: 5000 }).catch(() => fail(`${label}: another scope did not begin a new chat`));
  // renamed, its chats follow; taken away, its items stay, and undo brings it back
  await p.goto(BASE + "/"); await p.locator(".shelf-bar .chip", { hasText: "Luck (2)" }).click(); await p.getByRole("button", { name: "Edit shelf" }).click();
  await p.getByRole("textbox", { name: "Shelf name" }).fill("Fortune"); await p.keyboard.press("Enter"); await p.locator(".shelf-bar .chip", { hasText: "Fortune (2)" }).waitFor(); await p.locator(".sheetwrap").waitFor({ state: "detached" });
  await p.getByRole("button", { name: "Remove shelf" }).click(); await p.locator(".shelf-bar .chip", { hasText: "Fortune" }).waitFor({ state: "detached" });
  if (await p.locator(".book-card").count() !== 4) fail(`${label}: removing a shelf changed the library`);
  await p.locator(".toast button", { hasText: "Undo" }).click(); await p.locator(".shelf-bar .chip", { hasText: "Fortune (2)" }).waitFor({ timeout: 5000 }).catch(() => fail(`${label}: undo did not bring the shelf back`));
  await p.waitForTimeout(400); await p.goto(BASE + "/ideas?tab=chat"); await p.locator(".scope span", { hasText: "Fortune" }).waitFor({ timeout: 5000 }).catch(() => fail(`${label}: the chat did not follow the shelf's new name`));
  if (errors.length) fail(`${label}: page errors: ${errors.join(" | ")}`); await ctx.close();
}
await b.close(); rmSync(tmp, { recursive: true, force: true }); console.log(failed ? `${failed} FAILED` : "library chat e2e passed"); process.exit(failed ? 1 : 0);
