// Drive the built app the way a reader uses it, and keep the evidence.
//
//   node eval/drive.mjs <scenario> [--phone|--desktop] [--dark] [--profile seeded|fresh|<dir>] [--base <url>]
//
// <scenario> is a file in eval/scenarios (name without .mjs) or a path. The browser is Chromium with a persistent
// profile: "seeded" (eval/out/profiles/seeded, built by eval/seed.mjs, copied per run so runs never touch each
// other), "fresh" (empty, a first launch), or any directory. Every run writes eval/out/runs/<time>-<scenario>/:
// screenshots, the scenario's own JSON, and log.txt with every console error, page error and failed request.
// A scenario exports default async ({ page, ctx, base, out, shot, text, words, step, note, form }) and may export
// `checks`: a list of [name, fn] run after it, each returning true or a failure string. Exit code 1 when a check
// fails or a page error happens, so a run can gate a change.
import { chromium } from "playwright";
import { mkdirSync, cpSync, rmSync, existsSync, writeFileSync, appendFileSync } from "node:fs";
import { resolve, join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2), flag = n => args.includes(n), opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const name = args.find((a, i) => !a.startsWith("--") && !["--profile", "--base"].includes(args[i - 1]));
if (!name) { console.error("usage: node eval/drive.mjs <scenario> [--phone|--desktop] [--dark] [--profile seeded|fresh|<dir>] [--base <url>]"); process.exit(2); }
const form = flag("--desktop") ? "desktop" : "phone", scheme = flag("--dark") ? "dark" : "light";
const base = opt("--base", process.env.VIC_BASE_URL || "http://127.0.0.1:47812/vicaria/next");
const which = opt("--profile", "seeded");
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const out = join(HERE, "out/runs", `${stamp}-${basename(name, ".mjs")}-${form}-${scheme}`);
mkdirSync(out, { recursive: true });

// profile: a private copy for this run
let profile = join(out, "profile");
if (which === "seeded") {
  const src = join(HERE, "out/profiles/seeded");
  if (!existsSync(src)) { console.error("no seeded profile: run `node eval/seed.mjs` first"); process.exit(2); }
  cpSync(src, profile, { recursive: true });
  // the copy forgets the app's service worker registration (its CacheStorage, with the models, stays): see below
  rmSync(join(profile, "Default", "Service Worker", "Database"), { recursive: true, force: true });
  rmSync(join(profile, "Default", "Service Worker", "ScriptCache"), { recursive: true, force: true });
} else if (which !== "fresh") profile = resolve(which);

const ctx = await chromium.launchPersistentContext(profile, {
  viewport: form === "phone" ? { width: 390, height: 844 } : { width: 1280, height: 800 },
  deviceScaleFactor: 1, hasTouch: form === "phone", colorScheme: scheme,
  // the app's service worker keeps the build a profile was made with until the app chooses to switch: a run on a
  // seeded profile then tested yesterday's code. Blocked, every page loads the build being served.
  serviceWorkers: "block",
  args: ["--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
    "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"],
});
const log = join(out, "log.txt"), errors = [];
const served = await fetch(base.replace(/\/$/, "") + "/version.txt").then(r => r.ok ? r.text() : "unknown", () => "unreachable");
appendFileSync(log, `build ${served.trim()}\n`); console.log(`build ${served.trim()}`);
const watch = pg => {
  pg.on("console", m => { if (m.type() === "error" || m.type() === "warning") appendFileSync(log, `[${m.type()}] ${m.text().slice(0, 400)}\n`); });
  pg.on("pageerror", e => { errors.push(String(e)); appendFileSync(log, `[pageerror] ${String(e).slice(0, 400)}\n`); });
  pg.on("requestfailed", r => appendFileSync(log, `[requestfailed] ${r.url().slice(0, 200)} ${r.failure()?.errorText}\n`));
};
ctx.pages().forEach(watch); ctx.on("page", watch);
const page = ctx.pages()[0] || await ctx.newPage();

let n = 0;
const shot = async (label, full = false) => { const p = join(out, `${String(++n).padStart(2, "0")}-${label}.png`); await page.screenshot({ path: p, fullPage: full }); console.log("shot", p); return p; };
const text = async (sel = "main") => page.locator(sel).first().innerText().catch(() => "");
const words = async (sel = "main") => (await text(sel)).split(/\s+/).filter(Boolean).length;
const note = (key, value) => { writeFileSync(join(out, `${key}.json`), JSON.stringify(value, null, 1)); };
const step = async (label, f) => { const a = Date.now(); try { const v = await f(); console.log(`${label}: ${Date.now() - a} ms`); return v; } catch (e) { console.log(`FAIL ${label} after ${Date.now() - a} ms: ${e.message.split("\n")[0]}`); throw e; } };

const file = existsSync(join(HERE, "scenarios", `${name}.mjs`)) ? join(HERE, "scenarios", `${name}.mjs`) : resolve(name);
const mod = await import(file);
let failed = 0;
try { await mod.default({ page, ctx, base, out, shot, text, words, step, note, form, scheme }); }
catch (e) { failed++; console.log("SCENARIO ERROR", e.message.split("\n").slice(0, 4).join("\n")); await shot("error").catch(() => {}); }
for (const [label, check] of mod.checks || []) {
  let r; try { r = await check(); } catch (e) { r = e.message; }
  console.log(r === true ? `PASS ${label}` : `FAIL ${label}: ${r}`); if (r !== true) failed++;
}
if (errors.length) { failed++; console.log(`FAIL ${errors.length} page error(s), see ${log}`); }
await ctx.close();
if (which === "seeded") rmSync(profile, { recursive: true, force: true }); // the copy; evidence stays
console.log(`evidence: ${out}`);
process.exit(failed ? 1 : 0);
