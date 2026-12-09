// Public text check: no em dashes in anything we write (code, docs, UI strings, commit-facing files), and no name of a
// shadow library: Vicaria brings books in from legal sources only, and an old changelog line naming one survived the
// feature's removal (found 2026-12-08, before the public history was started again).
// Book text in the test corpus, fixtures and demo state is other people's writing and is left alone.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
const root = execSync("git rev-parse --show-toplevel").toString().trim();
const files = execSync("git ls-files --cached --others --exclude-standard", { cwd: root }) /* new files too, before their first commit */.toString().split("\n").filter(f => f && /\.(ts|tsx|mjs|js|css|html|md|json|yml|py|txt|webmanifest)$/.test(f) && !/(^|\/)(tests\/fixtures|tests\/corpus|docs\/media\/demo-state|node_modules|package-lock\.json)/.test(f));
const bad = [], shadow = [];
// split so this file does not match itself
const SHADOW = new RegExp(["anna['\u2019]?s ar" + "chive", "annas-ar" + "chive", "lib" + "gen", "library gen" + "esis", "z-lib" + "rary", "sci-h" + "ub"].join("|"), "i");
for (const f of files) {
  let s; try { s = readFileSync(`${root}/${f}`, "utf8"); } catch { continue; }
  s.split("\n").forEach((l, i) => { if (l.includes("\u2014")) bad.push(`${f}:${i + 1}`); if (SHADOW.test(l)) shadow.push(`${f}:${i + 1}`); });
}
if (shadow.length) { console.error(`A shadow library is named (books come only from legal sources):\n${shadow.join("\n")}`); process.exit(1); }
if (bad.length) { console.error(`Em dashes found (use a comma, colon or parentheses):\n${bad.join("\n")}`); process.exit(1); }
console.log(`public text ok (${files.length} files)`);
