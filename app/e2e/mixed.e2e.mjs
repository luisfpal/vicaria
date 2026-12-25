// A library the way a year of use leaves it: two books, a PDF, two saved articles (English and Spanish), a video's
// transcript, a podcast episode and a post. Every screen must name each item for what it is and count them right,
// in English and in Spanish: Ideas once said "Search 45 books" over a library of books and articles, and labels were
// English in the Spanish interface. The items are built by the app's own code (src/core/article.ts), as saving a link
// builds them. Highlights tagged "virtue" in an article, a video and a book must meet in the Ideas graph, and a passage
// of an article tied to a model must show in the tree as an article's.
import { chromium } from "./engine.mjs";
import { build } from "rolldown";
import { readFileSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { waitDrawn, clickMark } from "./drawn.mjs";

const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
const SHOTS = process.argv[3] || ""; // a folder to keep a picture of each screen in
const tmp = mkdtempSync(join(tmpdir(), "vic-mixed-"));
let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };

// ---- the items, built as the app builds a saved link ----
await build({ input: "src/core/article.ts", platform: "node", output: { file: join(tmp, "article.mjs"), format: "esm", codeSplitting: false }, logLevel: "silent" });
const A = await import(join(tmp, "article.mjs"));
const EN = `Patience is not waiting. A gardener who waits does nothing; a gardener who is patient goes back to the soil every morning and does the small work that nobody will see for months.

Virtue, the old writers said, is a habit before it is a feeling. You do not become just by admiring justice. You become just by doing just things, again and again, until the doing is part of who you are.

This is why the first year of a garden disappoints. The roots grow where you cannot look, and the only evidence of progress is that you kept showing up.

So the advice is plain: choose the small act you can repeat, and repeat it longer than seems reasonable.`;
const ES = `La paciencia no es esperar. Un jardinero que espera no hace nada; un jardinero paciente vuelve cada mañana a la tierra y hace el trabajo pequeño que nadie verá durante meses.

La virtud, decían los antiguos, es un hábito antes de ser un sentimiento. No te vuelves justo por admirar la justicia. Te vuelves justo haciendo cosas justas, una y otra vez, hasta que hacerlas es parte de quien eres.

Por eso el primer año de un jardín decepciona. Las raíces crecen donde no se ven, y la única prueba del progreso es que seguiste volviendo.

El consejo es sencillo: elige el acto pequeño que puedes repetir, y repítelo más tiempo del que parece razonable.`;
const VIDEO = `Welcome back. Today we talk about compound interest, and why it is the most patient force in your financial life.

If you save one hundred dollars a month and it grows seven percent a year, the first decade looks like nothing happened. The money is mostly what you put in yourself.

Virtue in money is boring: you keep the habit when the numbers are small, because the curve only bends upward after many years of doing the same thing.

That is the whole lesson. Start early, stay consistent, and let time do the part you cannot.`;
const PODCAST = `In this episode we talk with a sleep researcher about why the body keeps its own calendar.

She explains that the circadian clock does not care about your plans. Light in the morning sets it; light at midnight confuses it, and the cost shows up days later as tiredness that seems to come from nowhere.

Her advice is to protect the first hour after waking and the last hour before sleep, because those are the hours the clock listens to most.`;
const POST = `Most productivity advice is about doing more. The better question is what you can stop doing without anyone noticing, because every commitment you drop gives back attention you did not know you were spending.`;
const items = [
  ["essay-en.epub", Object.assign(A.articleFromText("The Patience of Gardeners", EN, "Ana Ruiz", "https://example.org/patience"), { kind: "article" })],
  ["essay-es.epub", Object.assign(A.articleFromText("La paciencia del jardinero", ES, "Lucía Paredes", "https://ejemplo.org/paciencia"), { kind: "article" })],
  ["video.epub", Object.assign(A.articleFromText("Compound Interest, Slowly", VIDEO, "Money Basics", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"), { kind: "video", platform: "YouTube" })],
  ["podcast.epub", Object.assign(A.articleFromText("Chronobiology and the Body", PODCAST, "Sleep Talks", "https://open.spotify.com/episode/4rOoJ6Egrf8K2IrywzwOMk"), { kind: "podcast", platform: "Spotify", images: [{ id: "podcover", href: "cover.png", mime: "image/png", bytes: new Uint8Array(readFileSync("../docs/media/icon.png")), cover: true }] })],
  ["post.epub", Object.assign(A.articleFromText("Post by @slowwork", POST, "Slow Work", "https://x.com/slowwork/status/1790000000000000000"), { kind: "post", platform: "X" })],
];
if (A.articleFromText("x", ES).lang !== "es") fail("a pasted Spanish article is not saved as Spanish");
for (const [f, art] of items) writeFileSync(join(tmp, f), A.buildArticleEpub(art));
const file = f => f.includes("/") ? f : join(tmp, f);

// ---- helpers ----
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 390, height: 844 } }); const p = await ctx.newPage();
const errors = []; p.on("pageerror", e => errors.push(String(e)));
const shot = async name => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: `${SHOTS}/mixed-${name}.png` }); } };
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
// a placeholder must fit its box: measured with the input's own font
const fits = sel => p.evaluate(sel => {
  const i = document.querySelector(sel); if (!i) return { missing: true };
  const cs = getComputedStyle(i), c = document.createElement("canvas").getContext("2d");
  c.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const room = i.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 24; // the search field's clear button
  return { text: i.placeholder, width: Math.round(c.measureText(i.placeholder).width), room: Math.round(room) };
}, sel);
const checkFits = async (sel, where) => { await p.locator(sel).focus().catch(() => {}); await p.waitForTimeout(350); const f = await fits(sel); if (f.missing) fail(`${where}: no search field`); else if (f.width > f.room) fail(`${where}: "${f.text}" is ${f.width} px in ${f.room} px`); return f; };
const openTitle = async title => {
  await p.goto(BASE + "/"); await p.locator(".book-card", { hasText: title }).first().click();
  await p.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 15000 });
  // a video opens on the player with its words folded: "Transcript", or "About this video" while it has none
  await p.locator(".prose [data-b], .yt-dock").first().waitFor();
  if (await p.locator(".pagewrap[hidden]").count()) await p.locator(".yt-zen-card [aria-expanded=false]").click();
  await p.locator(".prose [data-b]:visible").first().waitFor(); // a video's title and author are not said twice
};
// select the start of the first long paragraph, tag it while highlighting
async function highlightTagged(tag) {
  const block = await p.evaluate(() => +[...document.querySelectorAll(".prose [data-b]")].find(e => (e.textContent || "").length > 120).dataset.b);
  await select(block, 0, 60); await p.locator(".seltools button", { hasText: "Tag" }).click();
  const input = p.locator(".seltools input.tagnew");
  await input.fill(tag); await p.keyboard.press("Enter");
  if (!await waitDrawn(p, () => true, 4000)) fail(`no highlight drawn after tagging "${tag}"`);
  await p.waitForTimeout(300);
}

// ---- two kinds first: books and an article ----
await p.goto(BASE + "/");
await p.locator('.lib-tools input[type="file"]').setInputFiles([file("public/classics/meditations.epub"), file("essay-en.epub")]);
await p.locator(".book-card").nth(1).waitFor({ timeout: 30000 });
await p.goto(BASE + "/ideas");
await p.locator(".ideas .seg button", { hasText: "List" }).click();
const two = await p.locator(".ideas input[type=search]").getAttribute("placeholder");
if (two !== "Search 1 book and 1 article") fail(`Ideas with a book and an article says "${two}"`);
await checkFits(".ideas input[type=search]", "Ideas, two kinds");

// ---- the rest ----
await p.goto(BASE + "/");
await p.locator('.lib-tools input[type="file"]').setInputFiles(["public/classics/almohadon-de-pluma.epub", "tests/fixtures/ledger.pdf", ...items.slice(1).map(x => file(x[0]))]);
await p.waitForFunction(() => document.querySelectorAll(".book-card").length === 8, null, { timeout: 60000 }).catch(() => fail("the eight items did not all arrive"));
await p.waitForTimeout(500);
const libPh = await p.locator(".lib-tools input[type=search]").getAttribute("placeholder");
if (libPh !== "Search 8 items") fail(`the library says "${libPh}"`);
await checkFits(".lib-tools input[type=search]", "library");
const chips = (await p.locator(".lib-tools ~ * .chip, .shelfbar .chip, .chips .chip").allInnerTexts().catch(() => [])).join(" | ") || (await p.locator("main").innerText());
for (const c of ["All (8)", "Books (2)", "Articles (2)", "PDFs (1)", "Videos (1)", "Podcasts (1)", "Posts (1)"]) if (!chips.includes(c)) fail(`the library has no "${c}" filter`);
for (const [title, badge] of [["Compound Interest, Slowly", "Video"], ["Chronobiology and the Body", "Podcast"], ["Post by @slowwork", "Post"], ["The Patience of Gardeners", "Article"]]) {
  // read from the DOM: a locator's innerText of a card below the fold came back empty in WebKit
  const card = await p.evaluate(t => [...document.querySelectorAll(".book-card")].map(e => e.textContent || "").find(x => x.includes(t)) || "", title);
  if (!card.includes(badge)) fail(`the card of "${title}" does not say ${badge}: ${JSON.stringify(card)}`);
}
// a made-up cover's title fits its longest word ("Procrastinator" broke mid-word on a phone)
const broken = await p.evaluate(() => [...document.querySelectorAll(".book-card .cover strong")].map(el => {
  const cs = getComputedStyle(el), c = document.createElement("canvas").getContext("2d"); c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const word = el.textContent.split(/[\s-]+/).sort((a, b) => b.length - a.length)[0];
  return { word, width: Math.round(c.measureText(word).width), room: el.clientWidth };
}).filter(x => x.width > x.room + 1));
if (broken.length) fail(`cover titles whose longest word does not fit: ${JSON.stringify(broken)}`);
// a podcast's square picture is shown whole, not cut to a book's shape ("ounder")
const art = p.locator(".book-card", { hasText: "Chronobiology" }).locator(".cover img.ok");
await art.scrollIntoViewIfNeeded().catch(() => {}); await art.waitFor({ timeout: 8000 }).catch(() => fail("the podcast's picture never showed"));
if (await art.evaluate(i => getComputedStyle(i).objectFit).catch(() => "") !== "contain") fail("a square cover is cut at the sides");
await shot("library");
await p.locator("button.chip", { hasText: /^Videos \(1\)$/ }).click();
if (await p.locator(".book-card").count() !== 1) fail("the Videos filter does not show only the video");
await p.locator("button.chip", { hasText: /^All \(8\)$/ }).click();

// ---- the reader names what it holds ----
await openTitle("The Patience of Gardeners");
for (const [label, what] of [["Ask about this article", "Ask"], ["Search in this article", "Search"]]) if (!await p.locator(`button[aria-label="${label}"]`).count()) fail(`the article's ${what} button is not "${label}"`);
await highlightTagged("virtue");
await openTitle("Compound Interest, Slowly");
if (!await p.locator('button[aria-label="Ask about this video"]').count()) fail('the video\'s Ask button is not "Ask about this video"');
await highlightTagged("virtue");
await openTitle("Meditations");
if (!await p.locator('button[aria-label="Ask about this book"]').count()) fail('a book\'s Ask button is not "Ask about this book"');
await highlightTagged("virtue");

// ---- Ideas: list, graph, tree ----
await p.goto(BASE + "/ideas");
await p.locator(".ideas .seg button", { hasText: "List" }).click();
const ph = await p.locator(".ideas input[type=search]").getAttribute("placeholder");
if (ph !== "Search 8 items") fail(`Ideas says "${ph}"`);
await checkFits(".ideas input[type=search]", "Ideas");
await p.locator(".vrow").first().waitFor({ timeout: 10000 });
const listText = await p.locator(".ideas").innerText();
for (const c of ["All (8)", "Articles (2)", "Videos (1)"]) if (!listText.includes(c)) fail(`the Ideas list has no "${c}" filter`);
const videoRow = await p.locator(".vrow", { hasText: "Compound Interest" }).innerText().catch(() => "");
if (!videoRow.includes("Video")) fail(`the Ideas row of the video does not say Video: ${JSON.stringify(videoRow)}`);
await shot("ideas-list");
await p.locator(".ideas .seg button", { hasText: "Graph" }).click();
await p.locator(".graph-toolbar .chip:has(> i)").first().waitFor({ timeout: 15000 }).catch(() => fail("the graph shows no groups"));
const legend = await p.locator(".graph-toolbar").innerText().catch(() => "");
if (!/virtue\s*3/.test(legend)) fail(`"virtue" should join the article, the video and the book (3): ${JSON.stringify(legend)}`);
const glabel = await p.locator(".sg").getAttribute("aria-label");
if (!glabel?.startsWith("Graph of 8 items")) fail(`the graph is labelled "${glabel}"`);
await shot("ideas-graph");
// tie the article's passage and the book's to one model from their sheets, then find them in the tree
const tieTo = async (title, model) => {
  await openTitle(title);
  if (!await waitDrawn(p, () => true, 5000)) fail(`the highlight in "${title}" is not drawn when it is opened again`);
  await clickMark(p, {});
  await p.locator(".popover.sheet").first().waitFor({ timeout: 3000 }).catch(() => fail(`tapping the highlight in "${title}" opened no sheet`));
  await p.locator(".popover.sheet .chip", { hasText: /^Ideas/ }).click();
  await p.locator(".tiepick input[type=search]").fill(model.split(" ")[0]);
  await p.locator(".tiepick .tierow", { hasText: model }).first().click();
  await p.locator('.tiepick button[aria-label="Close"]').click();
  await p.locator(".popover.sheet .btn", { hasText: "Done" }).click();
};
await tieTo("The Patience of Gardeners", "Habit loops");
await tieTo("Meditations", "Habit loops");
// the AI, mocked at its network boundary: it pairs the two passages it was sent
await p.evaluate(() => localStorage.setItem("vic:aikey:deepseek", "sk-mock-not-a-real-key"));
let compared = null;
// YouTube's own page throws "NetworkError" in WebKit about half the time: this check is about Vicaria, video.e2e plays it
await ctx.route(/^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//, r => r.fulfill({ status: 200, contentType: "text/html", body: "<p>video</p>" }));
await ctx.route("https://api.deepseek.com/chat/completions", async route => {
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, OPTIONS" };
  if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
  const body = JSON.parse(route.request().postData() || "{}"), last = body.messages.at(-1).content;
  const sys = typeof body.messages[0].content === "string" ? body.messages[0].content : "";
  // anything but the comparison (a key check, the daily thought) gets a plain answer
  if (!/disagree about it/.test(sys)) return route.fulfill({ status: 200, headers: cors, contentType: "text/event-stream", body: `data: ${JSON.stringify({ choices: [{ delta: { content: "OK" } }] })}\n\ndata: [DONE]\n\n` });
  compared = JSON.parse(last);
  const answer = JSON.stringify({ pairs: [{ a: compared[0].id, b: compared[1].id, why: "One trains a habit by daily small acts; the other judges each act by reason first." }] });
  return route.fulfill({ status: 200, headers: cors, contentType: "text/event-stream", body: `data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\ndata: [DONE]\n\n` });
});
await p.goto(BASE + "/ideas");
await p.locator(".ideas .seg button", { hasText: "Tree" }).click().catch(() => {});
await p.locator(".tmrow", { hasText: "Habit loops" }).click({ timeout: 10000 }).catch(() => fail("the tree has no Habit loops"));
const leaf = await p.locator(".tmbody .leaf").first().innerText().catch(() => "");
if (!leaf.includes("Article") || !leaf.includes("The Patience of Gardeners")) fail(`the article's passage in the tree does not say Article: ${JSON.stringify(leaf)}`);
// two sources under one model: the tree offers to find where they disagree, and shows the pair it found
await p.locator(".tmbody button", { hasText: "Where do these disagree?" }).click({ timeout: 5000 }).catch(() => fail("a model with passages from two sources offers no comparison"));
await p.locator(".tension").first().waitFor({ timeout: 8000 }).catch(() => fail("the comparison shows no pair"));
const tension = await p.locator(".tension").first().innerText().catch(() => "");
if (!tension.includes("daily small acts") || !tension.includes("The Patience of Gardeners") || !tension.includes("Meditations")) fail(`the pair does not show both passages and why: ${JSON.stringify(tension)}`);
if (compared?.length !== 2 || compared.some(x => !x.text || !x.source)) fail(`the AI was not sent the two passages with their sources: ${JSON.stringify(compared)}`);
await shot("ideas-tree");

// ---- Settings counts what is there ----
await p.goto(BASE + "/settings");
await p.waitForFunction(() => /8 items[.,]/.test(document.querySelector("main")?.innerText || ""), null, { timeout: 8000 }).catch(async () => fail(`Settings does not count 8 items: ${JSON.stringify((await p.locator("main").innerText()).match(/.*(book|item).*/)?.[0])}`));

// ---- the same library in Spanish ----
await p.evaluate(() => localStorage.setItem("vic:lang", "es"));
await p.goto(BASE + "/");
await p.locator(".book-card").nth(7).waitFor({ timeout: 15000 });
const esPh = await p.locator(".lib-tools input[type=search]").getAttribute("placeholder");
if (esPh !== "Buscar en 8 elementos") fail(`the Spanish library says "${esPh}"`);
await checkFits(".lib-tools input[type=search]", "Spanish library");
const esMain = await p.locator("main").innerText();
for (const c of ["Todos (8)", "Libros (2)", "Artículos (2)", "Publicaciones (1)", "Pódcasts (1)"]) if (!esMain.includes(c)) fail(`the Spanish library has no "${c}" filter`);
for (const en of ["Article", "Articles", "Posts", "Podcasts"]) if (new RegExp(`\\b${en}\\b`).test(esMain)) fail(`the Spanish library shows the English "${en}"`);
const postCard = await p.evaluate(() => [...document.querySelectorAll(".book-card")].map(e => e.textContent || "").find(x => x.includes("slowwork")) || [...document.querySelectorAll(".book-card")].map(e => e.textContent).join(" / "));
if (!postCard.includes("Publicación")) fail(`the post's card does not say Publicación: ${JSON.stringify(postCard)}`);
await shot("library-es");
await openTitle("La paciencia del jardinero");
if (!await p.locator('button[aria-label="Preguntar sobre este artículo"]').count()) fail('the Spanish article\'s Ask is not "Preguntar sobre este artículo"');
const lang = await p.evaluate(() => document.querySelector(".prose")?.closest("[lang]")?.getAttribute("lang") || document.querySelector(".prose [lang]")?.getAttribute("lang") || "");
if (!lang.startsWith("es")) fail(`the Spanish article is read as "${lang}"`);
await p.goto(BASE + "/ideas");
await p.locator(".ideas .seg button", { hasText: "Lista" }).click();
const esIdeas = await p.locator(".ideas input[type=search]").getAttribute("placeholder");
if (esIdeas !== "Buscar en 8 elementos") fail(`Spanish Ideas says "${esIdeas}"`);
await checkFits(".ideas input[type=search]", "Spanish Ideas");
await shot("ideas-es");

// a phone: opening Discover must not raise the keyboard (its search took focus on every visit)
{
  const touch = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), tp = await touch.newPage();
  await tp.goto(BASE + "/discover"); await tp.locator("input[type=search]").first().waitFor(); await tp.waitForTimeout(300);
  if (await tp.evaluate(() => document.activeElement?.matches("input[type=search]"))) fail("on a phone Discover focuses its search, raising the keyboard");
  await touch.close();
}
if (errors.length) fail(`page errors: ${errors.join("; ")}`);
await b.close(); rmSync(tmp, { recursive: true });
if (failed) { console.error(`failures (${failed})`); process.exit(1); }
console.log("mixed e2e passed: 8 items of 6 kinds named and counted on every screen, in English and Spanish");
