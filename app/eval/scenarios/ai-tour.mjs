// Every AI feature once, live (needs VIC_AI_KEY_FILE; a few cents on DeepSeek): the chapter card, Ask (Explain) and
// Keep the lesson, a Wiser lesson, AI link suggestions in Ideas, and a book podcast. For each: seconds to the result
// and the result itself (ai-tour.json), to be read and judged. Seeded profile, desktop.
import { aiKey, seededBook, voiceTap } from "../lib/senses.mjs";

const out = {};
const timed = async (name, f) => { const t0 = Date.now(); try { out[name] = { ...(await f()), s: +((Date.now() - t0) / 1000).toFixed(1) }; } catch (e) { out[name] = { error: String(e.message).split("\n")[0].slice(0, 200), s: +((Date.now() - t0) / 1000).toFixed(1) }; } };
const idle = async (page, sel, max = 180) => { for (let i = 0; i < max * 2; i++) { await page.waitForTimeout(500); if (i > 4 && !(await page.evaluate(() => [...document.querySelectorAll("button")].some(b => /^(Stop|Making|Writing|Generating)/.test(b.textContent.trim()) || b.getAttribute("aria-busy") === "true")))) break; } };
export default async ({ page, ctx, base, shot, note }) => {
  if (!await aiKey(ctx)) throw new Error("set VIC_AI_KEY_FILE");
  await voiceTap(ctx);
  const book = seededBook("Meditations");
  const openAsk = async () => { await page.goto(`${base}/book/${book}`); await page.locator("[data-b]").first().waitFor(); await page.waitForTimeout(500); await page.locator("button.icon.ask").click(); await page.waitForTimeout(700); };
  await timed("chapterCard", async () => {
    await openAsk(); await page.locator(".panel").getByRole("button", { name: "Options", exact: true }).click(); await page.getByRole("radio", { name: "Chapter card" }).click();
    await page.getByRole("button", { name: "Make the card" }).click();
    await page.locator(".panel .card, .panel .chcard, .panel article").first().waitFor({ timeout: 180000 }).catch(() => {});
    await idle(page); await shot("card");
    return { text: (await page.locator(".panel").innerText()).slice(0, 3000) };
  });
  await timed("askExplain", async () => {
    await openAsk(); await page.getByRole("button", { name: "Clear" }).click().catch(() => {});
    await page.getByRole("radio", { name: "Explain" }).click();
    await page.getByRole("textbox", { name: "Question" }).fill("What does Marcus Aurelius say about death, and why does it matter for how to live?");
    await page.getByRole("button", { name: "Ask", exact: true }).last().click(); await idle(page);
    return { text: await page.evaluate(() => [...document.querySelectorAll(".panel .turn.ai")].pop()?.innerText || "") };
  });
  await timed("keepLesson", async () => {
    await page.getByRole("button", { name: "Keep the lesson" }).click();
    await page.locator(".distill-card").waitFor({ timeout: 90000 });
    return { text: await page.locator(".distill-card").innerText() };
  });
  await timed("wiserLesson", async () => {
    await page.goto(base + "/wiser/lessons"); await page.waitForTimeout(1200);
    await page.getByRole("button", { name: "Write a lesson" }).click();
    await page.waitForURL(/\/wiser\/b-|\/wiser\/l/, { timeout: 120000 }).catch(() => {});
    await page.locator(".lessonbody").waitFor({ timeout: 120000 }); await shot("lesson");
    return { text: (await page.locator(".lessonbody").innerText()).slice(0, 3000) };
  });
  await timed("ideasLinks", async () => {
    await page.goto(base + "/ideas"); await page.waitForTimeout(800); await page.getByRole("tab", { name: "Graph" }).click(); await page.waitForTimeout(1500);
    await page.getByRole("button", { name: "Suggest links with AI" }).click(); await idle(page, 120); await page.waitForTimeout(1500); await shot("links");
    return { text: (await page.locator("main").innerText()).slice(0, 2500) };
  });
  await timed("podcast", async () => {
    await openAsk(); await page.locator(".panel").getByRole("button", { name: "Options", exact: true }).click(); await page.getByRole("radio", { name: "Book podcast" }).click();
    await page.getByRole("button", { name: /Up to 3 min/ }).click().catch(() => {});
    await page.getByRole("button", { name: /Make book podcast/ }).click();
    for (let i = 0; i < 360; i++) { await page.waitForTimeout(1000); if (/Play|Reproducir|measured|min est/.test(await page.locator(".panel").innerText())) break; }
    await shot("podcast");
    return { text: (await page.locator(".panel").innerText()).slice(0, 2500) };
  });
  note("ai-tour", out);
  for (const [k, v] of Object.entries(out)) console.log(`\n## ${k} (${v.s} s)${v.error ? " ERROR " + v.error : ""}\n${(v.text || "").slice(0, 1600)}`);
};
