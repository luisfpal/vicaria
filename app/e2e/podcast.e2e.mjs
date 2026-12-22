// A podcast episode as a reader lives with it: saved from a Spotify link, its own audio played in the reader under the
// header, a paragraph's time seeking the audio, the paragraph being heard marked, Listen in the header playing the
// episode, and an episode with no transcript saying that the apps write it on the device (the browser cannot). Every
// network answer is mocked: the Spotify page, Apple's directory, the feed and the audio (with byte ranges, as podcast
// hosts serve it).
import { chromium } from "./engine.mjs";
import { build } from "rolldown";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = (process.argv[2] || "http://127.0.0.1:47812/vicaria/next").replace(/\/$/, "");
const SHOTS = process.argv[3] || ""; // a folder to keep a picture of each screen in
const tmp = mkdtempSync(join(tmpdir(), "vic-pod-"));
let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };

await build({ input: "src/core/article.ts", platform: "node", output: { file: join(tmp, "article.mjs"), format: "esm" }, logLevel: "silent" });
const A = await import(join(tmp, "article.mjs"));

// two minutes of quiet tone as WAV: what the "MP3" links answer with
const SECS = 120, RATE = 8000;
const wav = (() => {
  const n = SECS * RATE, buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVEfmt ", 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(RATE, 24); buf.writeUInt32LE(RATE * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(800 * Math.sin(2 * Math.PI * 220 * i / RATE)), 44 + i * 2);
  return buf;
})();

const TALK = [
  [0, "Ana", "Welcome to The Long Table. Today we talk about how cities feed themselves, and why bread was once a matter of state."],
  [30, "Bo", "Rome imported grain from Egypt on a schedule that the whole city depended on, and a late fleet meant riots."],
  [60, "Ana", "So the port was the real seat of power. Whoever ran the docks ran the city, whatever the senate said."],
  [90, "Bo", "Exactly, and the same pattern returns in every century: control the food and you control the crowd."],
];
const transcribed = A.buildArticleEpub({
  title: "Bread, Ports and Power", author: "The Long Table", lang: "en", kind: "podcast", platform: "Spotify",
  sourceUrl: "https://open.spotify.com/episode/podA", audioUrl: "https://cdn.example.test/a.mp3", audioSec: 120,
  bodyHtml: `<p>A historian on how cities feed themselves.</p>\n` + TALK.map(([s, w, x]) => `<p id="yt-${s}"><b>${w}:</b> ${x}</p>`).join("\n"),
  wordCount: 90,
});
writeFileSync(join(tmp, "bread.epub"), transcribed);
const bare = A.buildArticleEpub({
  title: "Salt and Empire", author: "The Long Table", lang: "en", kind: "podcast", platform: "Spotify",
  sourceUrl: "https://open.spotify.com/episode/podB", audioUrl: "https://cdn.example.test/b.mp3",
  bodyHtml: `<p>Why salt built roads.</p>\n<h2 id="yt-0">Introduction</h2>\n<h2 id="yt-45">The salt roads</h2>`, wordCount: 8,
});
writeFileSync(join(tmp, "salt.epub"), bare);

const FEED = `<rss><channel><title>The Long Table</title>
<item><title>Salt and Empire</title><enclosure url="https://cdn.example.test/b.mp3" type="audio/mpeg"/><itunes:duration>2:00</itunes:duration>
<description>Why salt built roads.&lt;br&gt;(0:00) Introduction&lt;br&gt;(0:45) The salt roads</description></item></channel></rss>`;

// one file added opens it; the library is the way back to it otherwise
async function openImported(p, f, title) {
  await p.locator('.lib-tools input[type="file"]').setInputFiles([join(tmp, f)]);
  const opened = await p.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 15000 }).then(() => true, () => false);
  if (!opened || !(await p.locator(".rtitle", { hasText: title }).count())) {
    await p.goto(BASE + "/");
    await p.locator(".book-card", { hasText: title }).first().click();
    await p.waitForURL(/\/book\/[0-9a-f]{16}/);
  }
}

const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
for (const [w, h] of [[390, 844], [1280, 860]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  // the episode's audio element lives outside the page's tree: keep a handle on it to check what it really does
  await ctx.addInitScript(() => { const A = window.Audio; window.Audio = function (...x) { const a = new A(...x); window.__vicAudio = a; return a; }; window.Audio.prototype = A.prototype; });
  const p = await ctx.newPage();
  const errors = []; p.on("pageerror", e => errors.push(String(e)));
  let audioAsked = 0;
  await ctx.route("https://cdn.example.test/**", async route => {
    audioAsked++;
    const range = route.request().headers().range?.match(/bytes=(\d+)-(\d*)/);
    if (!range) return route.fulfill({ status: 200, body: wav, headers: { "content-type": "audio/wav", "accept-ranges": "bytes", "access-control-allow-origin": "*" } });
    const s = +range[1], e = Math.min(range[2] ? +range[2] : wav.length - 1, wav.length - 1);
    return route.fulfill({ status: 206, body: wav.subarray(s, e + 1), headers: { "content-type": "audio/wav", "accept-ranges": "bytes", "content-range": `bytes ${s}-${e}/${wav.length}`, "access-control-allow-origin": "*", "access-control-expose-headers": "content-range" } });
  });
  await ctx.route("https://open.spotify.com/**", r => r.fulfill({ body: `<meta property="og:title" content="Salt and Empire"/><meta property="og:description" content="The Long Table · Episode"/><meta name="music:duration" content="120"/>`, headers: { "access-control-allow-origin": "*" } }));
  await ctx.route("https://itunes.apple.com/**", r => r.fulfill({ body: JSON.stringify({ results: [{ collectionName: "The Long Table", feedUrl: "https://feeds.example.test/table" }] }), headers: { "access-control-allow-origin": "*" } }));
  await ctx.route("https://feeds.example.test/**", r => r.fulfill({ body: FEED, headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "content-range" } }));

  await p.goto(BASE + "/");
  await openImported(p, "bread.epub", "Bread, Ports and Power");
  const bar = p.locator(".pod-bar");
  await bar.waitFor({ timeout: 10000 });
  await p.locator(".prose p[data-yt-sec]").first().waitFor();
  if (await p.locator(".pod-status").count()) fail(`${w}px: an episode with a transcript offers to write one`);

  // opening an episode calls nobody: an imported file names its own audio address
  await p.waitForTimeout(800);
  if (audioAsked) fail(`${w}px: opening the episode fetched its audio ${audioAsked} time(s) before play`);
  // the feed said how long it is, so the length shows before the file is asked for
  if (!/\/ 2:00/.test(await p.locator(".pod-time").textContent())) fail(`${w}px: the length is not shown before play (${await p.locator(".pod-time").textContent()})`);
  // play: the time moves
  await p.locator(".pod-play").click();
  await p.waitForFunction(() => /^0:0[1-9]/.test(document.querySelector(".pod-time")?.textContent || ""), null, { timeout: 8000 }).catch(() => fail(`${w}px: playing did not move the time`));
  if (!/Pause/.test(await p.locator(".pod-play").getAttribute("aria-label"))) fail(`${w}px: the play button does not turn into pause`);

  // a paragraph's time seeks the audio and marks the paragraph being heard
  const target = p.locator('.prose p[data-yt-sec="60"]');
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  await p.mouse.click(box.x + 12, box.y + 8);
  await p.waitForFunction(() => /^1:0\d/.test(document.querySelector(".pod-time")?.textContent || ""), null, { timeout: 6000 }).catch(async () => fail(`${w}px: the paragraph's time did not seek (time ${await p.locator(".pod-time").textContent()})`));
  await p.waitForFunction(() => document.querySelector('.prose p[data-yt-sec="60"]')?.classList.contains("pod-now"), null, { timeout: 4000 }).catch(() => fail(`${w}px: the paragraph being heard is not marked`));
  if (SHOTS) await p.screenshot({ path: join(SHOTS, `podcast-${w}-playing.png`) });

  // the bar stays under the header while the transcript scrolls
  await p.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await p.waitForTimeout(250);
  const [rb, pb] = await Promise.all([p.locator(".rbar").boundingBox(), bar.boundingBox()]);
  if (Math.abs(pb.y - (rb.y + rb.height)) > 2) fail(`${w}px: the bar is not held under the header (bar at ${pb.y}, header ends at ${rb.y + rb.height})`);
  const over = await p.evaluate(() => document.scrollingElement.scrollWidth - innerWidth);
  if (over > 0) fail(`${w}px: the page scrolls sideways by ${over}px`);
  if (w < 560) {
    const [play, seek] = await Promise.all([p.locator(".pod-play").boundingBox(), p.locator(".pod-seek").boundingBox()]);
    if (seek.y < play.y + play.height - 4) fail(`${w}px: on a phone the position bar should have its own row`);
  }

  // any speed, not a fixed cycle: 1.35x from the picker, applied to the audio itself
  await p.locator(".pod-rate").click();
  await p.locator(".speed-pop").waitFor({ timeout: 3000 }).catch(() => fail(`${w}px: the speed picker did not open`));
  for (let k = 0; k < 7; k++) await p.locator(".speed-pop").getByRole("button", { name: "+0.05" }).click();
  const rateNow = await p.evaluate(() => window.__vicAudio?.playbackRate);
  if (Math.abs(rateNow - 1.35) > 0.001) fail(`${w}px: the picked speed is not the audio's (${rateNow})`);
  if (!/1\.35×/.test(await p.locator(".pod-rate").textContent())) fail(`${w}px: the chip does not show 1.35×`);
  await p.keyboard.press("Escape");
  if (await p.locator(".speed-pop").count()) fail(`${w}px: Escape did not close the speed picker`);

  // leaving the episode keeps it playing, as a podcast app does; the bar pauses it and brings the reader back
  const bookUrl = p.url();
  await p.locator(`a.icon[href$="/"]`).first().click();
  await p.waitForURL(u => !/\/book\//.test(String(u)), { timeout: 5000 }).catch(() => fail(`${w}px: back did not leave the episode`));
  const t0 = await p.evaluate(() => window.__vicAudio.currentTime);
  await p.waitForTimeout(2500);
  const [t1, paused] = await p.evaluate(() => [window.__vicAudio.currentTime, window.__vicAudio.paused]);
  if (paused || t1 - t0 < 1.5) fail(`${w}px: the episode stopped when the reader left it (paused ${paused}, ${t0} -> ${t1})`);
  const nb = p.locator(".now-bar");
  await nb.waitFor({ timeout: 3000 }).catch(() => fail(`${w}px: no now-playing bar outside the episode`));
  if (!/Bread, Ports and Power/.test(await nb.locator(".now-title").textContent())) fail(`${w}px: the bar does not name the episode`);
  if (SHOTS) await p.screenshot({ path: join(SHOTS, `podcast-${w}-away.png`) });
  await nb.getByRole("button", { name: "Pause" }).click();
  if (!(await p.evaluate(() => window.__vicAudio.paused))) fail(`${w}px: the bar's pause did not pause`);
  await nb.getByRole("button", { name: "Play" }).click();
  await p.waitForTimeout(300);
  if (await p.evaluate(() => window.__vicAudio.paused)) fail(`${w}px: the bar's play did not play`);
  await nb.locator(".now-title").click();
  await p.waitForURL(bookUrl, { timeout: 5000 }).catch(() => fail(`${w}px: the bar did not bring the reader back to the episode (${bookUrl} vs ${p.url()})`));
  await p.waitForFunction(() => /Pause/.test(document.querySelector(".pod-play")?.getAttribute("aria-label") || ""), null, { timeout: 4000 }).catch(() => fail(`${w}px: back on the episode, its bar does not show it playing`));
  if (await p.locator(".now-bar").count()) fail(`${w}px: the now-playing bar shows over its own episode`);

  // Listen in the header plays and pauses the episode itself
  await p.getByRole("button", { name: "Listen", exact: true }).first().click();
  await p.waitForFunction(() => /Play/.test(document.querySelector(".pod-play")?.getAttribute("aria-label") || ""), null, { timeout: 3000 }).catch(() => fail(`${w}px: Listen did not pause the episode`));

  // Ask, in the header, opens beside the episode
  await p.locator(".rbar .icon.ask").click();
  await p.locator(".panel").first().waitFor({ timeout: 5000 }).catch(() => fail(`${w}px: Ask did not open`));

  // an episode with no transcript, in the browser: the apps write it on the device; the line says so, with no button
  await p.goto(BASE + "/");
  await openImported(p, "salt.epub", "Salt and Empire");
  await p.locator(".pod-status").waitFor({ timeout: 8000 }).catch(() => fail(`${w}px: no line about the missing transcript`));
  if (!/app writes this episode/.test(await p.locator(".pod-status").textContent())) fail(`${w}px: the line does not say where the transcript is written`);
  if (await p.locator(".pod-status button").count()) fail(`${w}px: the browser offers a button that cannot write the transcript`);
  if (SHOTS) await p.screenshot({ path: join(SHOTS, `podcast-${w}-web.png`) });
  if (await p.locator('.prose h2[data-yt-sec="45"]').count() !== 1) fail(`${w}px: the chapters from the notes are not seekable`);
  if (errors.length) fail(`${w}px: page errors: ${errors.join(" | ").slice(0, 300)}`);
  await ctx.close();
}
await b.close();
rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `podcast: ${failed} failure(s)` : "podcast: PASS");
process.exit(failed ? 1 : 0);
