// Listen to every saved essay from its first line, at full speed, and keep the exact text the voice is handed.
// Reports, per essay: spoken site furniture, sentences cut with no punctuation, words run together ("like.The",
// "DisciplineWith"), long sentences paused at a comma, one- and two-word fragments, broken punctuation. Evidence: said.json (everything that would be spoken, in order) and listen-report.json.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { voiceTap } from "../lib/senses.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
// lines a listener should never hear: page furniture, sharing, shop and sign-up prompts, copyright notices
// (promotion counts only in its promotional forms: "I subscribe to Pasteur's view" and an essay about Patreon are prose)
const FURNITURE = /\bopen original\b|^(feeds|archives?|read more|know more|references|comments?( back to top)?|share|tweet|license|history)\.?$|^(if you (like|enjoy|enjoyed) .{0,60}, )?(sign up|subscribe)\b|\bvisit our patreon\b|^to support .{0,60}patreon|\bjoin (our|the) newsletter\b|©|\bcopyright\b|\bcite this as\b|\bbuy it here\b|^[\w.-]+\.(com|org|net|io|edu|blog)$/i;
// two words run together: a sentence glued to the last ("like.The"), or a word glued to a sentence opener
// ("DisciplineWith"); names written in camel case (AngelList, DuckDuckGo) do not match
const GLUED = /\p{Ll}[.!?]\p{Lu}\p{Ll}|\p{Ll}{3}(?:The|This|That|With|When|What|Where|Why|How|In|It|For|But|And|As|If|We|You|He|She|They|There|Our|My|So|Then|Now)\b/u;
const report = [];
export default async ({ ctx, base, note }) => {
  await voiceTap(ctx);
  const seeded = JSON.parse(readFileSync(join(HERE, "../out/profiles/seeded.json"), "utf8"));
  const ids = (process.env.IDS?.split(",")) ?? seeded.library.filter(b => /Article/.test(b.text)).map(b => b.id);
  const said = {};
  // every essay in its own tab, all at once
  await Promise.all(ids.map(async (id, k) => {
    await new Promise(r => setTimeout(r, k * 400));
    const page = await ctx.newPage();
    await page.goto(`${base}/book/${id}`); await page.locator("[data-b]").first().waitFor();
    await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(600);
    await page.getByRole("button", { name: "Listen", exact: true }).first().click();
    let last = -1, same = 0;
    for (let i = 0; i < 2400 && same < 8; i++) { await page.waitForTimeout(500); const n = await page.evaluate(() => window.__said.length); if (n === last) same++; else { same = 0; last = n; } }
    const title = await page.locator("h1").first().innerText().catch(() => id);
    const lines = await page.evaluate(() => window.__said);
    said[id] = { title, lines };
    const furniture = lines.filter(l => FURNITURE.test(l.replace(/^SYSTEM: /, "").trim()));
    // a cut is a break with no punctuation at all; a long sentence split at a comma is a designed pause, counted apart
    // (a heading followed by a numbered item reads "Judgment" then "one. Trust": not a cut)
    // (a long sentence with no comma breaks before a conjunction, "...his salary | and how much": a pause, not a cut)
    const CONJ = /^(and|but|or|nor|as|which|who|whom|whose|because|while|when|where|although|though|whereas|if|unless|until|since|so|than|that)\b/;
    const cuts = lines.filter((l, i) => i + 1 < lines.length && !/[.!?…:;,"'”’)\]\u2013\u2014-]\s*$/.test(l) && /^[a-z]/.test(lines[i + 1]) && !/^(one|two|three|four|five|six|seven|eight|nine|ten)\. /.test(lines[i + 1]) && !CONJ.test(lines[i + 1]));
    const clauses = lines.filter((l, i) => i + 1 < lines.length && (/,\s*$/.test(l) || CONJ.test(lines[i + 1])) && /^[a-z]/.test(lines[i + 1]));
    const glued = lines.filter(l => GLUED.test(l));
    const fragments = lines.filter(l => l.split(/\s+/).length <= 2);
    const punct = lines.filter(l => /[.,;:]\s*[.,;:]/.test(l.replace(/\.\.\./g, "")));
    const intro = lines.slice(0, 2).map(l => l.replace(/^SYSTEM: /, ""));
    report.push({ id, title, intro, byline: /^By \S/.test(intro[1] || ""), utterances: lines.length, furniture: furniture.length, cuts: cuts.length, clauses: clauses.length, glued: glued.length, fragments: fragments.length, punct: punct.length, examples: { furniture: furniture.slice(0, 5), cuts: cuts.slice(0, 3), glued: glued.slice(0, 3), punct: punct.slice(0, 3) } });
    await page.close();
  }));
  note("said", said); note("listen-report", report);
  for (const r of report) console.log(`${r.title.slice(0, 44).padEnd(44)} ${String(r.utterances).padStart(5)} said, furniture ${r.furniture}, cut ${r.cuts}, glued ${r.glued}, comma pauses ${r.clauses}, fragments ${r.fragments}, punctuation ${r.punct}`);
};
const sum = k => report.reduce((n, r) => n + r[k], 0);
export const checks = [
  ["no site furniture is read aloud", () => sum("furniture") === 0 || `${sum("furniture")} lines, e.g. ${JSON.stringify(report.find(r => r.furniture)?.examples.furniture)}`],
  ["no sentence is cut in the middle", () => sum("cuts") === 0 || `${sum("cuts")} cuts, e.g. ${JSON.stringify(report.find(r => r.cuts)?.examples.cuts)}`],
  ["no two words or sentences run together", () => sum("glued") === 0 || `${sum("glued")} lines, e.g. ${JSON.stringify(report.find(r => r.glued)?.examples.glued)}`],
  ["every essay opens with its title, then By and the author", () => report.every(r => r.byline) || `no byline: ${report.filter(r => !r.byline).map(r => `${r.title} (${JSON.stringify(r.intro)})`).join("; ")}`],
  ["no doubled punctuation reaches the voice", () => sum("punct") === 0 || `${sum("punct")} lines`],
];
