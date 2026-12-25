// A podcast episode as a reader lives with it: its own audio in the one player at the bottom, a paragraph's time
// seeking it, the paragraph being heard marked, any speed on the ruler (a finger, or minus and plus), the player going
// on over the library, a second episode opened while the first one plays, dictation making it wait, and an episode
// with no transcript saying that the apps write it on the device (the browser cannot). Every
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

await build({ input: "src/core/article.ts", platform: "node", output: { file: join(tmp, "article.mjs"), format: "esm", codeSplitting: false }, logLevel: "silent" });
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
  if (!opened || !(await p.locator(".rtitle", { hasText: title }).waitFor({ state: "attached", timeout: 5000 }).then(() => true, () => false))) {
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
  let audioAsked = 0, hostAnswers = null;
  await ctx.route("https://cdn.example.test/**", async route => {
    audioAsked++; await hostAnswers;
    const range = route.request().headers().range?.match(/bytes=(\d+)-(\d*)/);
    if (!range) return route.fulfill({ status: 200, body: wav, headers: { "content-type": "audio/wav", "accept-ranges": "bytes", "access-control-allow-origin": "*" } });
    const s = +range[1], e = Math.min(range[2] ? +range[2] : wav.length - 1, wav.length - 1);
    return route.fulfill({ status: 206, body: wav.subarray(s, e + 1), headers: { "content-type": "audio/wav", "accept-ranges": "bytes", "content-range": `bytes ${s}-${e}/${wav.length}`, "access-control-allow-origin": "*", "access-control-expose-headers": "content-range" } });
  });
  // as in life: Spotify lets no web page read it, and the page reader (web-fetch.ts) gives its small player page
  await ctx.route("https://open.spotify.com/**", r => r.abort());
  await ctx.route("https://r.jina.ai/**", r => {
    const id = r.request().url().split("https://open.spotify.com/embed/episode/")[1], title = { "0BGcaYvcDPkvBzFmkRI5uY": "Ships of Salt", "4FGbK3JPx54D3MuFGm2cmA": "Ships of Grain" }[id];
    return r.fulfill({ body: title ? `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity: { type: "episode", id, title, subtitle: "The Long Table", duration: 120000 } } } } } })}</script>` : "<title>Spotify – Web Player</title>" });
  });
  await ctx.route("https://itunes.apple.com/**", r => r.fulfill({ body: JSON.stringify({ results: [{ collectionName: "The Long Table", feedUrl: "https://feeds.example.test/table" }] }), headers: { "access-control-allow-origin": "*" } }));
  await ctx.route("https://feeds.example.test/**", r => r.fulfill({ body: FEED, headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "content-range" } }));

  await p.goto(BASE + "/");
  await openImported(p, "bread.epub", "Bread, Ports and Power");
  const bar = p.locator(".player.full"), at = () => p.locator(".pl-at").textContent(), audio = f => p.evaluate(f);
  await bar.waitFor({ timeout: 10000 });
  await p.locator(".prose p[data-yt-sec]").first().waitFor();
  if (await p.locator(".pod-status").count()) fail(`${w}px: an episode with a transcript offers to write one`);

  // opening an episode calls nobody: an imported file names its own audio address
  await p.waitForTimeout(800);
  if (audioAsked) fail(`${w}px: opening the episode fetched its audio ${audioAsked} time(s) before play`);
  // the feed said how long it is, so the length shows before the file is asked for
  if ((await p.locator(".pl-left").textContent()) !== "-2:00") fail(`${w}px: the length is not shown before play (${await p.locator(".pl-left").textContent()})`);
  // play: the time moves
  // while the host has sent nothing the button says so, whatever the browser claims
  let answer; hostAnswers = new Promise(r => { answer = r; });
  await p.locator(".pl-play").click(); await p.waitForTimeout(500);
  await audio(() => window.__vicAudio.dispatchEvent(new Event("playing"))); await p.waitForTimeout(200);
  if (!await p.locator(".pl-play.busy").count()) fail(`${w}px: nothing sounds yet and the player does not say it is waiting`);
  answer();
  await p.waitForFunction(() => /^0:0[1-9]/.test(document.querySelector(".pl-at")?.textContent || ""), null, { timeout: 8000 }).catch(() => fail(`${w}px: playing did not move the time`));
  if (await p.locator(".pl-play.busy").count()) fail(`${w}px: it sounds and the player still says it is waiting`);
  if (!/Pause/.test(await p.locator(".pl-play").getAttribute("aria-label"))) fail(`${w}px: the play button does not turn into pause`);

  // a paragraph's time seeks the audio and marks the paragraph being heard
  const target = p.locator('.prose p[data-yt-sec="60"]');
  await target.evaluate(e => e.scrollIntoView({ block: "center" })); // never under the player, whatever the font
  const box = await target.boundingBox();
  await p.mouse.click(box.x + 12, box.y + 8);
  await p.waitForFunction(() => /^1:0\d/.test(document.querySelector(".pl-at")?.textContent || ""), null, { timeout: 6000 }).catch(async () => fail(`${w}px: the paragraph's time did not seek (time ${await at()})`));
  await p.waitForFunction(() => document.querySelector('.prose p[data-yt-sec="60"]')?.classList.contains("said"), null, { timeout: 4000 }).catch(() => fail(`${w}px: the paragraph being heard is not marked`));
  if (SHOTS) await p.screenshot({ path: join(SHOTS, `podcast-${w}-playing.png`) });

  // the player stands clear of the bottom edge and never makes the page scroll sideways
  await p.evaluate(() => scrollTo(0, document.body.scrollHeight)); await p.waitForTimeout(400);
  const pb = await bar.boundingBox();
  if (pb.x < 0 || pb.x + pb.width > w || pb.y + pb.height > h || pb.height > 170) fail(`${w}px: the player does not stand whole at the bottom (${JSON.stringify(pb)})`);
  const over = await p.evaluate(() => document.scrollingElement.scrollWidth - innerWidth);
  if (over > 0) fail(`${w}px: the page scrolls sideways by ${over}px`);
  // the end of the text can be read above it
  const lastLine = await p.evaluate(() => [...document.querySelectorAll(".prose p")].at(-1).getBoundingClientRect().bottom);
  if (lastLine > pb.y) fail(`${w}px: the player covers the last line of the transcript (${Math.round(lastLine)} > ${Math.round(pb.y)})`);

  // the speed, in place: seven steps of plus, then a finger along the ruler, and Escape gives the line back
  const rate = () => audio(() => window.__vicAudio?.playbackRate), size0 = (await bar.boundingBox()).height;
  await p.locator(".pl-rate").click();
  for (let k = 0; k < 7; k++) await p.getByRole("button", { name: "Faster", exact: true }).click();
  if (Math.abs(await rate() - 1.35) > 0.001) fail(`${w}px: the chosen speed is not the audio's (${await rate()})`);
  if ((await p.locator(".pl-rate").textContent()) !== "1.35×") fail(`${w}px: the player does not say 1.35×`);
  if (Math.abs((await bar.boundingBox()).height - size0) > 1) fail(`${w}px: choosing a speed changes the player's size`);
  const line = await p.locator(".pl-line").boundingBox(), y = line.y + line.height / 2;
  await p.mouse.move(line.x + line.width * 0.3, y); await p.mouse.down(); await p.mouse.move(line.x + line.width * 0.6, y, { steps: 6 }); await p.mouse.up();
  const want = 0.5 + 0.6 * (await audio(() => +document.querySelector(".pl-seek").max) - 0.5);
  if (Math.abs(await rate() - want) > 0.06) fail(`${w}px: a finger on the ruler did not set the speed (${await rate()}, wanted about ${want.toFixed(2)})`);
  await p.keyboard.press("Escape");
  if (await p.locator(".pl-full.tuning").count()) fail(`${w}px: Escape did not put the ruler away`);
  if ((await p.locator(".pl-seek").getAttribute("aria-label")) !== "Position") fail(`${w}px: the line is not the position again`);
  // the line seeks: a finger lifted at a quarter of it is a quarter into the episode
  await p.waitForTimeout(200); const pos = await p.locator(".pl-line").boundingBox(), y2 = pos.y + pos.height / 2;
  await p.mouse.move(pos.x + pos.width * 0.5, y2); await p.mouse.down(); await p.mouse.move(pos.x + pos.width * 0.25, y2, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(300);
  const quarter = await audio(() => window.__vicAudio.currentTime); if (Math.abs(quarter - 30) > 4) fail(`${w}px: a finger on the line did not seek (at ${quarter})`);
  // back and forward, 15 seconds each
  await p.getByRole("button", { name: "Forward 15 seconds" }).click(); await p.waitForTimeout(200);
  if (Math.abs(await audio(() => window.__vicAudio.currentTime) - quarter - 15) > 3) fail(`${w}px: forward is not 15 seconds`);

  // leaving the episode keeps it playing, as a podcast app does; the slim player pauses it and brings the reader back
  const bookUrl = p.url();
  await p.evaluate(() => { const a = window.__vicAudio, at = a.currentTime; return new Promise(r => { const k = setInterval(() => { if (a.currentTime > at + 2) { clearInterval(k); r(); } }, 100); setTimeout(r, 8000); }); }); // WebKit is silent for a moment after the jump above
  await p.locator(`.rbar a.icon`).first().click();
  await p.waitForURL(u => !/\/book\//.test(String(u)), { timeout: 5000 }).catch(() => fail(`${w}px: back did not leave the episode`));
  const t0 = await audio(() => window.__vicAudio.currentTime);
  await p.waitForTimeout(2500);
  const [t1, paused] = await audio(() => [window.__vicAudio.currentTime, window.__vicAudio.paused]);
  if (paused || t1 - t0 < 1.5) fail(`${w}px: the episode stopped when the reader left it (paused ${paused}, ${t0} -> ${t1})`);
  const slim = p.locator(".player.mini");
  await slim.waitFor({ timeout: 3000 }).catch(() => fail(`${w}px: no player outside the episode`));
  if (!/Bread, Ports and Power/.test(await slim.locator(".pl-title").textContent())) fail(`${w}px: the player does not name the episode`);
  if (SHOTS) await p.screenshot({ path: join(SHOTS, `podcast-${w}-away.png`) });
  await slim.getByRole("button", { name: "Pause" }).click();
  if (!(await audio(() => window.__vicAudio.paused))) fail(`${w}px: the slim player's pause did not pause`);
  await slim.getByRole("button", { name: "Play" }).click(); await p.waitForTimeout(300);
  if (await audio(() => window.__vicAudio.paused)) fail(`${w}px: the slim player's play did not play`);

  // another episode, opened while this one plays: nothing stops and nothing starts by itself; its Listen button plays
  // it, and only then does the first one give way
  await openImported(p, "salt.epub", "Salt and Empire"); await p.waitForTimeout(600);
  if (await audio(() => window.__vicAudio.paused)) fail(`${w}px: opening another episode stopped the one that plays`);
  if (!/Bread, Ports and Power/.test(await p.locator(".player.mini .pl-title").textContent().catch(() => ""))) fail(`${w}px: over another episode the player does not name what sounds`);
  await p.getByRole("button", { name: "Listen", exact: true }).first().click();
  await p.waitForFunction(() => /b\.mp3/.test(window.__vicAudio.src) && !window.__vicAudio.paused, null, { timeout: 6000 }).catch(() => fail(`${w}px: Listen did not play the open episode`));
  await p.locator(".player.full").waitFor({ timeout: 3000 }).catch(() => fail(`${w}px: the open episode's player is not whole once it plays`));
  await p.locator(".pl-play").click();

  // back at the first one: it goes on ten seconds before the place where it stopped, and the page shows it whole
  const was = await audio(() => Object.entries(localStorage).filter(([k]) => /^vic:yt:pos:pod:/.test(k)).map(([, v]) => JSON.parse(v).sec).sort((a, b) => b - a)[0]);
  await p.goto(bookUrl); await p.locator(".player.full").waitFor();
  await p.locator(".pl-play").click(); await p.waitForFunction(() => window.__vicAudio && !window.__vicAudio.paused && window.__vicAudio.currentTime > 1, null, { timeout: 6000 }).catch(() => fail(`${w}px: the first episode did not play again`));
  const now = await audio(() => window.__vicAudio.currentTime);
  if (!(was > 12) || Math.abs(now - (was - 10)) > 3) fail(`${w}px: it did not go on ten seconds before its place (${was} -> ${now})`);

  // Ask, in the header, opens beside the episode, which keeps playing in its slim shape on a phone
  await p.locator(".rbar .icon.ask").click();
  await p.locator(".panel").first().waitFor({ timeout: 5000 }).catch(() => fail(`${w}px: Ask did not open`));
  if (await audio(() => window.__vicAudio.paused)) fail(`${w}px: opening Ask stopped the episode`);
  if (w < 720) await p.locator(".player.mini").waitFor({ timeout: 3000 }).catch(() => fail(`${w}px: the whole player lies over Ask`));

  // an episode with no transcript, in the browser: the apps write it on the device; the line says so, with no button
  await p.goto(BASE + "/"); await p.locator(".book-card", { hasText: "Salt and Empire" }).first().click(); await p.waitForURL(/\/book\/[0-9a-f]{16}/);
  await p.locator(".pod-status").waitFor({ timeout: 8000 }).catch(() => fail(`${w}px: no line about the missing transcript`));
  if (!/app writes this episode/.test(await p.locator(".pod-status").textContent())) fail(`${w}px: the line does not say where the transcript is written`);
  if (await p.locator(".pod-status button").count()) fail(`${w}px: the browser offers a button that cannot write the transcript`);
  if (SHOTS) await p.screenshot({ path: join(SHOTS, `podcast-${w}-web.png`) });
  if (await p.locator('.prose h2[data-yt-sec="45"]').count() !== 1) fail(`${w}px: the chapters from the notes are not seekable`);
  // an Apple Podcasts link is saved here, with no paired device: the directory and the feed answer a web page
  await ctx.unroute("https://itunes.apple.com/**");
  await ctx.route("https://itunes.apple.com/**", r => r.fulfill({ headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ results: [
    { kind: "podcast", collectionName: "Night Trains", feedUrl: "https://feeds.example.test/night" },
    { wrapperType: "podcastEpisode", kind: "podcast-episode", trackId: 1000700000077, trackName: "The Sleeper to Lisbon", collectionName: "Night Trains", episodeUrl: "https://cdn.example.test/n.mp3", trackTimeMillis: 120000, description: "Beds on rails.", releaseDate: "2026-12-01T00:00:00Z" }] }) }));
  await p.goto(BASE + "/discover");
  await p.locator(".artcard input[inputmode=url]").fill("https://podcasts.apple.com/us/podcast/night-trains/id1500000055?i=1000700000077"); await p.keyboard.press("Enter");
  await p.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 10000 }).catch(() => fail(`${w}px: an Apple Podcasts link was not saved in the browser`));
  await p.locator(".player.full").waitFor({ timeout: 5000 }).catch(() => fail(`${w}px: the saved episode offers no player`));
  // so is a Spotify link: from the feed, and from Apple's directory when a browser may not read the feed
  for (const [id, title, file] of [["0BGcaYvcDPkvBzFmkRI5uY", "Ships of Salt", "feed.mp3"], ["4FGbK3JPx54D3MuFGm2cmA", "Ships of Grain", "directory.mp3"]]) {
    await ctx.unroute("https://itunes.apple.com/**"); await ctx.unroute("https://feeds.example.test/**");
    await ctx.route("https://feeds.example.test/**", r => file !== "feed.mp3" ? r.abort() : r.fulfill({ body: FEED.replace("</channel>", `<item><title>${title}</title><enclosure url="https://cdn.example.test/feed.mp3" type="audio/mpeg"/><itunes:duration>120</itunes:duration></item></channel>`) }));
    await ctx.route("https://itunes.apple.com/**", r => r.fulfill({ body: JSON.stringify({ results: /podcastEpisode/.test(r.request().url())
      ? [{ wrapperType: "podcastEpisode", trackId: 5, trackName: title, collectionName: "The Long Table", episodeUrl: "https://cdn.example.test/directory.mp3", trackTimeMillis: 120000 }]
      : [{ kind: "podcast", collectionName: "The Long Table", feedUrl: "https://feeds.example.test/table" }] }) }));
    await p.goto(BASE + "/discover");
    await p.locator(".artcard input[inputmode=url]").fill(`https://open.spotify.com/episode/${id}?si=x`); await p.keyboard.press("Enter");
    if (!await p.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 10000 }).then(() => true, () => false)) { fail(`${w}px: a Spotify link was not saved in the browser (${file})`); continue; }
    await p.locator(".player.full .pl-play").click({ timeout: 5000 }).catch(() => fail(`${w}px: the episode saved from Spotify offers no player (${file})`));
    await p.waitForFunction(f => window.__vicAudio && !window.__vicAudio.paused && window.__vicAudio.src.endsWith(f), file, { timeout: 8000 }).catch(() => fail(`${w}px: the episode saved from Spotify does not play (${file})`));
  }
  // opened while another episode sounds: one tap changes over to it
  await p.goto(BASE + "/"); await p.locator(".book-card", { hasText: "Bread, Ports" }).first().click(); await p.locator(".pl-play").click();
  await p.waitForFunction(() => window.__vicAudio && !window.__vicAudio.paused, null, { timeout: 8000 }).catch(() => fail(`${w}px: the first episode did not play`));
  await p.locator(`a.icon[href$="/"]`).first().click(); await p.locator(".book-card", { hasText: "Sleeper" }).first().click();
  await p.getByRole("button", { name: "Play this instead" }).click({ timeout: 5000 }).catch(() => fail(`${w}px: with another sound on, the open episode cannot be played`));
  if (SHOTS) await p.screenshot({ path: join(SHOTS, `podcast-${w}-instead.png`) });
  await p.locator(".player.full .pl-play[aria-label=Pause]").waitFor({ timeout: 5000 }).catch(() => fail(`${w}px: it did not change over`));
  if (!/n\.mp3/.test(await audio(() => window.__vicAudio.src))) fail(`${w}px: the wrong episode sounds`);
  if (errors.length) fail(`${w}px: page errors: ${errors.join(" | ").slice(0, 300)}`);
  await ctx.close();
}
await b.close();
rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `podcast: ${failed} failure(s)` : "podcast: PASS");
process.exit(failed ? 1 : 0);
