// Build the profile eval runs start from: the demo library of e2e/demo-seed.mjs (29 Standard Ebooks with a few
// weeks of a reader's highlights, notes, bookmarks, conversations, chapter cards, thoughts and lessons), plus the
// essays Discover offers, saved through the Discover screen the way the installed app saves them.
//   node eval/seed.mjs [--base <url>] [--no-essays]
// Output: eval/out/profiles/seeded (replaced) and eval/out/profiles/seeded.json (what was saved, what failed).
import { chromium } from "playwright";
import { rmSync, mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { seedDemo, fetchBooks } from "../e2e/demo-seed.mjs";
import { nativeNetwork } from "./lib/senses.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2), i = args.indexOf("--base");
const base = i >= 0 ? args[i + 1] : (process.env.VIC_BASE_URL || "http://127.0.0.1:47812/vicaria/next");
const epubs = join(HERE, "out/epubs"), profile = join(HERE, "out/profiles/seeded");
await fetchBooks(epubs);
rmSync(profile, { recursive: true, force: true }); mkdirSync(profile, { recursive: true });
const ctx = await chromium.launchPersistentContext(profile, { viewport: { width: 1280, height: 800 }, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const report = { essays: [] };
try {
  const { page } = await seedDemo(ctx, { base, epubDir: epubs });
  if (!args.includes("--no-essays")) {
    await nativeNetwork(ctx, ["paulgraham.com", "blog.samaltman.com", "fs.blog", "www.cs.virginia.edu", "nav.al", "andymatuschak.org", "emersoncentral.com",
      "waitbutwhy.com", "kk.org", "calteches.library.caltech.edu", "www.w3.org", "www.cs.utexas.edu", "www.orwellfoundation.com"]);
    await page.goto(base + "/discover"); await page.waitForTimeout(1500);
    const n = await page.locator(".artcard button.chip").count();
    for (let k = 0; k < n; k++) {
      await page.goto(base + "/discover"); await page.waitForTimeout(1000);
      const chip = page.locator(".artcard button.chip").nth(k), title = (await chip.innerText()).trim();
      const before = await page.evaluate(() => document.querySelectorAll(".toast").length);
      await chip.click();
      await page.waitForFunction(() => !document.querySelector(".artcard button.chip[disabled]"), null, { timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(1200);
      const toasts = (await page.locator(".toast span").allInnerTexts()).join(" | ");
      report.essays.push({ title, toast: toasts, before });
      console.log(`essay ${title}: ${toasts || "saved (no message)"}`);
      await page.locator(".toast .x").evaluateAll(xs => xs.forEach(x => x.click()));
    }
  }
  await page.goto(base + "/"); await page.waitForTimeout(1500);
  report.library = await page.locator("a.book-card").evaluateAll(as => as.map(a => ({ id: a.getAttribute("href").split("/").pop(), text: a.innerText.replace(/\s+/g, " ").trim().slice(0, 100) })));
  console.log(`library: ${report.library.length} items`);
} finally { await ctx.close(); }
writeFileSync(join(HERE, "out/profiles/seeded.json"), JSON.stringify(report, null, 1));
