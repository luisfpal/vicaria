// End to end: on an iPhone a link copied in another app is saved with one button, because Apple keeps web apps out of the
// share menu. A refused clipboard leaves the field, ready to paste by hand.
import { chromium } from "./engine.mjs";
const BASE = (process.argv[2] || "http://127.0.0.1:47812/vicaria/next").replace(/\/$/, "");
let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
const b = await chromium.launch();
for (const [say, clip] of [["a link", "Look https://example.com/an-essay"], ["words", "no link here"], ["refused", null]]) {
  const c = await b.newContext({ viewport: { width: 393, height: 852 }, hasTouch: true });
  await c.addInitScript(clip => { Object.defineProperty(navigator, "standalone", { get: () => true }); Object.defineProperty(navigator, "clipboard", { value: { readText: () => clip === null ? Promise.reject(new DOMException("no", "NotAllowedError")) : Promise.resolve(clip) } }); }, clip);
  const p = await c.newPage(); await p.goto(BASE + "/"); await p.getByRole("button", { name: /^Add/ }).first().click(); await p.getByRole("button", { name: "Paste link" }).click(); await p.waitForTimeout(400);
  const field = p.locator(".shelfsheet textarea"), open = await field.count();
  if (say === "a link") { const said = await p.waitForFunction(() => [...document.querySelectorAll(".toast")].map(e => e.textContent).filter(Boolean).join(" | "), null, { timeout: 8000 }).then(x => x.jsonValue(), () => ""); console.log("said:", said); if (open || !/example\.com|browser cannot read/.test(said)) fail(`the copied link is not being saved (${said})`); }
  if (say === "words" && (!open || await field.inputValue() !== clip)) fail("words that are no link are not shown to correct");
  if (say === "refused" && (!open || !await field.evaluate(e => e === document.activeElement) || !await p.getByRole("button", { name: "Save link" }).count())) fail("with the clipboard refused, the field does not wait for a paste by hand");
  await c.close();
}
await b.close(); console.log(failed ? `paste: ${failed} failure(s)` : "paste: ok"); process.exit(failed ? 1 : 0);
