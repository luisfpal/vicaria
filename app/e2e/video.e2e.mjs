// End to end: a saved video keeps sounding when the reader leaves it, as YouTube does in Brave or a video podcast in
// Spotify. Away from the reader nothing of the video shows but the app's one player, which pauses it and brings the
// reader back; the same picture, never reloaded, goes back over its place in the reader. The speed is any value the
// embed plays (0.25 to 2), set on the player's ruler. A video that is paused when the reader leaves is closed. It also
// loads on an isolated page, which every page is from the second visit on (sw.template.js).
// YouTube's embed is replaced by a page that speaks its postMessage protocol, so the test runs offline.
// Usage: node e2e/video.e2e.mjs [baseUrl] [shotsDir]
import { chromium } from "./engine.mjs";
import { build } from "rolldown";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
const SHOTS = process.argv[3] || ""; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), "vic-video-"));
let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };

await build({ input: "src/core/article.ts", platform: "node", output: { file: join(tmp, "article.mjs"), format: "esm", codeSplitting: false }, logLevel: "silent" });
const A = await import(join(tmp, "article.mjs"));
const TEXT = `Welcome back. Today we talk about compound interest, and why it is the most patient force in your financial life.

If you save one hundred dollars a month and it grows seven percent a year, the first decade looks like nothing happened.

That is the whole lesson. Start early, stay consistent, and let time do the part you cannot.`;
writeFileSync(join(tmp, "video.epub"), A.buildArticleEpub(Object.assign(A.articleFromText("Compound Interest, Slowly", TEXT, "Money Basics", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"), { kind: "video", platform: "YouTube" })));

writeFileSync(join(tmp, "timed.epub"), A.buildArticleEpub({ title: "The Patient Curve", author: "Money Basics", lang: "en", sourceUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", kind: "video", platform: "YouTube", wordCount: 60,
  bodyHtml: [0, 42, 90].map(at => `<p id="yt-${at}">${TEXT.split("\n\n")[at % 3]}</p>`).join("") }));

// the embed: answers "listening" with onReady, plays and pauses on command, and reports its state and time as YouTube does
const EMBED = `<!doctype html><body style="margin:0;background:#123"><script>
let state = -1, t = 0, rate = 1, timer = 0, then = 0; /* time goes by the clock, as a real video does: a browser slows the timers of a frame out of sight */ window.__cmds = [];
const send = info => parent.postMessage(JSON.stringify({ event: "infoDelivery", info }), "*");
addEventListener("message", e => {
  let d; try { d = JSON.parse(e.data); } catch { return; }
  if (d.event === "listening") { parent.postMessage(JSON.stringify({ event: "onReady" }), "*"); return; }
  if (d.event !== "command") return;
  window.__cmds.push(d.func + (d.args?.length ? ":" + d.args.join(",") : ""));
  if (d.func === "playVideo" && state !== 1) { state = 1; send({ playerState: 1, currentTime: t }); clearInterval(timer); then = Date.now(); timer = setInterval(() => { t += (Date.now() - then) / 1000 * rate; then = Date.now(); send({ currentTime: t, playerState: 1 }); }, 250); }
  if (d.func === "pauseVideo" && state === 1) { state = 2; clearInterval(timer); send({ playerState: 2, currentTime: t }); }
  if (d.func === "setPlaybackRate") { rate = +d.args[0]; send({ playbackRate: rate }); }
  if (d.func === "seekTo") { t = +d.args[0]; send({ currentTime: t }); }
});
window.__state = () => ({ state, t, rate });
</script></body>`;

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
let loads = 0;
await ctx.route(/^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//, r => { loads++; return r.fulfill({ status: 200, contentType: "text/html", body: EMBED }); });
await ctx.route(/i\.ytimg\.com/, r => r.fulfill({ status: 404, body: "" }));
const p = await ctx.newPage();
const errors = []; p.on("pageerror", e => errors.push(String(e)));
const embed = () => p.frames().find(f => /youtube\.com\/embed\//.test(f.url()));
const yt = async () => (await embed()?.evaluate(() => window.__state()).catch(() => null)) ?? null;

await p.goto(BASE + "/");
await p.locator('.lib-tools input[type="file"]').setInputFiles(join(tmp, "video.epub"));
await p.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 30000 });
const bookUrl = p.url().split("?")[0];
// a video opens with its player showing
await p.waitForFunction(() => document.querySelector(".yt-host iframe"), null, { timeout: 5000 }).catch(() => fail("no player on opening the video"));
await p.waitForFunction(() => !!document.querySelector(".pl-play"), null, { timeout: 5000 });
await p.waitForTimeout(500);

// the player lies exactly over its place in the reader
const over = () => p.evaluate(() => { const a = document.querySelector(".yt-frame")?.getBoundingClientRect(), h = document.querySelector(".yt-host")?.getBoundingClientRect(); return a && h ? Math.max(Math.abs(a.top - h.top), Math.abs(a.left - h.left), Math.abs(a.width - h.width), Math.abs(a.height - h.height)) : 999; });
if (await over() > 1) fail(`the player is not over its place in the reader (off by ${await over()} px)`);
await p.evaluate(() => scrollBy(0, 120)); await p.waitForTimeout(150);
if (await over() > 1) fail(`the player does not follow the page when it scrolls (off by ${await over()} px)`);
await p.evaluate(() => scrollTo(0, 0));

await p.locator(".pl-play").click();
await p.waitForFunction(() => /Pause/.test(document.querySelector(".pl-play")?.getAttribute("aria-label") || ""), null, { timeout: 4000 }).catch(() => fail("play did not play"));

// playing, it stays whole under the header while the reader scrolls the text, as YouTube's does; paused, it scrolls away
const pin = () => p.evaluate(() => { const h = document.querySelector(".yt-host")?.getBoundingClientRect(), bar = document.querySelector(".rbar")?.getBoundingClientRect(); return h && bar ? { gap: Math.round(h.top - bar.bottom), h: h.height } : null; });
await p.evaluate(() => { document.querySelector(".pagewrap")?.removeAttribute("hidden"); document.querySelector(".prose")?.append(Object.assign(document.createElement("div"), { style: "height:3000px" })); scrollTo(0, 1200); });
await p.waitForTimeout(250);
const pinned = await pin();
if (!pinned || pinned.gap < 0 || pinned.gap > 4 || pinned.h < 100) fail(`playing, the video is not whole under the header after scrolling (${JSON.stringify(pinned)})`);
if (await over() > 1) fail(`pinned, the player is not over its place (off by ${await over()} px)`);
// pinned sticky video must stay below reader drawers (Ask, Contents, Text) and must not borrow cinema z-index
const zCheck = await p.evaluate(() => {
  const h = document.querySelector(".yt-host");
  return h ? { cinema: h.classList.contains("cinema"), z: Number(getComputedStyle(h).zIndex) || 0 } : null;
});
if (!zCheck || zCheck.cinema || zCheck.z >= 35) fail(`pinned video would cover reader panels (${JSON.stringify(zCheck)})`);
await p.locator(".pl-play").click();
await p.waitForTimeout(250);
const loose = await pin();
if (!loose || loose.gap > -100) fail(`paused, the video stays pinned over the text (${JSON.stringify(loose)})`);
await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(150);
await p.locator(".pl-play").click();
await p.waitForFunction(() => /Pause/.test(document.querySelector(".pl-play")?.getAttribute("aria-label") || ""), null, { timeout: 4000 });

// any speed the embed plays, in place: the player keeps its size and stays whole on the screen
const box0 = await p.locator(".player.full").boundingBox();
await p.locator(".pl-rate").click();
for (let k = 0; k < 13; k++) await p.getByRole("button", { name: "Faster", exact: true }).click();
await p.waitForTimeout(200);
if ((await yt())?.rate !== 1.65) fail(`the picked speed is not the player's (${(await yt())?.rate})`);
const box1 = await p.locator(".player.full").boundingBox();
if (Math.abs(box1.height - box0.height) > 1 || box1.x < 0 || box1.x + box1.width > 390 || box1.y + box1.height > 844) fail(`with the ruler the player is not whole on the screen (${JSON.stringify(box1)})`);
for (let k = 0; k < 12; k++) await p.getByRole("button", { name: "Faster", exact: true }).click({ force: true }).catch(() => {});
await p.waitForTimeout(200);
if ((await yt())?.rate !== 2) fail(`the ruler goes past what YouTube plays (${(await yt())?.rate})`);
await p.keyboard.press("Escape");

// full screen, also with the phone held sideways: the way out is above the picture, and it works
await p.getByRole("button", { name: "Sound options" }).click(); await p.getByRole("button", { name: "Full screen" }).click();
for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
  await p.setViewportSize(size); await p.waitForTimeout(300);
  const top = await p.evaluate(() => { const x = document.querySelector(".yt-exit").getBoundingClientRect(), f = document.querySelector(".yt-host").getBoundingClientRect(), at = (x, y) => document.elementFromPoint(x, y); return { exit: !!at(x.x + 22, x.y + 22)?.closest(".yt-exit"), picture: at(f.x + f.width / 2, f.y + f.height / 2)?.tagName }; });
  if (!top.exit || top.picture !== "IFRAME") fail(`full screen at ${size.width} px: ${JSON.stringify(top)}`);
}
await p.locator(".yt-exit").click({ timeout: 3000 }).catch(() => fail("full screen has no way out sideways"));
await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300);
// the phone's Back leaves the full screen and stays with the video, and so does Escape
for (const [name, out] of [["Back", () => p.evaluate(() => history.back())], ["Escape", () => p.keyboard.press("Escape")]]) {
  await p.getByRole("button", { name: "Sound options" }).click(); await p.getByRole("button", { name: "Full screen" }).click();
  await p.locator(".yt-exit").waitFor({ timeout: 3000 }); await p.waitForTimeout(300); await out(); await p.waitForTimeout(500);
  const now = await p.evaluate(() => ({ full: !!document.querySelector(".yt-exit"), video: !!document.querySelector(".yt-dock") }));
  if (now.full || !now.video) fail(`${name} in full screen: ${JSON.stringify(now)}`);
}

// leave the reader: it goes on unseen, the same player
await p.locator(`a.icon[href$="/"]`).first().click();
await p.waitForSelector(".library");
await p.waitForTimeout(300);
const s0 = await yt();
await p.waitForTimeout(1500);
const s1 = await yt();
if (!s1 || s1.state !== 1 || s1.t - s0.t < 1) fail(`the video stopped when the reader left it (${JSON.stringify(s0)} -> ${JSON.stringify(s1)})`);
if (loads !== 1) fail(`the player was loaded again (${loads} loads)`);
// nothing of the video shows outside the reader: no corner player over the library, only the bar
const seen = await p.evaluate(() => { const h = document.querySelector(".yt-host"); if (!h) return null; const r = h.getBoundingClientRect(), cs = getComputedStyle(h); return { onScreen: r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight && r.width > 0 && r.height > 0, opacity: +cs.opacity }; });
if (!seen) fail("the player was removed when the reader left (it must play on)");
else if (seen.onScreen && seen.opacity > 0) fail("the video shows over the library: only the now-playing bar should");
// the lock screen keeps the video while the reader is elsewhere (on Android this session keeps the page alive with the
// screen off; clearing it when the reader left silenced the video as soon as the app went to the background)
const ms = await p.evaluate(() => ({ title: navigator.mediaSession.metadata?.title, state: navigator.mediaSession.playbackState }));
if (!/Compound Interest/.test(ms.title || "") || ms.state !== "playing") fail(`away, the lock screen lost the video (${JSON.stringify(ms)})`);
const nb = p.locator(".player.mini");
await nb.waitFor({ timeout: 3000 }).catch(() => fail("no player for the video over the library"));
if (!/Compound Interest/.test(await nb.locator(".pl-title").textContent().catch(() => ""))) fail("the player does not name the video");
if (SHOTS) await p.screenshot({ path: join(SHOTS, "video-away.png") });

// the bar pauses and plays it
await nb.getByRole("button", { name: "Pause" }).click();
await p.waitForTimeout(400);
if ((await yt())?.state !== 2) fail("the bar's pause did not pause the video");
await nb.getByRole("button", { name: "Play" }).waitFor({ timeout: 2000 }).catch(() => fail("the bar does not show the video paused"));
await nb.getByRole("button", { name: "Play" }).click();
await p.waitForTimeout(400);
if ((await yt())?.state !== 1) fail("the bar's play did not play the video");

// back by the bar: the same player, over its place again, still playing
await nb.locator(".pl-what").click();
await p.waitForURL(u => String(u).startsWith(bookUrl), { timeout: 5000 }).catch(() => fail("the bar did not bring the reader back"));
await p.waitForFunction(() => /Pause/.test(document.querySelector(".pl-play")?.getAttribute("aria-label") || ""), null, { timeout: 4000 }).catch(() => fail("back in the reader, its controls do not show the video playing"));
await p.waitForTimeout(300);
if (await p.locator(".yt-host.away").count()) fail("back in the reader, the player stayed hidden");
if (await over() > 1) fail(`back in the reader, the player is not over its place (off by ${await over()} px)`);
if (loads !== 1) fail(`coming back loaded the player again (${loads} loads)`);
if ((await yt())?.state !== 1) fail("coming back stopped the video");
await p.locator(".player.full").waitFor({ timeout: 3000 }).catch(() => fail("back at the video, the player is not whole"));
if (SHOTS) await p.screenshot({ path: join(SHOTS, "video-back.png") });

// paused, then leaving: nothing keeps going and nothing is left in the corner
await p.locator(".pl-play").click();
await p.waitForTimeout(400);
await p.locator(`a.icon[href$="/"]`).first().click();
await p.waitForSelector(".library");
await p.waitForTimeout(300);
if (await p.locator(".yt-host iframe").count()) fail("a paused video was kept playing after leaving the reader");
if (await p.locator(".yt-host").isVisible()) fail("a video that is not playing left its empty frame over the library");
if (await p.locator(".player").count()) fail("a player for a video that was closed");

// a call, a locked screen and another app take the sound away and give it back: at the same moment, as in Brave; so
// does the app closed and opened again
{
  // back at a saved second, before YouTube has said how long the video is
  await p.evaluate(k => localStorage.setItem(k, JSON.stringify({ sec: 50, updatedAt: Date.now() })), "vic:yt:pos:" + "dQw4w9WgXcQ");
  await p.goto(bookUrl); await p.locator(".pl-play").waitFor(); await p.waitForTimeout(600);
  const [at, cut] = await p.evaluate(() => [document.querySelector(".pl-at").textContent, document.querySelector(".pl-bars .lit").style.clipPath]);
  if (at !== "0:50" || !cut.startsWith("inset(0px 100%")) fail(`at ${at} of an unknown length the line is drawn as ${cut}`);
  // looked at and left without a sound, twice: its place does not move back each time
  await p.goto(BASE + "/"); await p.goto(bookUrl); await p.locator(".pl-play").waitFor(); await p.waitForTimeout(400);
  if (await p.locator(".pl-at").textContent() !== "0:50") fail(`opened again without playing, the video stands at ${await p.locator(".pl-at").textContent()}, not 0:50`);
  await p.evaluate(k => localStorage.removeItem(k), "vic:yt:pos:" + "dQw4w9WgXcQ");
  await p.goto(bookUrl); await p.locator(".pl-play").waitFor(); await p.waitForTimeout(600);
  const own = (func, ...args) => embed().evaluate(d => dispatchEvent(new MessageEvent("message", { data: d })), JSON.stringify({ event: "command", func, args }));
  await p.locator(".pl-play").click(); await p.waitForTimeout(300);
  await own("seekTo", 60); await p.waitForTimeout(300); await own("pauseVideo"); await p.waitForTimeout(300);
  if (await p.locator(".pl-play").getAttribute("aria-label") !== "Play") fail("paused by a call, the player still shows it playing");
  await own("playVideo"); await p.waitForTimeout(400);
  const t1 = (await yt())?.t; if (!(t1 >= 60 && t1 < 63)) fail(`after a call the video goes on at ${t1} s, not at 60`);
  await p.locator(".pl-play").click(); await p.waitForTimeout(300); await p.locator(".pl-play").click(); await p.waitForTimeout(400);
  const t3 = (await yt())?.t; if (!(t3 >= 60 && t3 < 65)) fail(`after a pause the video goes on at ${t3} s, not where it was`);
  await own("pauseVideo"); await own("seekTo", 200); await p.waitForTimeout(300); await own("playVideo"); await p.waitForTimeout(400);
  const t2 = (await yt())?.t; if (!(t2 >= 200 && t2 < 203)) fail(`a place chosen on the picture was moved (${t2} s, not 200)`);
  // a thumb that scrolls the page and starts on the player's line moves the page, not the video (Chromium: real touch)
  if (!process.env.VIC_ENGINE || process.env.VIC_ENGINE === "chromium") {
    const cdp = await ctx.newCDPSession(p);
    await embed().evaluate(() => parent.postMessage(JSON.stringify({ event: "infoDelivery", info: { duration: 600 } }), "*")); await p.waitForTimeout(300);
    const l = await p.locator(".pl-line").boundingBox(), x = l.x + l.width * 0.8, y = l.y + l.height / 2;
    const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await touch("touchStart", x, y); for (let k = 1; k <= 12; k++) { await touch("touchMove", x, y - k * 25); await p.waitForTimeout(16); } await touch("touchEnd");
    await p.waitForTimeout(400);
    const t3 = (await yt())?.t; if (!(t3 < 210)) fail(`a swipe up that began on the line moved the video to ${t3} s`);
    // the same finger, sideways, still seeks
    const m = await p.locator(".pl-line").boundingBox(), y1 = m.y + m.height / 2;
    await touch("touchStart", m.x + m.width * 0.4, y1); for (let k = 1; k <= 10; k++) { await touch("touchMove", m.x + m.width * (0.4 + 0.01 * k), y1); await p.waitForTimeout(16); } await touch("touchEnd");
    await p.waitForTimeout(400);
    const t4 = (await yt())?.t; if (!(t4 > 285 && t4 < 320)) fail(`a finger along the line did not seek to the middle (${t4} s of 600)`);
    // half of it watched, the library says so and offers to go on, with the transcript never opened
    await p.locator(`a.icon[href$="/"]`).first().click(); await p.waitForSelector(".library"); await p.waitForTimeout(300);
    const pct = await p.locator(".resume").textContent().catch(() => ""); if (!/5\d%|49%/.test(pct || "")) fail(`half watched, the library does not say so ("${pct}")`);
    const card = await p.locator(".book-card", { hasText: "Compound Interest" }).first().textContent(); if (!/10 min/.test(card)) fail(`a video of ten minutes says "${card}"`);
  }
}

// a video its owner keeps off other sites, on a phone: YouTube's own page in the app's overlay (WatchOverlay.kt), and the
// lock screen shows and controls it like every other sound. A time tapped in its transcript plays from there.
{
  const c3 = await b.newContext({ viewport: { width: 390, height: 844 } }), q = await c3.newPage(); q.on("pageerror", e => errors.push(String(e)));
  await c3.addInitScript(() => {
    if (top !== self) return;
    const said = window.__said = []; const log = k => (...a) => { said.push([k, ...a]); return true; };
    window.VicariaWatchHost = { open: log("open"), command: log("command") };
    window.VicariaMedia = { show: log("show"), art: log("art"), stop: log("stop") };
  });
  await c3.route(/^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//, r => r.fulfill({ status: 200, contentType: "text/html", body: `<script>addEventListener("message", e => { if (JSON.parse(e.data).event === "listening") parent.postMessage(JSON.stringify({ event: "onError", info: 150 }), "*"); });</script>` }));
  await q.goto(BASE + "/"); await q.locator('.lib-tools input[type="file"]').setInputFiles(join(tmp, "timed.epub")); await q.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 30000 });
  const last = k => q.evaluate(k => window.__said.filter(x => x[0] === k).at(-1), k), dev = (f, ...a) => q.evaluate(([f, a]) => window[f]?.(...a), [f, a]);
  await q.locator(".yt-bigplay").click(); await q.waitForTimeout(200);
  if (String(await last("open")) !== "open,dQw4w9WgXcQ,0") fail(`the overlay was not opened (${await last("open")})`);
  await dev("__vicWatchTime", 12, true, 300, 1); await dev("__vicWatchTime", 60, true, 300, 1); await q.waitForTimeout(100);
  const card = await last("show"); if (card?.[1] !== "The Patient Curve" || card[3] !== true || card[5] !== 60000 || card[6] !== 300000) fail(`the lock screen does not follow the overlay (${JSON.stringify(card)})`);
  await dev("__vicMediaAction", "fwd"); if (String(await last("command")) !== "command,seek:75000") fail(`forward on the lock screen: ${await last("command")}`);
  await dev("__vicMediaAction", "pause"); await dev("__vicWatchTime", 60, false, 300, 1); await dev("__vicMediaAction", "play");
  const cmds = await q.evaluate(() => window.__said.filter(x => x[0] === "command").slice(-3).map(x => x[1]).join(" ")); if (cmds !== "seek:75000 pause play") fail(`pause and play on the lock screen: ${cmds}`);
  await dev("__vicWatchDone", 58, false, "dQw4w9WgXcQ"); await q.waitForTimeout(100);
  if ((await q.evaluate(() => window.__said.at(-1)[0])) !== "stop") fail("the overlay is closed and the lock screen still shows it");
  await q.getByRole("button", { name: "Transcript", exact: true }).click(); await q.locator("[data-yt-sec='42']").click({ position: { x: 20, y: 10 } }); await q.waitForTimeout(200);
  if (String(await last("open")) !== "open,dQw4w9WgXcQ,42") fail(`a time tapped in the transcript did not play from there (${await last("open")})`);
  await c3.close();
}

// a page the service worker serves is isolated (the models' threads need it), and a browser refuses to frame another
// site there unless the frame carries no credentials: the video must load on the second visit as on the first
if (!process.env.VIC_ENGINE) {
  const c2 = await b.newContext({ viewport: { width: 1280, height: 800 } }), q = await c2.newPage();
  await c2.route(/^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//, r => r.fulfill({ status: 200, contentType: "text/html", body: EMBED }));
  await q.goto(BASE + "/"); await q.evaluate(() => navigator.serviceWorker.ready.then(() => 0)); await q.reload();
  await q.waitForFunction(() => self.crossOriginIsolated, null, { timeout: 10000 }).catch(() => fail("the second visit is not isolated: this check proves nothing"));
  await q.locator('.lib-tools input[type="file"]').setInputFiles(join(tmp, "video.epub"));
  await q.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 30000 }); await q.locator(".pl-play").waitFor(); await q.waitForTimeout(800);
  await q.locator(".pl-play").click(); await q.waitForTimeout(600);
  const f = q.frames().find(f => /youtube\.com\/embed\//.test(f.url())), st = await f?.evaluate(() => window.__state()).catch(() => null);
  if (st?.state !== 1) fail(`on an isolated page the video does not load (${JSON.stringify(st ?? null)})`);
  await c2.close();
}

// YouTube asks for a sign-in inside its picture and tells the page nothing: the player stops loading and says so
{
  const c3 = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await c3.route(/^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//, r => r.fulfill({ status: 200, contentType: "text/html", body: `<script>addEventListener("message", e => { if (/listening/.test(e.data)) parent.postMessage(JSON.stringify({ event: "onReady" }), "*"); });</script>Sign in to confirm` }));
  await c3.route(/i\.ytimg\.com/, r => r.fulfill({ status: 404, body: "" }));
  const q = await c3.newPage(); await q.goto(BASE + "/");
  await q.locator('.lib-tools input[type="file"]').setInputFiles(join(tmp, "video.epub"));
  await q.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 30000 }); await q.locator(".pl-play").waitFor(); await q.waitForTimeout(800);
  await q.locator(".pl-play").click();
  await q.getByText("YouTube did not start the video.").waitFor({ timeout: 20000 }).catch(() => fail("YouTube refuses in silence and the app says nothing"));
  if (await q.locator(".pl-play").getAttribute("aria-label") !== "Play") fail("refused by YouTube, the player still shows it playing");
  if (!await q.getByRole("button", { name: "Watch on YouTube" }).isVisible()) fail("refused by YouTube, no way to watch it there");
  await c3.close();
}

if (errors.length) fail(`page errors: ${errors.join(" | ").slice(0, 300)}`);
await b.close();
rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `video: ${failed} failure(s)` : "video: PASS");
process.exit(failed ? 1 : 0);
