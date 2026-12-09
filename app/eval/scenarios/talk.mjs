// Talk to a book: spoken questions go into the fake microphone, one per turn; the app transcribes, asks the AI
// (live: needs VIC_AI_KEY_FILE) and speaks the reply. Evidence: talk-timeline.json, a timeline of every phase.
// Clips come from eval/ears/clips (made by eval/ears/make_clips.py); CLIPS picks them, in order.
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mouth, localModels, aiKey } from "../lib/senses.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const BOOK = process.env.BOOK || "79c573289a3c4ff4"; // Meditations in the seeded library
const CLIPS = (process.env.CLIPS || "q-en,q-en-pause,q-es,q-en-quiet").split(",").map(c => c + ".wav");
const EXPECT = { "q-en.wav": "what does marcus aurelius say about anger", "q-en-pause.wav": "why does he think we should not be afraid of death if it is just a change", "q-es.wav": "qué dice marco aurelio sobre la ira", "q-en-quiet.wav": "what does marcus aurelius say about anger" };
let turns = [];
export default async ({ page, ctx, base, note, shot }) => {
  if (!await aiKey(ctx)) throw new Error("set VIC_AI_KEY_FILE to a file holding an AI key (this scenario asks for real)");
  await localModels(ctx);
  await mouth(ctx, join(HERE, "../ears/clips"), CLIPS);
  if (process.env.DICTATION_DOWNLOAD !== "0") { // the browser path needs the dictation model, as a reader would download it
    await page.goto(`${base}/settings#models`); await page.waitForTimeout(1500);
    await page.locator("text=Dictation").locator("xpath=ancestor::*[.//button][1]").getByRole("button", { name: "Download" }).click().catch(() => {});
    for (let i = 0; i < 90; i++) { await page.waitForTimeout(1000); if (/Remove|Quitar/.test(await page.locator("main").innerText())) break; }
  }
  await page.goto(`${base}/book/${BOOK}`); await page.locator("[data-b]").first().waitFor();
  await page.locator("button.icon.ask").click(); await page.waitForTimeout(800);
  await page.getByRole("button", { name: "Talk" }).click();
  for (let i = 0; i < 600; i++) {
    await page.waitForTimeout(1000);
    const m = await page.evaluate(() => ({ left: window.__mic.queue.length, ph: window.__mic.ph, t: window.__mic.t }));
    const starts = m.t.filter(x => x[1] === "mic-start").length;
    if (m.left === 0 && starts > CLIPS.length && m.ph?.startsWith("Listen")) break;
  }
  await shot("talk-end");
  const t = await page.evaluate(() => window.__mic.t);
  note("talk-timeline", t);
  // one turn per clip: what it heard, how long from the end of speech to the first words of the reply
  let clip = null, endAt = 0;
  for (const [ms, k, v] of t) {
    if (k === "mic-start" && v !== "(silence)") clip = { clip: v, start: ms };
    if (k === "phase" && /Understanding/.test(v) && clip) clip.turnEnd = ms;
    if (k === "heard" && clip) clip.heard = v.replace(/[“”"]/g, "");
    if (k === "reply-start" && clip) { clip.firstWords = ms; turns.push(clip); clip = null; }
  }
  for (const c of turns) console.log(`${c.clip}: heard "${c.heard}", turn ended ${c.turnEnd - c.start} ms after the mic opened, first words ${c.firstWords - c.turnEnd} ms after that`);
};
// accent- and case-insensitive words: dictation accuracy (names, accents) is the word-error benchmark's job; here the
// question is whether the turn was heard whole, in the language it was spoken in
const words = s => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
function wer(ref, hyp) {
  const r = words(ref), h = words(hyp), d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)]);
  for (let j = 1; j <= h.length; j++) d[0][j] = j;
  for (let i = 1; i <= r.length; i++) for (let j = 1; j <= h.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
  return d[r.length][h.length] / Math.max(1, r.length);
}
const LANG = { "q-es.wav": /\b(que|sobre|dice)\b/, default: /\b(what|why|does)\b/ };
export const checks = [
  ["every question is heard whole (its last word), in its own language, with at most 35% word errors", () => {
    const bad = turns.filter(c => EXPECT[c.clip]).filter(c => {
      const exp = EXPECT[c.clip], last = words(exp).pop(), got = words(c.heard).join(" ");
      return !got.includes(last) || !(LANG[c.clip] ?? LANG.default).test(got) || wer(exp, c.heard) > 0.35;
    });
    return !bad.length || bad.map(c => `${c.clip}: "${c.heard}" (${Math.round(wer(EXPECT[c.clip], c.heard) * 100)}% word errors)`).join("; ");
  }],
  ["first words of the reply within 2.5 s of the end of the turn", () => {
    const slow = turns.filter(c => c.firstWords - c.turnEnd > 2500);
    return !slow.length || slow.map(c => `${c.clip}: ${c.firstWords - c.turnEnd} ms`).join("; ");
  }],
];
