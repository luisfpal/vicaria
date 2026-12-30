// Every screen, seen as a reader sees it: a phone with the dark theme, a dark blue background and a three-button system
// bar first, then the others. look-audit.mjs measures what a person would call broken or cheap (text showing through a
// panel, words cut or doubled, walls of buttons, controls under the system bar or too small to hit, raw markup), and
// one sheet per setup holds every capture, to be looked at. An exception is one line in ALLOW with its reason.
// Usage: node e2e/look.e2e.mjs [baseUrl] [shotsDir]      SETUPS=android-dark,desktop   ONLY=podcast   (parts of the names)
import { chromium } from "./engine.mjs";
import { build } from "rolldown";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { look, sheet, looked, SETUPS } from "./look-audit.mjs";

const BASE = (process.argv[2] || "http://127.0.0.1:47812/vicaria/next").replace(/\/$/, "");
const tmp = mkdtempSync(join(tmpdir(), "vic-look-")), OUT = process.argv[3] || join(tmp, "shots"); mkdirSync(OUT, { recursive: true });
const RUN = (process.env.SETUPS || "android-dark,desktop").split(",").flatMap(s => s === "all" ? Object.keys(SETUPS) : [s]), ONLY = process.env.ONLY || "";
const ALLOW = [
  { rule: "crowded", where: "section\\.player" },          // speed, back, play, forward, more: the five controls decided for every sound
  { rule: "cut", where: "button\\.pl-what" },              // the slim player's title is one line; a tap opens the item
  { rule: "twice", where: "b\\.pl-title" },                 // the player names what sounds, over a library that lists it
  { rule: "crowded", where: "seltools" },                   // six colours and what to do with the words: a tap less than any menu
  { rule: "twice", where: "^span\\.[ta] " },                // the item to go on with is on the shelf below it too
  { rule: "twice", where: "^input" },                       // the bar's search opens the field of the same name
  { rule: "twice", where: "^span the same words" },         // the PDF of the tests repeats its own paragraphs
  { rule: "cut", where: "a\\.vrow" },                       // a row of a long list is one line
  { rule: "crowded", where: "div\\.sheet" },                // a sheet is a list: one named row under the other
  { rule: "twice", where: "^b the same words" },            // an item's menu is headed by the item it was opened on
  { rule: "twice", where: "button\\.link\\.small" },       // an answer is read aloud by its own button, the book by the bar's
  { rule: "cut", where: "libchat-item-btn" },               // a list of chats: one line each, the open one is whole beside it
];
const innerPhone = s => SETUPS[s].width < 600;
let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };

// ---- a library after some weeks: books, a PDF, essays in two languages, a two-hour episode, a talk, a post ----
await build({ input: "src/core/article.ts", platform: "node", output: { file: join(tmp, "article.mjs"), format: "esm", codeSplitting: false }, logLevel: "silent" });
const A = await import(join(tmp, "article.mjs"));
const P = "Patience is not waiting. A gardener who waits does nothing; a gardener who is patient goes back to the soil every morning and does the small work that nobody will see for months.";
const EN = [P, "Virtue, the old writers said, is a habit before it is a feeling. You do not become just by admiring justice. You become just by doing just things, again and again, until the doing is part of who you are.", "This is why the first year of a garden disappoints. The roots grow where you cannot look, and the only evidence of progress is that you kept showing up.", "So the advice is plain: choose the small act you can repeat, and repeat it longer than seems reasonable."].join("\n\n");
const ES = ["La paciencia no es esperar. Un jardinero que espera no hace nada; un jardinero paciente vuelve cada mañana a la tierra y hace el trabajo pequeño que nadie verá durante meses.", "La virtud, decían los antiguos, es un hábito antes de ser un sentimiento. No te vuelves justo por admirar la justicia. Te vuelves justo haciendo cosas justas, una y otra vez, hasta que hacerlas es parte de quien eres.", "El consejo es sencillo: elige el acto pequeño que puedes repetir, y repítelo más tiempo del que parece razonable."].join("\n\n");
const GOODS = ["grain", "salt", "oil", "wine", "timber", "wool", "copper", "sugar"], CITIES = ["Rome", "Venice", "Bruges", "Cádiz", "Lisbon"];
const talk = every => Array.from({ length: 40 }, (_, i) => { const g = GOODS[i % 8], c = CITIES[i % 5]; return `<p id="yt-${i * every}"><b>${i % 2 ? "Bo" : "Ana"}:</b> ${i % 3 ? `In ${c} the port was the real seat of power: whoever held the ${g} ran the city, whatever the senate said.` : `${c} bought its ${g} on a schedule that the whole city depended on, and a late fleet meant riots within the week. Nobody planned for the second winter.`}</p>`; }).join("\n");
const art = (title, text, author, url, extra) => A.buildArticleEpub(Object.assign(A.articleFromText(title, text, author, url), extra));
const FILES = {
  "pod.epub": A.buildArticleEpub({ title: "#507 – Bread, Ports and Power: How Cities Feed Themselves & Why It Still Decides Who Rules", author: "The Long Table", lang: "en", kind: "podcast", platform: "Apple Podcasts", sourceUrl: "https://podcasts.apple.com/us/podcast/x/id1", audioUrl: "https://cdn.example.test/a.mp3", audioSec: 9626, bodyHtml: `<p>A historian on how cities feed themselves.</p>\n<h2 id="yt-1">Introduction</h2>\n${talk(240)}`, wordCount: 900 }),
  "video.epub": A.buildArticleEpub({ title: "Compound Interest, Slowly: the Most Patient Force in Your Life", author: "Money Basics", lang: "en", kind: "video", platform: "YouTube", sourceUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", bodyHtml: talk(45), wordCount: 900 }),
  "watch.epub": A.buildArticleEpub({ title: "How a Harbour Works", author: "Slow Work", lang: "en", kind: "video", platform: "YouTube", sourceUrl: "https://www.youtube.com/watch?v=jNQXAC9IVRw", bodyHtml: "", wordCount: 0 }),
  "post.epub": art("Post by @slowwork", "Most productivity advice is about doing more. The better question is what you can stop doing without anyone noticing.", "Slow Work", "https://x.com/slowwork/status/1790000000000000000", { kind: "post", platform: "X" }),
  "essay-es.epub": art("La paciencia del jardinero", ES, "Lucía Paredes", "https://ejemplo.org/paciencia", { kind: "article" }),
  "essay-en.epub": art("The Patience of Gardeners", EN, "Ana Ruiz", "https://example.org/patience", { kind: "article" }),
};
for (const [f, b] of Object.entries(FILES)) writeFileSync(join(tmp, f), b);
const IMPORT = ["public/classics/meditations.epub", "public/classics/almohadon-de-pluma.epub", "tests/fixtures/ledger.pdf", ...Object.keys(FILES).map(f => join(tmp, f))];

// a video's embed that answers as YouTube's does, and an episode's audio that is silent and two hours long in name only
const EMBED = `<!doctype html><html style="height:100%"><body style="margin:0;height:100%;background:linear-gradient(#6b8299,#1d2b38)"><script>let t=0,k=0;const s=i=>parent.postMessage(JSON.stringify({event:"infoDelivery",info:i}),"*");addEventListener("message",e=>{let d;try{d=JSON.parse(e.data)}catch{return}if(d.event==="listening")parent.postMessage(JSON.stringify({event:"onReady"}),"*");if(d.func==="playVideo"){s({playerState:1,currentTime:t,duration:1830});clearInterval(k);k=setInterval(()=>s({currentTime:t+=1}),1000)}if(d.func==="pauseVideo"){clearInterval(k);s({playerState:2})}if(d.func==="seekTo"){t=+d.args[0];s({currentTime:t})}})</script>`;
const speech = () => { // the device voice, a sentence at a time
  const voices = [{ name: "Samantha (Enhanced)", lang: "en-US", localService: true, default: true }]; let cur = null, timer = 0;
  Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { getVoices: () => voices, speak(u) { cur = u; timer = setTimeout(() => { cur = null; u.onend?.({}); }, 6000); }, cancel() { clearTimeout(timer); cur = null; }, pause() {}, resume() {}, addEventListener() {}, removeEventListener() {} } });
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; this.rate = 1; } };
};
const WAV = (() => { const n = 8000 * 30, b = Buffer.alloc(44 + n * 2); b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40); return b; })();

const b = await chromium.launch({ channel: "chromium", args: ["--autoplay-policy=no-user-gesture-required"] }).catch(() => chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] }));
const walk = async setup => {
  const s = SETUPS[setup]; if (!s) return fail(`no setup "${setup}"`);
  const ctx = await b.newContext({ viewport: { width: s.width, height: s.height }, deviceScaleFactor: s.dpr, hasTouch: s.touch, isMobile: s.touch && s.width < 600, colorScheme: s.scheme, locale: "en-US" });
  await ctx.addInitScript(speech);
  // the insets a phone's shell hands to the page, his theme and his background
  await ctx.addInitScript(([top, bottom, dark]) => {
    if (self !== window.top) return; // not in a video's frame
    addEventListener("DOMContentLoaded", () => { const r = document.documentElement.style; r.setProperty("--vic-sat", top + "px"); r.setProperty("--vic-sab", bottom + "px"); });
    if (dark && !localStorage.getItem("vic:look")) { localStorage.setItem("vic:look", "1"); localStorage.setItem("vic:prefs", JSON.stringify({ theme: "dark" })); localStorage.setItem("vic:bg", JSON.stringify({ kind: "preset", preset: "midnight", appWide: true })); }
  }, [s.top, s.bottom, s.scheme === "dark"]);
  await ctx.route(/^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//, r => r.fulfill({ contentType: "text/html", body: EMBED }));
  await ctx.route(/i\.ytimg\.com|mzstatic|huggingface\.co/, r => r.fulfill({ status: 404, body: "" }));
  await ctx.route("https://cdn.example.test/**", r => { const m = r.request().headers().range?.match(/bytes=(\d+)-(\d*)/), a = m ? +m[1] : 0, z = Math.min(m?.[2] ? +m[2] : WAV.length - 1, WAV.length - 1); return r.fulfill({ status: m ? 206 : 200, body: WAV.subarray(a, z + 1), headers: { "content-type": "audio/wav", "accept-ranges": "bytes", "access-control-allow-origin": "*", ...(m ? { "content-range": `bytes ${a}-${z}/${WAV.length}` } : {}) } }); });
  const p = await ctx.newPage(), errors = []; p.on("pageerror", e => errors.push(String(e).slice(0, 200)));
  p.setDefaultTimeout(8000);
  const wanted = n => !ONLY || n.includes(ONLY);
  const see = async (name, o = {}) => { if (wanted(name)) await look(p, name, { dir: OUT, setup, allow: ALLOW, ...o }); };
  // one part of the walk: when it breaks the rest still runs, and the break is a failure
  const part = async (name, f) => { if (ONLY && !name.includes(ONLY)) return; try { await f(); } catch (e) { fail(`${setup}, ${name}: ${String(e).split("\n")[0].slice(0, 200)}`); await p.screenshot({ path: `${OUT}/${setup}-BROKEN-${name}.png` }).catch(() => {}); } };
  const btn = name => p.getByRole("button", { name, exact: true }).first();
  const home = async () => { await p.goto(BASE + "/"); await p.locator(".book-card").first().waitFor(); await p.waitForTimeout(400); };
  const open = async title => { await home(); await p.locator(".book-card", { hasText: title }).first().click(); await p.waitForURL(/\/book\/[0-9a-f]{16}/); await p.locator(".prose [data-b], .yt-dock, .pdfpage, canvas").first().waitFor(); await p.waitForTimeout(500); };
  // a tool of the open page: in its bar, or by its name behind "More"
  const tool = async label => { const b = btn(label); if (await b.isVisible().catch(() => false)) return b.click(); await btn("More").click(); await p.locator(".sh-row", { hasText: label }).first().click(); };
  // the reader's own hand moves the page down
  const down = async (by = 1400) => { await p.mouse.move(200, 400); for (let k = 0; k < by; k += 200) { await p.mouse.wheel(0, 200); await p.waitForTimeout(30); } await p.waitForTimeout(500); };
  const end = () => p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)).then(() => p.waitForTimeout(300));

  await p.goto(BASE + "/"); await p.locator("main").waitFor(); await p.waitForTimeout(900);
  await see("first run");
  await p.locator('.lib-tools input[type="file"], input[type="file"]').first().setInputFiles(IMPORT);
  await p.waitForFunction(n => document.querySelectorAll(".book-card").length >= n, IMPORT.length, { timeout: 60000 }).catch(() => fail(`${setup}: the ${IMPORT.length} items did not all arrive`));

  await part("library", async () => {
    await home(); await see("library"); await end(); await see("library, end", { atEnd: true });
    await home(); await p.locator(".card-more").first().click(); await p.waitForTimeout(400); await see("library, one item's menu"); await p.keyboard.press("Escape");
  });
  await part("reader", async () => {
    await open("Meditations"); await see("reader, opening");
    await down(); await see("reader, reading down"); await end(); await see("reader, end of a chapter", { atEnd: true });
    await p.goto(p.url()); await p.waitForTimeout(500); await btn("More").click(); await p.waitForTimeout(500); await see("reader, more"); await p.keyboard.press("Escape");
    for (const [what, label] of [["contents", "Contents"], ["search", "Search in this book"], ["marks", "Marks"], ["text settings", "Text settings"], ["translate", "Translate chapter"], ["ask", "Ask about this book"]]) {
      await p.goto(p.url()); await p.locator(".prose [data-b]").first().waitFor(); await p.waitForTimeout(400);
      await tool(label); await p.waitForTimeout(500); await see(`reader, ${what}`);
    }
  });
  await part("selection", async () => {
    await open("The Patience of Gardeners"); await see("reader, essay");
    await p.evaluate(() => { const el = [...document.querySelectorAll(".prose [data-b]")].find(e => e.textContent.length > 120), r = document.createRange(), n = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode(); r.setStart(n, 0); r.setEnd(n, 60); getSelection().removeAllRanges(); getSelection().addRange(r); el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); });
    await p.locator(".seltools").waitFor(); await see("reader, selected words");
  });
  await part("listen", async () => {
    await open("The Patience of Gardeners"); await btn("Listen").click(); await p.locator(".player.full").waitFor(); await p.waitForTimeout(700); await see("listen");
    await p.locator(".pl-rate").click(); await p.waitForTimeout(500); await see("listen, speed"); await p.keyboard.press("Escape");
    await p.locator("button.pl-more").click(); await p.waitForTimeout(500); await see("listen, more"); await p.locator(".sh-row", { hasText: "voice" }).first().click(); await p.waitForTimeout(400); await see("listen, voices"); await p.keyboard.press("Escape");
    await down(); await see("listen, reading down");
  });
  await part("podcast", async () => {
    await open("#507"); await p.locator(".player.full").waitFor(); await see("podcast");
    await p.locator(".pl-play").click(); await p.waitForTimeout(900); await see("podcast, playing");
    await p.locator(".pl-rate").click(); await p.waitForTimeout(500); await see("podcast, speed"); await p.keyboard.press("Escape");
    await down(); await see("podcast, reading down"); await p.mouse.wheel(0, -120); await p.waitForTimeout(500); await btn("Ask about this episode").click(); await p.waitForTimeout(600); await see("podcast, ask"); await p.locator(".panel .ptop .icon").click();
    await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(400);
    await p.locator(`.rbar a.icon`).first().click(); await p.locator(".player.mini").waitFor(); await p.waitForTimeout(400); await see("podcast, playing over the library");
    await p.locator(".pl-play").click(); await p.waitForTimeout(300); await see("podcast, paused over the library");
  });
  await part("video", async () => {
    await open("Compound Interest"); await p.locator(".player.full").waitFor(); await p.waitForTimeout(500); await see("video");
    await p.locator(".pl-play").click(); await p.waitForTimeout(600); await p.locator(".pl-rate").click(); await p.waitForTimeout(500); await see("video, speed"); await p.keyboard.press("Escape");
    await btn("Transcript").click(); await p.waitForTimeout(500); await down(900); await see("video, transcript");
    await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(500); await p.locator("button.pl-more").click(); await p.locator(".sh-row", { hasText: "Full screen" }).click(); await p.waitForTimeout(600); await see("video, full screen");
    // nothing of the page shows around the picture, also with a background picture: the strip above the video is black
    const strip = (await p.screenshot({ clip: { x: 20, y: 150, width: 200, height: 100 } })).toString("base64");
    const lit = await p.evaluate(async b64 => { const i = new Image(); i.src = "data:image/png;base64," + b64; await i.decode(); const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const g = c.getContext("2d"); g.drawImage(i, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (d[k] + d[k + 1] + d[k + 2] > 24) n++; return n; }, strip);
    if (lit && innerPhone(setup)) fail(`${setup}: the page shows around a full-screen video (${lit} pixels)`);
  });
  await part("post", async () => { await open("Post by @slowwork"); await see("post"); });
  await part("pdf", async () => { await open("ledger"); await see("pdf"); });
  await part("ideas", async () => { for (const v of ["List", "Graph", "Tree"]) { await p.goto(BASE + "/ideas"); await p.locator(".ideas .seg button", { hasText: v }).click(); await p.waitForTimeout(900); await see(`ideas, ${v.toLowerCase()}`); } });
  await part("places", async () => { await p.goto(BASE + "/places"); await p.waitForTimeout(700); await see("places"); });
  await part("discover", async () => { await p.goto(BASE + "/discover"); await p.waitForTimeout(900); await see("discover"); await end(); await see("discover, end", { atEnd: true }); });
  await part("wiser", async () => { await p.goto(BASE + "/wiser"); await p.waitForTimeout(700); await see("wiser"); });
  await part("settings", async () => {
    await p.goto(BASE + "/settings"); await p.waitForTimeout(700); await see("settings"); await end(); await see("settings, end", { atEnd: true });
    const n = await p.locator("main .setnav button, main .setlist button, main .setrow").count();
    for (let i = 0; i < n; i++) { await p.goto(BASE + "/settings"); await p.waitForTimeout(400); const row = p.locator("main .setnav button, main .setlist button, main .setrow").nth(i), name = (await row.innerText()).split("\n")[0].slice(0, 24); await row.click(); await p.waitForTimeout(400); await see(`settings, ${name}`); await end(); await see(`settings, ${name}, end`, { atEnd: true }); }
  });
  // the same panels for a reader who has an AI key: a stand-in answers
  await part("answers", async () => {
    await ctx.route("https://api.deepseek.com/chat/completions", r => {
      const h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }; if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: h });
      const all = JSON.parse(r.request().postData()).messages, sys = all[0].content, say = text => r.fulfill({ status: 200, headers: h, contentType: "text/event-stream", body: `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n` });
      if (/You prepare a search/.test(sys)) return say('{"kind":"compare","queries":["patience garden work","port power grain"],"items":[]}');
      if (/disagree only when/.test(sys)) return say("Yes: they disagree on what patience is for.\n\n## Does patience mean waiting?\n\nThe gardener says no: it is small work, done daily [1.1].\n\nThe episode answers with trade: whoever held the grain could wait [2.1].\n\n**Different cases**: one speaks of a garden, the other of a city. Hold both.\n\nFOLLOWUPS: What does the post add? | Where do they agree?");
      const m = all.at(-1).content, id = /^\[(\d+\.\d+)\]/m.exec(typeof m === "string" ? m : m.find(x => x.type === "text").text)?.[1], text = `He treats anger as a weakness, not a strength${id ? ` [${id}]` : ""}. The insult is outside you; the judgment that it harmed you is yours.\n\n- **Notice** the judgment.\n- **Withhold** it for a moment.\n\nTry it with the next message that annoys you.`;
      return r.fulfill({ status: 200, headers: h, contentType: "text/event-stream", body: `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n` });
    });
    await p.evaluate(() => localStorage.setItem("vic:aikey:deepseek", "sk-mock-not-a-real-key"));
    await open("Meditations"); await tool("Ask about this book"); await p.getByLabel("Question").waitFor(); await p.waitForTimeout(400); await see("answers, ask"); await p.locator(".panel").getByRole("button", { name: "Options" }).click(); await p.waitForTimeout(300); await see("answers, ask options");
    await p.getByLabel("Question").fill("What does he say about anger?"); await p.keyboard.press("Enter"); await p.locator(".answer").first().waitFor(); await p.waitForTimeout(700); await see("answers, answered");
    await p.goto(BASE + "/ideas?tab=chat"); await p.waitForTimeout(900); await see("answers, library chat"); await p.locator(".libchat-starter").nth(1).click(); await p.locator(".libchat-stream .ans-tools").waitFor(); await p.waitForTimeout(500); await see("answers, library answered");
  });
  await part("lesson", async () => { await p.goto(BASE + "/wiser/lessons"); await p.waitForTimeout(600); await see("lesson, list"); await p.locator(".lessons a").first().click(); await p.locator(".lessonbody").waitFor(); await p.waitForTimeout(500); await see("lesson"); await end(); await see("lesson, end", { atEnd: true }); });
  if (errors.length) fail(`${setup}: page errors: ${[...new Set(errors)].join(" | ")}`);
  await ctx.close();
};
// a few setups side by side: each has its own library and its own page
const left = [...RUN]; await Promise.all(Array.from({ length: 4 }, async () => { for (let s; (s = left.shift());) await walk(s); }));
for (const r of looked()) for (const f of r.found) { failed++; console.error(`${r.setup}  ${r.name}  ${f.rule}  ${f.where}  ${f.detail}`); }
for (const f of await sheet(await b.newContext(), OUT)) console.log("sheet", f);
await b.close(); if (!process.argv[3]) rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `look: ${failed} thing(s) a reader would send back` : `look: PASS, ${looked().length} screens; now open the sheets`);
process.exit(failed ? 1 : 0);
