// The English strings are three files (src/i18n/en.ts says why). After a build this checks the split holds: the first
// script names only keys of en.ts (any other would show bare), and every later chunk that names a key of en-reader.ts
// or en-more.ts loads that file before it runs (it imports the file's loader statically, directly or through another
// chunk). Run by postbuild.mjs.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DIST = process.env.VIC_DIST ? process.env.VIC_DIST.replace(/\/?$/, "/") : fileURLToPath(new URL("../dist/", import.meta.url));
const entriesOf = f => [...readFileSync(new URL(`../src/i18n/${f}`, import.meta.url), "utf8").matchAll(/^\s*"([^"]+)": ("(?:[^"\\]|\\.)*"),/gm)].map(m => [m[1], JSON.parse(m[2])]);
const keysOf = f => entriesOf(f).map(e => e[0]);
const core = new Set(keysOf("en.ts"));
const m = JSON.parse(readFileSync(join(DIST, ".vite/manifest.json"), "utf8"));
// each later file lands in one chunk (its loader's own, or the one chunk that imports it): the chunk holding its
// English text (the Spanish file holds the same keys with other text)
const jsFiles = readdirSync(join(DIST, "assets")).filter(x => x.endsWith(".js")).map(x => "assets/" + x);
const later = [["en-reader.ts", "i18n-reader"], ["en-more.ts", "i18n-more"]].map(([f, loader]) => {
  const es = entriesOf(f), keys = new Set(es.map(e => e[0])), probe = es.filter(e => e[1].length > 30).slice(0, 3).map(e => JSON.stringify(e[1]).slice(1, -1));
  const file = jsFiles.find(j => { const t = readFileSync(join(DIST, j), "utf8"); return probe.every(p => t.includes(p)); });
  if (!file) { console.error(`i18n-split: no chunk holds ${f} (loaded by src/core/${loader}.ts)`); process.exit(1); }
  return { f, loader, keys, file };
});
const html = readFileSync(join(DIST, "index.html"), "utf8");
const initial = [...new Set([...html.matchAll(/(?:src|href)="[^"]*\/(assets\/[^"]+\.js)"/g)].map(x => x[1]))];
const statics = f => [...readFileSync(join(DIST, f), "utf8").matchAll(/(?:from|import)\s*"\.\/([^"]+\.js)"/g)].map(x => "assets/" + x[1]);
const closure = roots => { const seen = new Set(), todo = [...roots]; while (todo.length) { const f = todo.pop(); if (!seen.has(f)) { seen.add(f); todo.push(...statics(f)); } } return seen; };
// the later keys a chunk names, by file: string literals equal to a key, or ending in "." and starting keys ("reader.preset." + k)
const namedIn = f => {
  const src = readFileSync(join(DIST, f), "utf8"), out = new Map(later.map(c => [c, new Set()]));
  for (const x of src.matchAll(/["'`]([a-zA-Z0-9_.]+)["'`]/g)) {
    const v = x[1]; if (core.has(v)) continue;
    for (const c of later) {
      if (c.keys.has(v)) out.get(c).add(v);
      else if (v.endsWith(".") && v.length > 3) for (const k of c.keys) if (k.startsWith(v)) out.get(c).add(k);
    }
  }
  return out;
};
const list = ks => `${[...ks].slice(0, 4).join(", ")}${ks.size > 4 ? ` and ${ks.size - 4} more` : ""}`;
const first = closure(initial), bad = [];
// a chunk that holds a file is not checked against that file (the reader's strings may land in the reader's chunk)
const esFile = m["src/i18n/es.ts"]?.file;
for (const f of first) if (f !== esFile) for (const [c, ks] of namedIn(f)) if (ks.size && c.file !== f) bad.push(`${f} (first script) names ${list(ks)} from ${c.f}: move them to en.ts`);
for (const f of jsFiles) {
  if (first.has(f) || f === esFile) continue;
  const reach = closure([f]);
  for (const [c, ks] of namedIn(f)) if (ks.size && !reach.has(c.file)) bad.push(`${f} names ${list(ks)} from ${c.f} but does not import core/${c.loader}.ts`);
}
if (bad.length) { console.error("i18n-split:\n  " + bad.join("\n  ")); process.exit(1); }
console.log(`i18n-split: ${core.size} strings in the first script, ${later.map(c => `${c.keys.size} in ${c.f}`).join(", ")}`);
