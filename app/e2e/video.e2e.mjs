// End to end: a saved video keeps sounding when the reader leaves it, as YouTube does in Brave or a video podcast in
// Spotify. Away from the reader nothing of the video shows but the now-playing bar, which pauses it and brings the
// reader back; the same player, never reloaded, goes back over its place in the reader. The speed is any value the
// embed plays (0.25 to 2), chosen in a picker. A video that is paused when the reader leaves is closed.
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

await build({ input: "src/core/article.ts", platform: "node", output: { file: join(tmp, "article.mjs"), format: "esm" }, logLevel: "silent" });
const A = await import(join(tmp, "article.mjs"));
const TEXT = `Welcome back. Today we talk about compound interest, and why it is the most patient force in your financial life.

If you save one hundred dollars a month and it grows seven percent a year, the first decade looks like nothing happened.

That is the whole lesson. Start early, stay consistent, and let time do the part you cannot.`;
writeFileSync(join(tmp, "video.epub"), A.buildArticleEpub(Object.assign(A.articleFromText("Compound Interest, Slowly", TEXT, "Money Basics", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"), { kind: "video", platform: "YouTube" })));

// the embed: answers "listening" with onReady, plays and pauses on command, and reports its state and time as YouTube does
const EMBED = `<!doctype html><body style="margin:0;background:#123"><script>
let state = -1, t = 0, rate = 1, timer = 0; window.__cmds = [];
const send = info => parent.postMessage(JSON.stringify({ event: "infoDelivery", info }), "*");
addEventListener("message", e => {
  let d; try { d = JSON.parse(e.data); } catch { return; }
  if (d.event === "listening") { parent.postMessage(JSON.stringify({ event: "onReady" }), "*"); return; }
  if (d.event !== "command") return;
  window.__cmds.push(d.func + (d.args?.length ? ":" + d.args.join(",") : ""));
  if (d.func === "playVideo" && state !== 1) { state = 1; send({ playerState: 1, currentTime: t }); clearInterval(timer); timer = setInterval(() => { t += 0.25 * rate; send({ currentTime: t, playerState: 1 }); }, 250); }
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
await p.waitForFunction(() => !!document.querySelector(".yt-play"), null, { timeout: 5000 });
await p.waitForTimeout(500);

// the player lies exactly over its place in the reader
const over = () => p.evaluate(() => { const a = document.querySelector(".yt-frame")?.getBoundingClientRect(), h = document.querySelector(".yt-host")?.getBoundingClientRect(); return a && h ? Math.max(Math.abs(a.top - h.top), Math.abs(a.left - h.left), Math.abs(a.width - h.width), Math.abs(a.height - h.height)) : 999; });
if (await over() > 1) fail(`the player is not over its place in the reader (off by ${await over()} px)`);
await p.evaluate(() => scrollBy(0, 120)); await p.waitForTimeout(150);
if (await over() > 1) fail(`the player does not follow the page when it scrolls (off by ${await over()} px)`);
await p.evaluate(() => scrollTo(0, 0));

await p.locator(".yt-play").click();
await p.waitForFunction(() => /Pause/.test(document.querySelector(".yt-play")?.getAttribute("aria-label") || ""), null, { timeout: 4000 }).catch(() => fail("play did not play"));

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
await p.locator(".yt-play").click();
await p.waitForTimeout(250);
const loose = await pin();
if (!loose || loose.gap > -100) fail(`paused, the video stays pinned over the text (${JSON.stringify(loose)})`);
await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(150);
await p.locator(".yt-play").click();
await p.waitForFunction(() => /Pause/.test(document.querySelector(".yt-play")?.getAttribute("aria-label") || ""), null, { timeout: 4000 });

// any speed the embed plays, from the picker: and the picker must be visibly unclipped on a phone screen
await p.locator(".yt-rate").click();
const popBox = await p.evaluate(() => {
  const pop = document.querySelector(".speed-pop");
  if (!pop) return null;
  const r = pop.getBoundingClientRect();
  let clipped = false;
  for (let el = pop.parentElement; el && el !== document.body; el = el.parentElement) {
    const ov = getComputedStyle(el).overflow;
    if (ov === "hidden" || ov === "clip") {
      const pr = el.getBoundingClientRect();
      if (r.bottom > pr.bottom + 1 || r.top < pr.top - 1 || r.left < pr.left - 1 || r.right > pr.right + 1) clipped = true;
    }
  }
  return { left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height), vw: innerWidth, clipped };
});
if (!popBox || popBox.clipped || popBox.left < 0 || popBox.right > popBox.vw || popBox.h < 60) {
  fail(`speed picker popover is clipped or off-screen (${JSON.stringify(popBox)})`);
}
await p.locator(".speed-pop").getByRole("button", { name: "1.5×" }).click();
for (let k = 0; k < 3; k++) await p.locator(".speed-pop").getByRole("button", { name: "+0.05" }).click();
await p.waitForTimeout(200);
if ((await yt())?.rate !== 1.65) fail(`the picked speed is not the player's (${(await yt())?.rate})`);
await p.keyboard.press("Escape");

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
const nb = p.locator(".now-bar");
await nb.waitFor({ timeout: 3000 }).catch(() => fail("no now-playing bar for the video"));
if (!/Compound Interest/.test(await nb.locator(".now-title").textContent().catch(() => ""))) fail("the bar does not name the video");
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
await nb.locator(".now-title").click();
await p.waitForURL(u => String(u).startsWith(bookUrl), { timeout: 5000 }).catch(() => fail("the bar did not bring the reader back"));
await p.waitForFunction(() => /Pause/.test(document.querySelector(".yt-play")?.getAttribute("aria-label") || ""), null, { timeout: 4000 }).catch(() => fail("back in the reader, its controls do not show the video playing"));
await p.waitForTimeout(300);
if (await p.locator(".yt-host.away").count()) fail("back in the reader, the player stayed hidden");
if (await over() > 1) fail(`back in the reader, the player is not over its place (off by ${await over()} px)`);
if (loads !== 1) fail(`coming back loaded the player again (${loads} loads)`);
if ((await yt())?.state !== 1) fail("coming back stopped the video");
if (await p.locator(".now-bar").count()) fail("the now-playing bar shows over its own video");
if (SHOTS) await p.screenshot({ path: join(SHOTS, "video-back.png") });

// paused, then leaving: nothing keeps going and nothing is left in the corner
await p.locator(".yt-play").click();
await p.waitForTimeout(400);
await p.locator(`a.icon[href$="/"]`).first().click();
await p.waitForSelector(".library");
await p.waitForTimeout(300);
if (await p.locator(".yt-host iframe").count()) fail("a paused video was kept playing after leaving the reader");
if (await p.locator(".now-bar").count()) fail("a now-playing bar for a paused video");

if (errors.length) fail(`page errors: ${errors.join(" | ").slice(0, 300)}`);
await b.close();
rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `video: ${failed} failure(s)` : "video: PASS");
process.exit(failed ? 1 : 0);
