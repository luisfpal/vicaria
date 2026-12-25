// The browser the e2e scripts drive. VIC_ENGINE=webkit runs them in Playwright's WebKit with an iPad profile (user
// agent and touch), the nearest thing to Safari here; the viewport each script asks for still wins. Each context is
// a persistent one in its own temporary folder: WebKit's default context is ephemeral like a private window, where
// it refuses to store a Blob in IndexedDB ("Error preparing Blob/File data"), which a real Safari window does not.
import { chromium as cr, firefox, webkit, devices } from "playwright";
import { mkdtempSync, rmSync } from "node:fs"; import { execSync } from "node:child_process"; import { tmpdir } from "node:os"; import { join } from "node:path";
// a row of the open sheet, by its name; the sheet is gone when this returns
export async function row(p, name) {
  await p.locator(".sheetwrap:not([inert]) .sh-row", { hasText: name }).first().click();
  await p.locator(".sheetwrap").waitFor({ state: "detached" });
}
// a tool of the open book: in the reader's bar, or by its name behind the bar's last button ("More") on a phone
export async function tool(p, name) {
  const b = p.locator(".rbar").getByRole("button", { name, exact: true });
  if (await b.isVisible().catch(() => false)) return b.click();
  await p.locator(".rbar > button").last().click(); await row(p, name);
}
// a row of the player's own sheet ("Sound options")
export async function option(p, name) { await p.locator("button.pl-more").click(); await row(p, name); }
const ipad = devices["iPad (gen 7)"];
// VIC_ENGINE=firefox runs them in Playwright's Firefox (Gecko), the engine of the Linux browser most readers use.
// Headless Firefox has no WebGL (the Ideas graph); VIC_HEADED=1 under xvfb-run gives it Mesa's software WebGL.
const ff = { launch: (o = {}) => firefox.launch({ ...o, ...(process.env.VIC_HEADED ? { headless: false } : {}) }) };
// WebKit reports a load it cancelled itself (a worker script or blob URL still loading when the page navigates or the
// URL is let go) as a page error "Cannot load <url> due to access control checks". Nothing fails for the reader, and
// Chromium and Firefox stay silent, so page error listeners in WebKit runs skip exactly that message; a real access
// failure still shows in the Chromium and Firefox runs. The same goes for a part of the app still loading when the page
// is left: WebKit says "Importing a module script failed", and a part that is really missing fails in Chromium too.
const CANCELLED = /^(Error: )?Cannot load .+ due to access control checks\.$|^(TypeError: )?Importing a module script failed\.$/;
function quiet(pg) {
  if (pg.quieted) return pg; pg.quieted = true;
  const on = pg.on.bind(pg);
  pg.on = (ev, fn) => on(ev, ev === "pageerror" ? e => { if (![e?.message, String(e).replace(/^(Cannot load https?): \/+/, "$1://")].some(m => CANCELLED.test(String(m)))) fn(e); } : fn);
  return pg;
}
// On a Mac whose screen is locked, Playwright's WebKit hit-tests every click to <html> ("<html> intercepts pointer
// events"), even on a page holding one button; the same runs pass while the screen is unlocked (2026-12-08 and 09).
// Rather than an hour of timeouts that look like app bugs, a WebKit run on a locked Mac stops at once. l11 has no
// such lock: run the WebKit suite there.
function screenLocked() {
  if (process.platform !== "darwin") return false;
  try { return /<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(execSync("ioreg -n Root -d1 -a", { encoding: "utf8" })); } catch { return false; }
}
export const chromium = process.env.VIC_ENGINE === "firefox" ? ff : process.env.VIC_ENGINE !== "webkit" ? cr : {
  async launch({ args, ...o } = {}) { // Chromium flags (autoplay) stop WebKit from starting
    if (screenLocked()) { console.error("WebKit cannot click while this Mac's screen is locked: unlock it, or run the WebKit tests on l11."); process.exit(2); }
    const open = [];
    return {
      async newContext(opts = {}) {
        const dir = mkdtempSync(join(tmpdir(), "vic-wk-"));
        const c = await webkit.launchPersistentContext(dir, { userAgent: ipad.userAgent, hasTouch: true, deviceScaleFactor: ipad.deviceScaleFactor, ...(process.env.VIC_NOSW ? { serviceWorkers: "block" } : {}), ...o, ...opts });
        for (const pg of c.pages()) quiet(pg); c.on("page", quiet);
        const newPage = c.newPage.bind(c); c.newPage = async () => quiet(await newPage());
        const close = c.close.bind(c); c.close = async () => { await close(); rmSync(dir, { recursive: true, force: true }); };
        open.push(c); return c;
      },
      async newPage(opts) { return (await this.newContext(opts)).newPage(); },
      async close() { for (const c of open) await c.close().catch(() => {}); },
    };
  },
};
