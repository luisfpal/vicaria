// While a book is read aloud the page goes along: the sentence being said is never under the player, also on a phone with
// its own three buttons, where the player floats above them (48 px on a Galaxy; 150 here, so that a few sentences show it).
import { chromium } from "playwright";
const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
const b = await chromium.launch(); let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
const ctx = await b.newContext({ viewport: { width: 411, height: 860 }, hasTouch: true, serviceWorkers: "block" }), p = await ctx.newPage(), errors = []; p.on("pageerror", e => errors.push(String(e)));
await ctx.route(/huggingface\.co/, r => r.abort());
await ctx.addInitScript(() => {
  let end = 0; const voices = [{ name: "Samantha", lang: "en-US", localService: true, default: true }];
  const s = { getVoices: () => voices, speaking: false, pending: false, paused: false, pause() {}, resume() {}, addEventListener() {}, removeEventListener() {}, cancel() { clearTimeout(end); },
    speak(u) { if (!u.text) return; setTimeout(() => u.onstart?.({}), 10); end = setTimeout(() => u.onend?.({}), 1100); } };
  Object.defineProperty(window, "speechSynthesis", { value: s, configurable: true }); window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; this.rate = 1; } };
  document.addEventListener("DOMContentLoaded", () => document.documentElement.style.setProperty("--vic-sab", "150px"));
});
await p.goto(BASE + "/"); await p.locator('.lib-tools input[type="file"]').setInputFiles("public/classics/meditations.epub"); await p.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 30000 });
await p.goto(`${p.url().split("?")[0]}?s=5&b=3`); await p.locator(".prose [data-b]").first().waitFor(); await p.waitForTimeout(500);
await p.getByRole("button", { name: "Listen", exact: true }).click(); await p.locator(".player.full").waitFor({ timeout: 5000 });
const where = () => p.evaluate(() => { const r = [...(CSS.highlights.get("vic-speaking") ?? [])][0], b = r?.getBoundingClientRect(), bar = document.querySelector(".player").getBoundingClientRect(); return r && { text: r.toString().slice(0, 40), top: b.top, bottom: b.bottom, floor: bar.top, under: innerHeight - bar.bottom }; });
let last = "", seen = 0, hidden = [];
for (const t0 = Date.now(); seen < 16 && Date.now() - t0 < 60000;) {
  const now = await where(); if (!now || now.text === last) { await p.waitForTimeout(40); continue; }
  last = now.text; await p.waitForTimeout(750); const w = await where(); if (!w || w.text !== last) continue; seen++;
  if (w.under < 150) fail(`the player stands ${w.under} px over the edge, under the phone's buttons`);
  if (w.bottom - w.top < w.floor - 90 && (w.bottom > w.floor + 1 || w.top < 60)) hidden.push(`"${w.text}" from ${w.top | 0} to ${w.bottom | 0}, the player begins at ${w.floor | 0}`);
}
if (seen < 12) fail(`only ${seen} sentences were followed`);
if (hidden.length) fail(`${hidden.length} of ${seen} sentences were hidden while they were said: ${hidden.slice(0, 3).join("; ")}`);
if (errors.length) fail(`page errors: ${errors.join(" | ")}`);
await b.close(); console.log(failed ? "follow e2e FAILED" : `follow e2e passed: ${seen} sentences`); process.exit(failed ? 1 : 0);
