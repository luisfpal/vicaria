// Does the library chat find the right passages, and do its answers rest on them? Runs the shipped search, planner and
// answer in Node over a dump of a real library.
//   node eval/library-ask.mjs <library.json> [--old <module.ts>] [--plan] [--answer "question"]
// library.json: { books: [{id,title,author,kind,tags}], passages: {id: Passage[]} }. --plan and --answer call the AI whose
// key is in VIC_AI_KEY_FILE (DeepSeek, well under a cent a question).
import { build } from "rolldown";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const args = process.argv.slice(2), opt = n => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1] ?? true; };
const lib = JSON.parse(readFileSync(args[0], "utf8")), load = async id => lib.passages[id]; globalThis.LOAD = load;
const store = new Map(); globalThis.localStorage ??= { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
const tmp = mkdtempSync(join(tmpdir(), "vic-ask-")), bundle = async (input, name) => { await build({ input, platform: "node", output: { file: join(tmp, name), format: "esm", codeSplitting: false }, logLevel: "silent" }); return import(join(tmp, name)); };
writeFileSync(join(tmp, "in.ts"), ["library-search", "library-ask", "ties", "providers"].map(m => `export * from "${process.cwd()}/src/ai/${m}";`).join("\n"));
const M = await bundle(join(tmp, "in.ts"), "new.mjs"), old = opt("--old") ? await bundle(opt("--old"), "old.mjs") : null;
const key = process.env.VIC_AI_KEY_FILE ? readFileSync(process.env.VIC_AI_KEY_FILE, "utf8").trim() : "";
const route = key ? (() => { store.set("vic:aikey:deepseek", key); return M.activeRoute().route; })() : null;
// a question, the sources that answer it, and the words only the right passage holds
const ASK = [
  ["What did Naval say about luck?", ["How to Get Rich"], /luck/i], ["why does Feynman talk about rats running mazes", ["Cargo Cult"], /rats?\b|maze/i],
  ["¿Qué dice Séneca sobre el tiempo que perdemos?", ["Lucilius", "Dialogues"], /time|life/i], ["¿Cómo se hace uno rico según los que lo han hecho?", ["How to Get Rich", "Make Wealth", "Successful"], /wealth|rich/i],
  ["how many fans does an artist need to live from the work", ["True Fans"], /thousand|1,000/i], ["the machine that would store all of someone's books and trails between them", ["As We May Think"], /memex|trail/i],
  ["the pin factory", ["Wealth of Nations"], /\bpins?\b/i], ["what changed for Douglass when he learned to read", ["Frederick Douglass"], /\bread/i],
  ["why do people stick to a conclusion they already reached", ["Misjudgment"], /inconsisten|conclusion|commit/i], ["how should I pick what to work on?", ["Great Work", "Your Research", "What You Love", "Successful"], /work/i],
  ["is it better to be feared or loved", ["The Prince"], /feared/i], ["how much time is left with my parents", ["Tail End"], /parents|percent|%/i],
  ["rules for writing clearly", ["Politics and the English"], /word|sentence|metaphor/i], ["the finches of the islands and their beaks", ["Beagle", "Origin of Species"], /beak|finch/i],
  ["¿por qué olvidamos lo que leemos?", ["Why Books"], /absorb|forg|remember|book/i], ["what does the invisible hand do", ["Wealth of Nations", "Moral Sentiments"], /invisible hand/i],
];
const title = id => lib.books.find(b => b.id === id)?.title ?? id;
const good = (hits, want, re) => hits.some(h => want.some(w => title(h.book).includes(w)) && re.test(h.text));
const score = { old: 0, words: 0, plan: 0 }; let ms = [];
if (!opt("--answer")) {
  for (const [q, want, re] of ASK) {
    const row = [];
    if (old) { const h = (await old.retrieveLibraryExcerpts(q, lib.books, 6, 10)).map(x => ({ book: x.bookId, text: x.text })); const ok = good(h, want, re); score.old += ok; row.push(`old ${ok ? "yes" : "NO "}`); }
    const t = performance.now(), h = await M.searchLibrary(lib.books, { queries: [q], max: 16, chars: 17000 }, load); ms.push(performance.now() - t);
    const ok = good(h, want, re); score.words += ok; row.push(`words ${ok ? "yes" : "NO "}`);
    if (opt("--plan")) { const p = await M.planSearch(route, key, lib.books, [], q), h2 = await M.searchLibrary(lib.books, { queries: p.queries, items: p.items, wide: p.kind !== "find", max: 16, chars: 17000 }, load), ok2 = good(h2, want, re); score.plan += ok2; row.push(`planned ${ok2 ? "yes" : "NO "} ${p.kind} ${JSON.stringify(p.queries.slice(1))}`); }
    console.log(row.join("  "), "|", q);
  }
  console.log(`found the right passage: ${old ? `old ${score.old}, ` : ""}words ${score.words}${opt("--plan") ? `, planned ${score.plan}` : ""} of ${ASK.length}; first search ${Math.round(ms[0])} ms, later ${Math.round(ms.slice(1).reduce((a, b) => a + b, 0) / (ms.length - 1))} ms`);
} else {
  const t = performance.now(); let first = 0, found = 0, plan;
  const a = await M.askLibrary(route, key, { books: lib.books, passages: lib.own ?? [], models: [], links: [], thoughts: [], mentors: [], skill: null, search: async ask => { plan = ask; const e = await M.searchLibrary(lib.books, ask, load); found = performance.now() - t; return e; } }, [], opt("--answer"), "en", () => { first ||= performance.now() - t; });
  const ids = new Set(a.sources.map(s => s.id)), used = [...a.text.matchAll(/\d+\.\d+(?=[\],; ])/g)].map(m => m[0]);
  // every quotation of four words or more must stand in the library
  const flat = x => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(), all = Object.values(lib.passages).flat().map(p => flat(p.text)).join(" | ");
  const quotes = a.text.split("FOLLOWUPS:")[0].split("\n").flatMap(l => l.split(/["“”]/).filter((_, i) => i % 2)).flatMap(m => m.split(/\s*(?:\.\.\.|…)\s*/)).filter(q => flat(q).split(" ").length >= 4), loose = quotes.filter(q => !all.includes(flat(q)));
  console.log(`${a.text.split("FOLLOWUPS:")[0].split(/\s+/).length} words, ${quotes.length} quotations, ${loose.length} not in the library${loose.length ? `: ${loose.join(" / ")}` : ""}`);
  console.log(JSON.stringify(plan.queries), `\nsearch done ${Math.round(found)} ms, first words ${Math.round(first)} ms; ${a.sources.length} passages of ${new Set(a.sources.map(s => s.book)).size} sources; ${used.length} citations, ${used.filter(x => !ids.has(x)).length} of them to nothing\n`);
  console.log(a.text.replace(/\[([\d., ;]+)\]/g, (_, l) => "[" + l.split(/[,;]\s*/).map(i => a.sources.find(s => s.id === i.trim())?.title ?? `?${i}`).join(" + ") + "]"));
}
rmSync(tmp, { recursive: true, force: true });
