// Every browser test in this folder, one after another, against a frozen copy of the build, so that work can go on
// beside it. A new *.e2e.mjs file is in the list the moment it exists: none can be forgotten.
//   node e2e/all.mjs [--logs DIR] [name ...]      VIC_ENGINE=webkit|firefox      VIC_BASE=/vicaria/next/ npm run build first
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, createWriteStream, readFileSync } from "node:fs";
import { createServer } from "node:net"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { fileURLToPath } from "node:url";

const app = fileURLToPath(new URL("..", import.meta.url)), here = join(app, "e2e"), engine = process.env.VIC_ENGINE || "chromium";
const args = process.argv.slice(2), at = args.indexOf("--logs"), tmp = mkdtempSync(join(tmpdir(), "vic-all-")), logs = at < 0 ? join(tmp, "logs") : args.splice(at, 2)[1];
const LEFT_OUT = { // a test and where it cannot run
  listen: process.env.CI && "needs the Studio voice's files", firstrun: (process.env.CI && "needs the models' files") || (engine === "webkit" && "Safari has its own speech recogniser"),
  scalability: process.env.CI && "measures times", look: engine !== "chromium" && "reads Chromium's pixels", updates: false,
};
const noWorker = t => engine === "webkit" && t !== "updates"; // Playwright's WebKit does not route a page a service worker controls
const all = [...readdirSync(here).filter(f => f.endsWith(".e2e.mjs")).map(f => f.replace(".e2e.mjs", "")), "paint.fuzz"].sort();
const run = args.length ? args : all.filter(t => { if (LEFT_OUT[t]) console.log(`SKIP ${t}: ${LEFT_OUT[t]}`); return !LEFT_OUT[t]; });

mkdirSync(logs, { recursive: true }); cpSync(join(app, "dist"), join(tmp, "dist"), { recursive: true });
const port = await new Promise(r => { const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const server = spawn("node", ["bench/serve.mjs", join(tmp, "dist"), String(port), "/vicaria/next"], { cwd: app, stdio: "ignore" });
await new Promise(r => setTimeout(r, 800));
const failed = [];
for (const t of run) {
  const file = t.includes(".") ? `${t}.mjs` : `${t}.e2e.mjs`, log = join(logs, `${t}.log`), out = createWriteStream(log), from = Date.now();
  const own = mkdtempSync(join(tmp, "t-")); // what a test leaves behind goes when it ends: `updates` alone builds 340 MB
  const code = await new Promise(r => {
    const c = spawn("node", [join("e2e", file), `http://127.0.0.1:${port}/vicaria/next`], { cwd: app, env: { ...process.env, TMPDIR: own, ...(noWorker(t) ? { VIC_NOSW: "1" } : {}) } });
    c.stdout.pipe(out, { end: false }); c.stderr.pipe(out, { end: false });
    const timer = setTimeout(() => c.kill("SIGKILL"), 1000 * (+process.env.LIMIT || 900)); c.on("close", x => { clearTimeout(timer); out.end(() => r(x)); });
  });
  rmSync(own, { recursive: true, force: true, maxRetries: 3 });
  console.log(`${code === 0 ? "PASS" : "FAIL"} ${t} ${Math.round((Date.now() - from) / 1000)}s`);
  if (code !== 0) { failed.push(t); console.log(readFileSync(log, "utf8").split("\n").filter(l => !/Failed to load resource|GL Driver/.test(l)).slice(-12).join("\n").slice(0, 2500)); }
}
server.kill(); rmSync(tmp, { recursive: true, force: true });
console.log(failed.length ? `${failed.length} FAILED: ${failed.join(", ")}` : `all ${run.length} passed (${engine})`); process.exit(failed.length ? 1 : 0);
