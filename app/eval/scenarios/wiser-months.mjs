// Wiser after two months of daily use: 60 saved thoughts (one a day), 20 lessons across topics, then the Today,
// Thoughts and Lessons views on a phone. Evidence: full-page screenshots, words and height per view.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const HERE = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(HERE, "../../src/wiser/bundled-en.ts"), "utf8");
const pool = [...src.matchAll(/by: "([^"]+)", work: "([^"]+)", text: "((?:[^"\\]|\\.)+)", act: "((?:[^"\\]|\\.)+)"/g)].map(m => ({ by: m[1], from: m[2], text: m[3], act: m[4] }));
const TOPICS = ["habits", "decisions", "attention", "money", "fear", "work", "friendship", "anger", "time", "learning"];
const DOMAINS = ["Wisdom", "Character", "Psychology", "Business", "Health"];
const rows = [];
export default async ({ page, base, shot, words, note }) => {
  await page.goto(base + "/"); await page.waitForTimeout(1500);
  const now = Date.now(), day = 86400e3, dayOf = ms => new Date(ms).toISOString().slice(0, 10);
  const ops = [];
  for (let d = 1; d <= 60; d++) {
    const p = pool[d % pool.length], t = now - d * day;
    ops.push({ id: `sim.w${d}`, dev: "sim", t, c: 0, k: "thought", v: { id: `th-sim${d}`, text: p.text, act: p.act, by: p.by, from: p.from, domain: DOMAINS[d % DOMAINS.length], src: "bundled", day: dayOf(t), made: t } });
  }
  for (let i = 0; i < 20; i++) {
    const t = now - (i * 3 + 1) * day, topic = TOPICS[i % TOPICS.length];
    ops.push({ id: `sim.l${i}`, dev: "sim", t, c: 0, k: "lesson", v: { id: `les-sim${i}`, title: `${topic[0].toUpperCase() + topic.slice(1)}: lesson ${i + 1} on one mental model`, body: `**The idea.** A short lesson about ${topic}.\n\n**First principles.** Why it works.\n\n**Try it.** One action today.`, people: ["Seneca", "Charlie Munger"], models: [topic], summary: `A lesson about ${topic}.`, topics: [topic], lang: "en", src: "ai", made: t } });
  }
  await page.evaluate(ops => new Promise((ok, bad) => { const r = indexedDB.open("vicaria"); r.onsuccess = () => { const tx = r.result.transaction("ops", "readwrite"), s = tx.objectStore("ops"); for (const o of ops) s.put(o); tx.oncomplete = ok; tx.onerror = () => bad(tx.error); }; }), ops);
  for (const [name, path] of [["library", "/"], ["today", "/wiser"], ["thoughts", "/wiser/thoughts"], ["lessons", "/wiser/lessons"]]) {
    await page.goto(base + path); await page.waitForTimeout(2000);
    await shot(name); await shot(name + "-full", true);
    rows.push({ name, words: await words(), height: await page.evaluate(() => document.documentElement.scrollHeight) });
  }
  // the review is recall: a cue first, the passage only when asked for, then a grade
  await page.goto(base + "/wiser"); await page.waitForTimeout(1500);
  const open = page.getByRole("button", { name: /^Review \d+ saved passages$/ });
  rev.offered = await open.count() > 0;
  if (rev.offered) {
    await open.click(); await page.waitForTimeout(400);
    rev.cue = await page.locator(".revcard.recall").innerText().catch(() => "");
    rev.hiddenFirst = (await page.locator(".revcard.recall").count()) === 1 && (await page.locator(".revcard:not(.recall) .wtext").count()) === 0;
    await shot("review-cue");
    await page.getByRole("button", { name: "Show the passage" }).click();
    rev.passage = await page.locator(".revcard .wtext").innerText().catch(() => "");
    rev.cueMatches = !!rev.passage && rev.cue.split("\n").some(l => l.endsWith("…") && rev.passage.startsWith(l.slice(0, -1)));
    await shot("review-shown");
    const before = rev.passage;
    await page.getByRole("button", { name: /^Remembered/ }).click(); await page.waitForTimeout(300);
    rev.advanced = (await page.locator(".revcard.recall").count()) === 1 || /caught up/.test(await page.locator(".revbox").innerText());
    rev.before = before.slice(0, 60);
  }
  note("wiser-months", { rows, rev });
  for (const r of rows) console.log(`${r.name.padEnd(10)} ${r.words} words, ${r.height} px`);
  console.log("review:", JSON.stringify(rev));
};
const rev = {};
export const checks = [
  ["a review is offered after two months", () => rev.offered || "no review link on Today"],
  ["the passage stays hidden until the reader tries to recall it", () => rev.hiddenFirst || "the passage shows at once"],
  ["the cue is the passage's first words", () => rev.cueMatches || `cue ${JSON.stringify(rev.cue)} vs ${JSON.stringify(rev.passage?.slice(0, 40))}`],
  ["grading moves to the next passage", () => rev.advanced || "still on the same card"],
];
