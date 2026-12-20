#!/usr/bin/env node
// Deterministic architectural guardrails ("inverse trust pyramid"):
// enforces folder walls, bans unsafe dynamic code evaluation, audits raw HTML sinks,
// and catches accidental secret prefixes in app/src/ before tests or builds even run.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, dirname, resolve } from "node:path";

const SRC = resolve(new URL("../src", import.meta.url).pathname);
const violations = [];

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

// Strict layer walls: lower layers must never import from higher UI layers.
const FORBIDDEN_IMPORTS = {
  core: new Set(["ui", "ai", "wiser", "sync", "workers", "models"]),
  ai: new Set(["ui"]),
  wiser: new Set(["ui"]),
  models: new Set(["ui"]),
  sync: new Set(["ui", "ai", "wiser", "workers", "models"]),
  workers: new Set(["ui"]),
  i18n: new Set(["ui", "core", "ai", "wiser", "sync", "workers", "models"]),
};

// Explicitly audited files allowed to render sanitized HTML (EPUB sections, KaTeX, SVG diagrams).
const HTML_SINK_ALLOWLIST = new Set([
  "main.tsx",
  "ui/chat.tsx",
  "ui/chapter-close.tsx", // renderAnswer only, as chat.tsx: raw HTML escaped, images as text, http(s) links only
  "ui/model-studio.tsx",  // renderAnswer only, as chat.tsx: raw HTML escaped, images as text, http(s) links only
  "ui/reader.tsx",
  "ui/wiser.tsx",
  "ui/pdf-view.tsx",
  "ui/sync-ui.tsx",
  "core/epub.ts",
]);

const IMPORT_RE = /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g;
const SECRET_RE = /\b(sk-ant-[A-Za-z0-9_-]{8,}|sk-or-v1-[A-Za-z0-9_-]{8,}|sk-proj-[A-Za-z0-9_-]{8,}|AIzaSy[A-Za-z0-9_-]{10,})\b/;

const files = walk(SRC);
for (const file of files) {
  const rel = relative(SRC, file).replace(/\\/g, "/");
  // Skip vendored third-party runtime wrappers
  if (rel.includes("/vendor/")) continue;
  const layer = rel.split("/")[0];
  const src = readFileSync(file, "utf8");

  // 1. Folder wall checks
  const banned = FORBIDDEN_IMPORTS[layer];
  if (banned) {
    for (const m of src.matchAll(IMPORT_RE)) {
      const spec = m[1] || m[2];
      if (!spec || !spec.startsWith(".")) continue;
      const target = relative(SRC, resolve(dirname(file), spec)).replace(/\\/g, "/");
      const targetLayer = target.split("/")[0];
      if (banned.has(targetLayer)) {
        violations.push(`${rel}: forbidden cross-layer import "${spec}" (${layer} -> ${targetLayer})`);
      }
    }
  }

  // 2. Ban eval / new Function
  if (/\beval\s*\(|\bnew\s+Function\s*\(/.test(src)) {
    violations.push(`${rel}: dynamic code evaluation (eval / new Function) is forbidden`);
  }

  // 3. Audit raw HTML sinks
  if ((/dangerouslySetInnerHTML|\.innerHTML\s*=/.test(src)) && !HTML_SINK_ALLOWLIST.has(rel)) {
    violations.push(`${rel}: unapproved raw HTML sink (add to audited allowlist only after sanitization review)`);
  }

  // 4. Secret prefix check
  if (SECRET_RE.test(src)) {
    violations.push(`${rel}: possible hardcoded API key detected`);
  }
}

// 5. A Rust module stubbed out for some targets (speech on iOS and Intel Macs) keeps the real module's signatures:
// the Intel Mac and iOS release builds broke when transcribe gained a third argument and its stub did not, and only
// those targets compile the stub (2026-12-09).
{
  const { readFileSync: rf } = await import("node:fs");
  const RS = resolve(SRC, "../src-tauri/src");
  const lib = rf(`${RS}/lib.rs`, "utf8");
  const arity = sig => sig.split(",").filter(x => x.trim()).length;
  for (const m of lib.matchAll(/mod (\w+) \{([\s\S]*?)\n\}/g)) {
    let real; try { real = rf(`${RS}/${m[1]}.rs`, "utf8"); } catch { continue; }
    for (const f of m[2].matchAll(/pub (?:async )?fn (\w+)\(([^)]*)\)/g)) {
      const r = real.match(new RegExp(`pub (?:async )?fn ${f[1]}\\(([^)]*)\\)`));
      if (!r) violations.push(`src-tauri/src/lib.rs: stub ${m[1]}::${f[1]} has no counterpart in ${m[1]}.rs`);
      else if (arity(r[1]) !== arity(f[2])) violations.push(`src-tauri/src/lib.rs: stub ${m[1]}::${f[1]} takes ${arity(f[2])} arguments, ${m[1]}.rs takes ${arity(r[1])}`);
    }
  }
}

if (violations.length) {
  console.error("arch-check failed:");
  for (const v of violations) console.error("  - " + v);
  process.exit(1);
}
console.log(`arch-check ok (${files.length} source files, folder walls and safety invariants verified)`);
