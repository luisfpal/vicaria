// End to end: one sound gives way to another. Two articles read aloud, two episodes and two videos: each kind is started
// while another item plays, and while another one is paused. What was pressed is what sounds, alone, and the player
// names it; opening something else neither stops the sound nor starts another. The voice of an article paused before went on
// when Listen was pressed in the next one, and every test of one sound alone was green.
// Usage: node e2e/switch.e2e.mjs [baseUrl]   STEPS=200 walks at random instead, SEED=n repeats a walk
import { chromium } from "./engine.mjs";
import { build } from "rolldown";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const BASE = (process.argv[2] || "http://127.0.0.1:47812/vicaria/next").replace(/\/$/, ""), tmp = mkdtempSync(join(tmpdir(), "vic-switch-"));
let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
await build({ input: "src/core/article.ts", platform: "node", output: { file: join(tmp, "a.mjs"), format: "esm", codeSplitting: false }, logLevel: "silent" });
const A = await import(join(tmp, "a.mjs"));
const words = w => Array.from({ length: 12 }, (_, i) => `<p id="yt-${i * 20}">The ${w} stood in the harbour on day ${i + 1}. Nobody spoke of the ${w} that evening. In the morning the ${w} was gone again.</p>`).join("\n");
const ITEMS = [
  { word: "lantern", title: "Lantern Essay", kind: "article", url: "https://example.org/lantern" }, { word: "compass", title: "Compass Essay", kind: "article", url: "https://example.org/compass" },
  { word: "anchor", title: "Anchor Episode", kind: "podcast", url: "https://open.spotify.com/episode/anchor", audio: "https://cdn.example.test/anchor.mp3" }, { word: "rudder", title: "Rudder Episode", kind: "podcast", url: "https://open.spotify.com/episode/rudder", audio: "https://cdn.example.test/rudder.mp3" },
  { word: "beacon", title: "Beacon Video", kind: "video", url: "https://www.youtube.com/watch?v=beaconaaaaa" }, { word: "harpoon", title: "Harpoon Video", kind: "video", url: "https://www.youtube.com/watch?v=harpoonaaaa" },
];
for (const x of ITEMS) writeFileSync(join(tmp, `${x.word}.epub`), A.buildArticleEpub({ title: x.title, author: "Ana Ruiz", lang: "en", kind: x.kind, sourceUrl: x.url, ...(x.audio ? { audioUrl: x.audio, audioSec: 300 } : {}), bodyHtml: x.kind === "article" ? words(x.word).replace(/ id="[^"]*"/g, "") : words(x.word), wordCount: 300 }));
const wav = (() => { const n = 300 * 8000, b = Buffer.alloc(44 + n, 128); b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40); return b; })();
const EMBED = `<!doctype html><script>let state = -1, t = 0, timer; const send = info => parent.postMessage(JSON.stringify({ event: "infoDelivery", info }), "*");
addEventListener("message", e => { let d; try { d = JSON.parse(e.data); } catch { return; }
  if (d.event === "listening") { parent.postMessage(JSON.stringify({ event: "onReady" }), "*"); send({ duration: 300, currentTime: 0 }); }
  if (d.func === "playVideo" && state !== 1) setTimeout(() => { state = 1; send({ playerState: 1, currentTime: t }); clearInterval(timer); timer = setInterval(() => send({ currentTime: t += 0.25, playerState: 1 }), 250); }, 120);
  if (d.func === "pauseVideo" && state === 1) { state = 2; clearInterval(timer); send({ playerState: 2, currentTime: t }); }
  if (d.func === "seekTo") t = d.args[0]; });</script>`;
const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] }), ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
// the Studio voice would download for real and take over from the device's half way: this test listens to one voice
await ctx.route(u => !/^(127\.0\.0\.1|localhost)$/.test(u.hostname), r => r.abort());
await ctx.route("https://cdn.example.test/**", r => { const m = /bytes=(\d+)-(\d*)/.exec(r.request().headers().range || ""), a = m ? +m[1] : 0, z = m && m[2] ? +m[2] : wav.length - 1; return r.fulfill({ status: m ? 206 : 200, headers: { "content-type": "audio/wav", "accept-ranges": "bytes", "access-control-allow-origin": "*", ...(m ? { "content-range": `bytes ${a}-${z}/${wav.length}` } : {}) }, body: wav.subarray(a, z + 1) }); });
await ctx.route(/youtube(-nocookie)?\.com\/embed\//, r => r.fulfill({ status: 200, contentType: "text/html", body: EMBED })); await ctx.route(/i\.ytimg\.com/, r => r.fulfill({ status: 404, body: "" }));
await ctx.addInitScript(() => {
  if (top !== self) return;
  const Au = window.Audio, all = window.__audio = []; window.Audio = function (...x) { const a = new Au(...x); all.push(a); return a; }; window.Audio.prototype = Au.prototype;
  window.__gap = 1400; // the voice rests between sentences and paragraphs
  const voice = window.__voice = { text: "", at: 0, on: null };
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
  Object.defineProperty(window, "speechSynthesis", { value: {
    get speaking() { return !!voice.on; }, pending: false, paused: false, addEventListener() {}, removeEventListener() {}, pause() {}, resume() {},
    getVoices: () => [{ name: "Samantha", lang: "en-US", default: true, localService: true }],
    cancel() { const u = voice.on; voice.on = null; if (u) setTimeout(() => u.onerror?.({ error: "canceled" }), 0); },
    speak(u) { voice.on = u; if (u.text) voice.text = u.text; setTimeout(() => { if (voice.on !== u) return; u.onstart?.({}); setTimeout(() => { if (voice.on !== u) return; voice.on = null; voice.at = Date.now(); u.onend?.({}); }, u.text ? 700 : 0); }, 10); },
  } });
});
const p = await ctx.newPage(), errors = []; p.on("pageerror", e => errors.push(String(e)));
await p.goto(BASE + "/"); await p.locator('.lib-tools input[type="file"]').setInputFiles(ITEMS.map(x => join(tmp, `${x.word}.epub`)));
await p.waitForFunction(n => document.querySelectorAll(".book-card").length >= n, ITEMS.length, { timeout: 30000 });

// what really sounds: the voice, the audio elements and the embeds, never what the player says
async function sounding() {
  const out = await p.evaluate(() => { const v = window.__voice, says = v.on?.text || (Date.now() - v.at < window.__gap ? v.text : ""); return [...(says ? [says] : []), ...window.__audio.filter(a => !a.paused && !a.ended && a.volume > 0 && /cdn\.example/.test(a.src)).map(a => a.src)]; });
  for (const f of p.frames()) if (/\/embed\//.test(f.url()) && await f.evaluate(() => state === 1).catch(() => false)) out.push(f.url());
  return out.map(s => ITEMS.find(x => s.includes(x.word) || s.includes(x.title))?.title ?? s);
}
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
// within a few seconds, and still a moment later
async function sounds(want, when) {
  const until = Date.now() + 5000; let now;
  do { now = await sounding(); if (same(now, want)) { await p.waitForTimeout(350); now = await sounding(); if (same(now, want)) return true; } await p.waitForTimeout(80); } while (Date.now() < until);
  fail(`${when}: ${now.length ? now.join(" and ") : "nothing"} sounds, not ${want.length ? want.join() : "silence"}`); return false;
}
const library = async () => { if (!await p.locator(".library").count()) await p.locator('a.icon[href$="/"]').first().click(); await p.locator(".library").waitFor(); };
const open = async x => { await library(); await p.locator(".book-card", { hasText: x.title }).first().click(); await p.locator(".rtitle", { hasText: x.title }).waitFor({ state: "attached" }); await p.locator(x.kind === "article" ? ".rlisten" : ".player").first().waitFor({ state: "attached" }); await p.waitForTimeout(250); };
const start = async x => { const instead = p.locator(".pl-this"); if (x.kind === "article" && await p.locator(".rlisten").isVisible()) await p.locator(".rlisten").click(); else if (await instead.count()) await instead.click(); else await p.locator(".player .pl-play").first().click(); };
const pause = () => p.locator('.player .pl-play[aria-label="Pause"]').first().click();
const named = async (x, when) => { const t = (await p.locator(".player").textContent()) + (await p.evaluate(() => navigator.mediaSession?.metadata?.title ?? "")); if (ITEMS.some(y => y !== x && t.includes(y.title))) fail(`${when}: the player names another item: ${t.slice(0, 80)}`); };

let on = null, playing = false;
async function to(y, how) {
  const when = `${on ? `${on.title} ${playing ? "playing" : "paused"}, ` : ""}${y.title} started${how ? ` ${how}` : ""}`;
  // there is one YouTube player, and it shows the open video: the one before is closed, as in YouTube's own app
  await open(y); if (playing && on !== y && on.kind === "video" && y.kind === "video") playing = false;
  if (on !== y || !playing) await sounds(playing ? [on.title] : [], `${when.replace("started", "only opened")}`);
  if (on === y && playing) return;
  await start(y); await sounds([y.title], when); await named(y, when); on = y; playing = true;
}
const halt = async () => { await pause(); await sounds([], `${on.title} paused`); playing = false; };
if (process.env.STEPS) {
  let s = +(process.env.SEED || Date.now() % 1e6); console.log("seed", s); const rnd = n => (s = (s * 1103515245 + 12345) % 2147483648) % n, log = [];
  for (let i = 0; i < +process.env.STEPS && failed < 4; i++) {
    const before = failed, k = rnd(10);
    if (k < 5 || !on) { const y = ITEMS[rnd(6)]; log.push(`start ${y.title}`); await to(y); }
    else if (k < 7 && playing) { log.push("pause"); await halt(); }
    else if (k === 7) { log.push("library"); await library(); await sounds(playing ? [on.title] : [], "back in the library"); }
    else if (k === 8 && !playing) { log.push("stop"); await library(); const x = p.locator(".player .pl-x"); if (await x.count()) await x.click(); await sounds([], "stopped"); if (await p.locator(".player").count()) fail("stopped, the player stays"); on = null; }
    else if (k === 9 && !playing) { log.push("play again from the player"); await library(); await p.locator(".player .pl-play").first().click(); await sounds([on.title], `${on.title} played again from the library`); playing = true; }
    if (failed > before) console.log(`step ${i}: ${log.slice(-6).join(" > ")}`);
  }
} else for (const paused of [false, true]) for (const a of [0, 2, 4]) for (const c of [1, 3, 5]) {
  if (on !== ITEMS[a] || !playing) await to(ITEMS[a]);
  if (paused) await halt();
  await to(ITEMS[c]); await library(); await sounds([ITEMS[c].title], `${ITEMS[c].title}, back in the library`);
}
if (errors.length) fail(`page errors: ${errors.slice(0, 3).join(" | ")}`);
await b.close(); rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `switch: ${failed} failure(s)` : "switch: ok"); process.exit(failed ? 1 : 0);
