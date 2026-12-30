// The Ideas tree (C2) the way a reader grows it: three passages of Meditations highlighted, each tied to a mental model
// from its sheet, then Ideas opens on the tree: the disciplines, the models with their counts, and the passages under
// a model, one tap from their place in the book. On a phone the folded tree stays under 300 words.
import { chromium } from "./engine.mjs";
import { waitDrawn, clickMark } from "./drawn.mjs";
const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
const SHOTS = process.argv[3] || ""; // a folder to keep pictures of the picker and the tree in
const shot = async name => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/tree-${name}.png` }); };
const b = await chromium.launch(); let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
const ctx = await b.newContext({ viewport: { width: 390, height: 844 } }); const p = await ctx.newPage();
const errors = []; p.on("pageerror", e => errors.push(String(e)));
async function select(block, from, len) {
  await p.evaluate(b => document.querySelector(`.prose [data-b="${b}"]`).scrollIntoView({ block: "center" }), block);
  await p.waitForTimeout(100);
  await p.evaluate(({ block, from, len }) => {
    const el = document.querySelector(`.prose [data-b="${block}"]`);
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n, off = 0, s, e;
    while ((n = w.nextNode())) { const L = n.data.length; if (!s && from < off + L) s = [n, from - off]; if (!e && from + len <= off + L) { e = [n, from + len - off]; break; } off += L; }
    const r = document.createRange(); r.setStart(...s); r.setEnd(...e); getSelection().removeAllRanges(); getSelection().addRange(r);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  }, { block, from, len });
}
await p.goto(BASE + "/");
await p.locator('.lib-tools input[type="file"]').setInputFiles("public/classics/meditations.epub");
await p.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 30000 });
await p.locator(".prose [data-b]").first().waitFor();
// before any tie the tree is the catalog to learn: a discipline opens on its models and their lines
const bookUrl = p.url();
await p.goto(BASE + "/ideas");
await p.locator(".tree-empty .tcat summary", { hasText: "Psychology" }).click({ timeout: 10000 }).catch(() => fail("the empty tree's disciplines do not open"));
if (!await p.locator(".tree-empty .tcat[open] .tcatrow", { hasText: "Habit loops" }).count()) fail("an opened discipline does not list its models");
await shot("catalog");
await p.locator(".ideas input[type=search]").fill("sunk");
if (await p.locator(".tree-empty .tcat[open] .tcatrow", { hasText: "Sunk cost" }).count() !== 1 || await p.locator(".tree-empty .tcatrow").count() !== 1) fail("searching the empty tree does not find the model in the catalog");
await p.locator(".ideas input[type=search]").fill("");
await p.goto(bookUrl); await p.locator(".prose [data-b]").first().waitFor();
const blocks = await p.evaluate(() => [...document.querySelectorAll(".prose [data-b]")].filter(e => (e.textContent || "").length > 160).slice(0, 3).map(e => +e.dataset.b));
const colors = ["yellow", "green", "blue"], models = ["What is in our control", "What is in our control", "Habit loops"];
for (let i = 0; i < 3; i++) {
  await select(blocks[i], 0, 120); await p.locator(`.seltools .sw.${colors[i]}`).click();
  if (!await waitDrawn(p, x => x.c === colors[i])) { fail(`${colors[i]} highlight not drawn`); continue; }
  await clickMark(p, { c: colors[i] });
  await p.locator(".popover.sheet").first().waitFor({ timeout: 3000 }).catch(() => fail("tapping a highlight did not open its sheet"));
  await p.locator(".popover.sheet .chip", { hasText: /^Ideas/ }).click();
  await p.locator(".tiepick").waitFor({ timeout: 5000 }).catch(() => fail("the Ideas chip opened no picker"));
  await p.locator(".tiepick input[type=search]").fill(models[i].split(" ")[0]);
  await p.locator(".tiepick .tierow", { hasText: models[i] }).first().click();
  if (i === 0) await shot("picker");
  if (await p.locator(".tiepick .tierow.on", { hasText: models[i] }).count() !== 1) fail(`${models[i]} not shown as tied`);
  await p.locator('.tiepick button[aria-label="Close"]').click();
  if (!await p.locator(".popover.sheet .chip.on", { hasText: "Ideas (1)" }).count()) fail("the sheet does not count the tie");
  await p.locator(".popover.sheet .btn", { hasText: "Done" }).click();
}
// a model the catalog lacks: typed in the picker, added as the reader's own, tied at once
await clickMark(p, { c: "blue" });
await p.locator(".popover.sheet").first().waitFor({ timeout: 3000 });
await p.locator(".popover.sheet .chip", { hasText: /^Ideas/ }).click();
await p.locator(".tiepick input[type=search]").fill("Amor fati");
await p.locator(".tiepick .tieadd", { hasText: "Amor fati" }).click({ timeout: 3000 }).catch(() => fail("a name the catalog lacks offers no way to add it"));
if (await p.locator(".tiepick .tierow.on", { hasText: "Amor fati" }).count() !== 1) fail("the reader's own model is not tied once added");
await p.locator('.tiepick button[aria-label="Close"]').click();
await p.locator(".popover.sheet .btn", { hasText: "Done" }).click();
await p.goto(BASE + "/ideas");
await p.locator(".tree details").first().waitFor({ timeout: 10000 }).catch(() => fail("Ideas did not open on the tree"));
const folded = await p.locator(".tree").innerText();
await shot("folded");
for (const w of ["Philosophy", "Psychology", "Your models"]) if (!folded.includes(w)) fail(`the tree lacks ${w}`);
const words = (await p.locator("main").innerText()).split(/\s+/).filter(Boolean).length;
if (words >= 300) fail(`the tree page has ${words} words on a phone`);
if (!folded.includes("Your models")) fail("the tree has no branch for the reader's own models");
await p.locator(".tree summary", { hasText: "Your models" }).click();
await p.locator(".tmrow", { hasText: "Amor fati" }).click({ timeout: 3000 }).catch(() => fail("the reader's own model is not in the tree"));
await p.locator(".tmrow", { hasText: "Amor fati" }).click(); // folds it again
// three branches start folded: open Philosophy
await p.locator(".tree summary", { hasText: "Philosophy" }).click();
await p.locator(".tmrow", { hasText: "What is in our control" }).click();
const leaves = await p.locator(".tmbody .leaf").count();
await shot("model");
if (leaves !== 2) fail(`"What is in our control" shows ${leaves} passages, not 2`);
await p.locator(".tmbody .leaf a").first().click();
await p.waitForURL(/\/book\/[0-9a-f]{16}\?s=\d+&b=\d+/, { timeout: 10000 }).catch(() => fail("a passage does not open the book at its place"));
// what the reader made shows in the tree before any passage does, and can be taken away: a discipline still empty, then a
// model with its tie, each with an undo, and gone after opening the app again
await p.goto(BASE + "/ideas"); await p.locator(".tree details").first().waitFor();
const add = async (chip, name) => { await p.locator(".tree-actions .chip", { hasText: chip }).click(); await p.locator(".tree form input").first().fill(name); await p.keyboard.press("Enter"); };
const branch = name => p.locator(".tree summary", { hasText: name }), model = name => p.locator(".tmrow", { hasText: name });
const undo = () => p.locator(".toast button", { hasText: "Undo" }).last().click();
await add("Add discipline", "Falconry");
await branch("Falconry").waitFor({ timeout: 3000 }).catch(() => fail("an empty discipline is not in the tree"));
await add("Add model", "Lure first");
await model("Lure first").waitFor({ timeout: 3000 }).catch(() => fail("a model with no passage is not in the tree"));
await p.getByRole("button", { name: "Remove this discipline" }).click();
await branch("Falconry").waitFor({ state: "detached", timeout: 3000 }).catch(() => fail("a discipline cannot be removed"));
await undo(); await branch("Falconry").waitFor({ timeout: 3000 }).catch(() => fail("undo did not bring the discipline back"));
if (!await p.getByRole("button", { name: "Remove this model" }).count()) await model("Lure first").click();
await p.getByRole("button", { name: "Remove this model" }).click(); await model("Lure first").waitFor({ state: "detached", timeout: 3000 }).catch(() => fail("a model cannot be removed"));
await p.getByRole("button", { name: "Remove this discipline" }).click(); await branch("Falconry").waitFor({ state: "detached", timeout: 3000 });
if (!await model("Amor fati").count() || !await model("Amor fati").isVisible()) await branch("Your models").click();
await model("Amor fati").click(); await p.getByRole("button", { name: "Remove this model" }).click(); await model("Amor fati").waitFor({ state: "detached", timeout: 3000 });
await undo(); await model("Amor fati").waitFor({ timeout: 3000 }).catch(() => fail("undo did not bring the model back"));
if (!/1/.test(await model("Amor fati").innerText())) fail("undo brought the model back without its passage");
await p.getByRole("button", { name: "Remove this model" }).click(); await model("Amor fati").waitFor({ state: "detached", timeout: 3000 });
await p.waitForTimeout(400); await p.reload(); await p.locator(".tree details").first().waitFor();
for (const w of ["Falconry", "Your models"]) if ((await p.locator(".tree").innerText()).includes(w)) fail(`${w} is back after a reload`);
if (errors.length) fail(`page errors: ${errors.join("; ")}`);
console.log(`tree: 3 passages tied, ${words} words on the phone's tree page`);
await b.close();
if (failed) { console.error(`failures (${failed})`); process.exit(1); }
console.log("tree e2e passed");
