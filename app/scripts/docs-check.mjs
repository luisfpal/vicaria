// The public documents tell the truth about the app as it is: a reader who reads the README, installs Vicaria and
// finds something else has been misled. Checks, on README.md, CHANGELOG.md, docs/*.md and the store text:
//   - every local image and link exists;
//   - every download the README links is a file the release workflow publishes;
//   - every interface term the README names in bold ("**Chapter card**") is a word the app still shows (en.ts, en-reader.ts, en-more.ts);
//   - with --release: CHANGELOG.md has an entry for the version in app/package.json, and the screenshots in
//     docs/media are not older than the last change to the interface (app/src/ui, app/src/i18n).
// Usage: node scripts/docs-check.mjs [--release]
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { execSync } from "node:child_process";
import { join, dirname } from "node:path";

const root = join(dirname(new URL(import.meta.url).pathname), "../..");
const release = process.argv.includes("--release");
const read = p => readFileSync(join(root, p), "utf8");
const fails = [], warns = [];

const docs = ["README.md", "CHANGELOG.md", ...readdirSync(join(root, "docs")).filter(f => f.endsWith(".md")).map(f => `docs/${f}`)];
const strings = read("app/src/i18n/en.ts") + read("app/src/i18n/en-reader.ts") + read("app/src/i18n/en-more.ts");
const uiWords = new Set([...strings.matchAll(/:\s*"((?:[^"\\]|\\.)*)"/g)].map(m => m[1].replace(/\{[^}]+\}/g, "").trim().toLowerCase()));
const uiText = [...uiWords].join("\n");
const workflow = read(".github/workflows/release.yml");

for (const f of docs) {
  const text = read(f);
  // local images and links
  for (const m of text.matchAll(/(?:src|srcset|href)="([^"#:]+)"|\]\(([^)#:\s]+)\)/g)) {
    const p = (m[1] || m[2]).split("?")[0];
    if (!p || p.startsWith("mailto")) continue;
    if (!existsSync(join(root, dirname(f), p))) fails.push(`${f}: links to ${p}, which does not exist`);
  }
  // downloads
  for (const m of text.matchAll(/releases\/latest\/download\/([A-Za-z0-9._-]+)/g)) {
    if (!workflow.includes(m[1])) fails.push(`${f}: offers ${m[1]}, which the release workflow does not publish`);
  }
}
// words the operating system shows, not Vicaria
const OS_TERMS = new Set(["Open Anyway", "Privacy & Security", "System Settings", "Share", "Add to Home Screen", "View More", "Open as Web App", "•••"]);
// interface terms: short bold phrases in the README are names of buttons, tabs and screens
const readme = read("README.md");
for (const m of readme.matchAll(/\*\*([^*]{2,40})\*\*/g)) {
  const term = m[1].trim();
  if (/[.:!?]$/.test(term) || term.split(/\s+/).length > 4) continue; // a sentence, not a name
  if (/^(mac|android|linux|ipad|iphone|windows)\b/i.test(term) || /[()/]/.test(term)) continue; // platforms, table cells
  if (OS_TERMS.has(term)) continue;
  // a path through the interface ("Settings > Saved prompts"): every step must exist
  const missing = term.split(/\s*>\s*/).filter(part => !uiText.includes(part.toLowerCase()));
  if (missing.length) fails.push(`README.md: names "${term}", which the app no longer shows${missing.length < term.split(">").length ? ` (${missing.join(", ")})` : ""}`);
}

if (release) {
  const version = JSON.parse(read("app/package.json")).version;
  if (!new RegExp(`^## ${version.replace(/\./g, "\\.")}\\b`, "m").test(read("CHANGELOG.md"))) fails.push(`CHANGELOG.md: no entry for ${version}`);
  const last = p => Number(execSync(`git log -1 --format=%ct -- ${p}`, { cwd: root }).toString().trim() || 0);
  const ui = Math.max(last("app/src/ui"), last("app/src/i18n")), media = last("docs/media");
  if (media < ui) fails.push(`docs/media: screenshots from ${new Date(media * 1000).toISOString().slice(0, 10)}, the interface changed ${new Date(ui * 1000).toISOString().slice(0, 10)}; retake them (app/e2e/demo-shots.mjs)`);
}

for (const w of warns) console.log(`warn ${w}`);
if (fails.length) { console.error(`docs-check failed:\n  - ${fails.join("\n  - ")}`); process.exit(1); }
console.log(`docs-check ok (${docs.length} documents${release ? ", release checks" : ""})`);
