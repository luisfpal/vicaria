// End to end: the first press of Listen speaks on an iPhone. Safari starts a voice only inside the tap itself; a call
// that comes later, after code was fetched or a model was looked for, is dropped without an error, and the player spun
// at 0:00 for ever. Playwright's browsers do not hold to that rule, so this page is given a voice that does.
// Usage: node e2e/voice-tap.e2e.mjs [baseUrl]
import { chromium } from "./engine.mjs";

const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
const b = await chromium.launch();

const safari = ({ mute }) => {
  let tap = false, free = false; const said = window.__said = [];
  for (const k of ["click", "touchend"]) { addEventListener(k, () => { tap = true; }, true); addEventListener(k, () => { tap = false; }); }
  Object.defineProperty(navigator, "vendor", { get: () => "Apple Computer, Inc." });
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
  const now = { speaking: false };
  Object.defineProperty(window, "speechSynthesis", { value: {
    get speaking() { return now.speaking; }, pending: false, addEventListener() {}, removeEventListener() {},
    getVoices: () => [{ name: "Samantha", lang: "en-US", default: true, localService: true }],
    cancel() { now.speaking = false; },
    speak(u) {
      if (mute) return;
      if (tap) free = true; else if (!free) return; // dropped, and nothing says so
      now.speaking = true; said.push(u.text);
      setTimeout(() => { u.onstart?.({}); setTimeout(() => { now.speaking = false; u.onend?.({}); }, u.text ? 400 : 0); }, 10);
    },
  } });
};
async function open(o) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true }); await ctx.addInitScript(safari, o);
  const p = await ctx.newPage(); await p.goto(BASE + "/"); await p.getByRole("button", { name: /Meditations/ }).click();
  await p.locator(".prose p").first().waitFor({ timeout: 30000 }); await p.locator(".rlisten").click();
  return p;
}
{
  const p = await open({});
  await p.waitForFunction(() => window.__said.filter(Boolean).length > 1, null, { timeout: 8000 }).catch(() => fail("the first press of Listen says nothing"));
  if (await p.locator(".pl-play.busy").count()) fail("the player still waits while the voice speaks");
  // the page follows the voice, but never under a finger: the tap would land on another sentence
  const finger = (kind, n) => p.evaluate(([kind, n]) => document.querySelector(".prose p").dispatchEvent(Object.assign(new Event(kind, { bubbles: true }), { touches: Array(n).fill({}), changedTouches: [] })), [kind, n]);
  await finger("touchstart", 1); await p.evaluate(() => scrollTo({ top: 3000, behavior: "instant" }));
  const y = await p.evaluate(() => scrollY); await p.waitForTimeout(1500);
  if (y < 2000 || await p.evaluate(() => scrollY) !== y) fail("the page moved with the voice while a finger was on it");
  await finger("touchend", 0);
  await p.waitForFunction(() => scrollY < 2000, null, { timeout: 5000 }).catch(() => fail("the finger is gone and the page does not follow the voice"));
  // a swipe that leaves the app: its end is never told to the page
  await finger("touchstart", 1); await p.evaluate(() => { for (const v of ["hidden", "visible"]) { Object.defineProperty(document, "visibilityState", { get: () => v, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); } scrollTo({ top: 3000, behavior: "instant" }); });
  await p.waitForFunction(() => scrollY < 2000, null, { timeout: 8000 }).catch(() => fail("after a swipe out of the app the page no longer follows the voice"));
}
for (const paused of [true, false]) {
  // Listen reads the page it is pressed on. With another book's voice paused, or still reading, it went on with that one
  const p = await open({}), how = paused ? "paused" : "reading", last = () => p.evaluate(() => window.__said.filter(Boolean).at(-1));
  const from = async () => { const n = await p.evaluate(() => window.__said.length); await p.waitForFunction(n => window.__said.slice(n).filter(Boolean).length > 1, n, { timeout: 8000 }).catch(() => fail(`nothing is said (${how})`)); };
  // "By O. Henry." is said first
  const here = () => p.waitForFunction(() => { const t = (window.__said.filter(Boolean).at(-1) ?? "").replace(/\s+/g, " ").trim(); return !/^By /.test(t) && document.querySelector(".prose").textContent.replace(/\s+/g, " ").includes(t.slice(0, 40)); }, null, { timeout: 5000 }).then(() => true, () => false);
  await from(); if (paused) await p.locator(".pl-play").first().click(); const first = await last();
  await p.locator(`a.icon[href$="/"]`).first().click(); await p.locator('.lib-tools input[type="file"]').setInputFiles("dist/classics/gift-of-the-magi.epub"); await p.waitForURL(/\/book\//, { timeout: 30000 });
  await p.locator(".prose p").first().waitFor(); await p.locator(".rlisten").click(); await from();
  if (!await here()) fail(`with another book ${how}, Listen went on with that one: "${(await last()).slice(0, 60)}"`);
  if (!/Magi|magi/.test(await p.locator(".player").textContent()) && !await p.locator(".player.full").count()) fail(`the player names another book (${how})`);
  // back in the first one, it goes on about where it was, not at its beginning
  await p.locator(`a.icon[href$="/"]`).first().click(); await p.locator(".book-card", { hasText: "Meditations" }).first().click(); await p.locator(".prose p").first().waitFor(); await p.waitForTimeout(400); await p.locator(".rlisten").click(); await from();
  if (!await here()) fail(`back in the first book, Listen reads another: "${(await last()).slice(0, 60)}" (before: "${first.slice(0, 40)}")`);
}
{
  // a voice that never starts: the player stops waiting and shows play again, so a second press is possible
  const p = await open({ mute: true });
  await p.locator(".pl-play").waitFor(); await p.waitForTimeout(4000);
  if (await p.locator(".pl-play.busy").count()) fail("a voice that never starts leaves the player waiting for ever");
}
await b.close(); console.log(failed ? `voice-tap: ${failed} failure(s)` : "voice-tap: ok"); process.exit(failed ? 1 : 0);
