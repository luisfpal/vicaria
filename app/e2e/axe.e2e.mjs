// Accessibility: axe-core on every screen, light and dark, desktop and phone. Serious and critical findings fail.
import { chromium, tool } from "./engine.mjs";
import { createRequire } from "node:module";
const axeSrc = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
const b = await chromium.launch(); let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
for (const [label, viewport] of [["desktop", { width: 1280, height: 860 }], ["phone", { width: 390, height: 844 }]]) {
  for (const scheme of ["light", "dark"]) {
    const ctx = await b.newContext({ viewport, colorScheme: scheme }); const p = await ctx.newPage();
    await p.goto(BASE + "/");
    await p.locator('.lib-tools input[type="file"]').setInputFiles("public/classics/meditations.epub");
    await p.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 30000 });
    const id = p.url().match(/\/book\/([0-9a-f]{16})/)?.[1];
    for (const path of ["/", "/ideas", "/places", "/discover", "/settings", "/privacy", `/book/${id}`, "/book/0000000000000000", "/nope"]) {
      await p.goto(BASE + path); await p.waitForTimeout(path.startsWith("/book/" + id) ? 1500 : 700);
      if (path === "/ideas") await p.waitForTimeout(500);
      await p.addScriptTag({ path: axeSrc });
      const r = await p.evaluate(() => axe.run(document, { resultTypes: ["violations"] }));
      for (const v of r.violations.filter(v => v.impact === "serious" || v.impact === "critical"))
        fail(`${label} ${scheme} ${path}: ${v.id} (${v.impact}) ${v.nodes.slice(0, 3).map(n => n.target.join(" ")).join(" | ")}`);
    }
    // the reader's panels, its menu, the player with its ruler and its sheet, and an item's menu in the library
    const look = async name => {
      await p.waitForTimeout(600); await p.addScriptTag({ path: axeSrc }).catch(() => {});
      const r = await p.evaluate(() => axe.run(document, { resultTypes: ["violations"] }));
      for (const v of r.violations.filter(v => v.impact === "serious" || v.impact === "critical")) fail(`${label} ${scheme} ${name}: ${v.id} ${v.nodes.slice(0, 3).map(n => n.target.join(" ")).join(" | ")}`);
    };
    const step = async (name, go) => { try { await go(); await look(name); } catch (e) { fail(`${label} ${scheme} ${name}: ${String(e).split("\n")[0]}`); } };
    const book = async () => { await p.goto(BASE + `/book/${id}`); await p.locator(".prose [data-b]").first().waitFor(); await p.waitForTimeout(500); };
    p.setDefaultTimeout(8000);
    for (const name of ["Contents", "Search in this book", "Marks", "Text settings"]) { await book(); await step(name, () => tool(p, name)); }
    await book(); await step("Ask", () => p.getByRole("button", { name: /^ask/i }).first().click());
    await book(); await step("the reader's menu", () => p.locator(".rbar > button").last().click());
    await book(); await step("the player", async () => { await p.getByRole("button", { name: "Listen", exact: true }).click(); await p.locator(".player.full").waitFor(); });
    await step("the ruler", () => p.locator(".pl-rate").click());
    await step("the player's sheet", async () => { await p.keyboard.press("Escape"); await p.locator("button.pl-more").click(); });
    await p.goto(BASE + "/"); await step("an item's menu", () => p.locator(".card-more").first().click());
    // the graph view of Ideas and the reader's menus
    await p.goto(BASE + "/ideas"); const g = p.getByRole("tab", { name: /graph/i });
    if (await g.count()) { await g.first().click(); await p.waitForTimeout(1500); await p.addScriptTag({ path: axeSrc }).catch(() => {});
      const r = await p.evaluate(() => axe.run(document, { resultTypes: ["violations"] }));
      for (const v of r.violations.filter(v => v.impact === "serious" || v.impact === "critical")) fail(`${label} ${scheme} ideas graph: ${v.id} ${v.nodes.slice(0, 3).map(n => n.target.join(" ")).join(" | ")}`); }
    await ctx.close();
  }
}
await b.close();
console.log(failed ? `${failed} FAILED` : "axe e2e passed"); process.exit(failed ? 1 : 0);
