// Rosa, day 0: she has not finished a book in years, installs Vicaria on her phone and wants something short read to
// her. Fresh profile, the essays reachable as in the installed apps (no browser CORS). Measures every tap and second
// from the first screen to the first sentence she hears, and what she has to read on the way. The target (Jobs): one
// screen, two taps, under ten seconds, no word she has to look up ("EPUB").
import { voiceTap, nativeNetwork } from "../lib/senses.mjs";

const r = { taps: [], words: [] };
export default async ({ page, ctx, base, shot, words }) => {
  await voiceTap(ctx);
  await nativeNetwork(ctx, ["waitbutwhy.com", "paulgraham.com", "www.orwellfoundation.com", "fs.blog", "nav.al", "kk.org"]);
  const t0 = Date.now();
  const tap = async (label, f) => { r.taps.push(label); await f(); };
  await page.goto(base + "/"); await page.waitForTimeout(1500);
  r.words.push(await words("main")); r.firstScreen = await page.locator("main").innerText(); await shot("first-screen");
  r.jargon = /\bEPUB\b|\bPDF\b/.test(r.firstScreen);
  // the shortest way to something read aloud: a book on the first screen (before Start here: Discover, then an essay)
  await tap("On the Shortness of Life", () => page.locator(".startcard", { hasText: "On the Shortness of Life" }).click());
  r.opened = await page.waitForURL(/\/book\//, { timeout: 30000 }).then(() => true, () => false);
  if (!r.opened) { await shot("not-opened"); return; }
  await page.locator("[data-b]").first().waitFor(); await shot("opened");
  await tap("Listen", () => page.getByRole("button", { name: "Listen", exact: true }).first().click());
  await page.waitForFunction(() => (window.__said || []).length > 0, null, { timeout: 30000 }).catch(() => {});
  r.ms = Date.now() - t0;
  r.firstHeard = await page.evaluate(() => (window.__said || [])[0] || "");
  await shot("listening");
  console.log(JSON.stringify({ ...r, firstScreen: r.firstScreen.slice(0, 200) }, null, 1));
};
export const checks = [
  ["she hears a first sentence", () => !!r.firstHeard || "nothing was read"],
  ["two taps from the first screen", () => r.taps.length <= 2 || `${r.taps.length} taps: ${r.taps.join(" > ")}`],
  ["under ten seconds", () => r.ms <= 10000 || `${(r.ms / 1000).toFixed(1)} s`],
  ["no file-format words on the first screen", () => !r.jargon || "the first screen says EPUB or PDF"],
];
