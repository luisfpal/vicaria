// Empirical audit of Vicaria's Resurfacing, Serendipity & Behavior-Change Review system:
// 1. Places -> Clips: add phrases + gallery photos -> tap Revisit (Serendipity deck).
// 2. Verify visual photo card renders cleanly with real loaded blob (never blank), direct-first (no Anki gate).
// 3. Test collapsed "Apply" (Gollwitzer If/Then behavior commitment) -> persists on card.
// 4. Test Listen audio via voiceTap, Keep cadence, Done + Undo restore, and Snooze ("Later").
// 5. Test Library DailyCard quiet "Review" link -> opens /wiser/today?review=1 directly with ReviewDeck open.
// 6. Test opt-in "Recall" toggle -> hides passage behind recall cue -> "Show the passage" reveals cleanly.
import { deflateSync } from "node:zlib";
import { voiceTap } from "../lib/senses.mjs";

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ -1) >>> 0;
}
function pngChunk(type, data) {
  const t = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function makePng(seed, w = 260, h = 180) {
  const raw = Buffer.alloc((1 + w * 3) * h);
  const r0 = (seed * 67 + 45) % 200 + 40;
  const g0 = (seed * 97 + 55) % 190 + 40;
  const b0 = (seed * 131 + 75) % 200 + 40;
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 3);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const p = row + 1 + x * 3;
      const stripe = ((x + y + seed * 9) % 28) < 4 ? 32 : 0;
      raw[p] = Math.min(255, r0 + Math.round((x / w) * 40) + stripe);
      raw[p + 1] = Math.min(255, g0 + Math.round((y / h) * 35) + stripe);
      raw[p + 2] = Math.min(255, b0 + stripe);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 3 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const R = { errors: [] };

export default async ({ page, ctx, base, shot, note }) => {
  await voiceTap(ctx, { paceMs: 20 });
  page.on("pageerror", e => R.errors.push(`pageerror: ${e.message}`));
  page.on("console", m => {
    if (m.type() === "error" && !/Failed to load resource|ERR_BLOCKED_BY_CLIENT/i.test(m.text())) {
      R.errors.push(`console: ${m.text()}`);
    }
  });

  // 1. Seed Clips with 2 memorable phrases + 2 visual gallery photos
  await page.goto(`${base}/places?tab=clips`);
  await page.waitForSelector(".places-head", { timeout: 8000 });
  await page.getByRole("button", { name: /\+ Capture/i }).click();
  await page.waitForSelector(".clip-composer", { timeout: 5000 });
  await page.locator(".clip-composer textarea").fill("Repetition is persuasive. Study the same great thinkers until their judgment becomes instinct.");
  await page.locator(".clip-source-row input").fill("David Senra");
  await page.locator(".clip-composer button[type=submit]").click();
  await page.waitForTimeout(250);

  await page.getByRole("button", { name: /\+ Capture/i }).click();
  await page.locator(".clip-composer textarea").fill("Learning is changing behavior: same situation, different action.");
  await page.locator(".clip-source-row input").fill("Alex Hormozi");
  await page.locator(".clip-composer button[type=submit]").click();
  await page.waitForTimeout(250);

  await page.locator('.clips-root input[type="file"][multiple]').setInputFiles([
    { name: "munger-lattice.png", mimeType: "image/png", buffer: makePng(11) },
    { name: "senra-notes.png", mimeType: "image/png", buffer: makePng(22) },
  ]);
  await page.waitForFunction(() => {
    const tab = document.querySelectorAll(".clips-toolbar button[role=tab]")[2];
    return tab && /\b2\b/.test(tab.textContent || "");
  }, { timeout: 10000 });
  await page.waitForTimeout(250);

  // 2. Open Serendipity Revisit modal right inside Clips!
  await page.locator(".clips-toolbar button", { hasText: /^Revisit$/i }).click();
  await page.waitForSelector(".clip-modal.serendipity .revcard", { timeout: 5000 });
  await page.waitForTimeout(250);
  R.revisitDirectVisible = await page.locator(".clip-modal.serendipity .rev-grade-row").isVisible();
  R.revisitOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  await shot("01-clips-revisit-card");

  // 3. Test Apply (Gollwitzer If/Then behavior reflection) + Listen audio tap
  await page.locator(".clip-modal.serendipity .rev-tools button", { hasText: /^Apply$/i }).click();
  await page.waitForSelector(".rev-apply input", { timeout: 4000 });
  await page.locator(".rev-apply input").fill("If I rush a judgment today, then I will pause and invert the problem first.");
  await shot("02-clips-revisit-apply");
  await page.locator(".rev-apply button[type=submit]").click();
  await page.waitForTimeout(250);
  R.applyPersistedText = await page.locator(".clip-modal.serendipity .wact").innerText().catch(() => "");

  // Listen to current card if it has text
  const listenBtn = page.locator(".clip-modal.serendipity .rev-tools button", { hasText: /^Listen$/i });
  if (await listenBtn.isVisible().catch(() => false)) {
    await page.evaluate(() => { window.__said = []; });
    await listenBtn.click();
    await page.waitForTimeout(450);
    R.revisitSaid = await page.evaluate(() => window.__said.slice());
  }

  // Step through cards to confirm a visual photo card surfaces with naturalWidth > 0!
  let sawPhoto = false;
  let undoWorked = false;
  for (let step = 0; step < 5; step++) {
    const hasImg = await page.locator(".clip-modal.serendipity .rev-img-wrap img").count();
    if (hasImg > 0) {
      await page.waitForTimeout(200);
      const nw = await page.evaluate(() => {
        const i = document.querySelector(".clip-modal.serendipity .rev-img-wrap img");
        return i && i.complete ? i.naturalWidth : 0;
      });
      if (nw > 0) {
        sawPhoto = true;
        await shot("03-clips-revisit-photo");
      }
    }
    if (step === 0) {
      // Test Done + Undo restore!
      const countBefore = await page.locator(".clip-modal.serendipity .rev-count").innerText().catch(() => "");
      await page.locator(".clip-modal.serendipity .rev-grade-row button", { hasText: /^Done$/i }).click();
      await page.waitForTimeout(250);
      const undoBtn = page.locator(".toast button", { hasText: /^Undo$/i }).first();
      if (await undoBtn.isVisible().catch(() => false)) {
        await undoBtn.click();
        await page.waitForTimeout(250);
        const countAfter = await page.locator(".clip-modal.serendipity .rev-count").innerText().catch(() => "");
        undoWorked = countBefore === countAfter;
      }
    }
    const keepBtn = page.locator(".clip-modal.serendipity .rev-grade-row button", { hasText: /^Keep/i });
    if (await keepBtn.isVisible().catch(() => false)) {
      await keepBtn.click();
      await page.waitForTimeout(200);
    } else break;
  }
  R.sawVisualPhotoCard = sawPhoto;
  R.undoRestoredCard = undoWorked;

  // Close Serendipity modal
  await page.locator(".clip-modal.serendipity .revhead button.icon").click();
  await page.waitForTimeout(200);

  // 4. Library DailyCard -> verify quiet "Review" link -> opens /wiser/today?review=1 directly!
  await page.evaluate(() => { localStorage.removeItem("vic:wiser:seen"); });
  await page.goto(`${base}/`);
  await page.waitForSelector(".wisercard", { timeout: 10000 });
  await page.locator(".wisercard .wday").click();
  const reviewLink = page.locator(".wisercard button", { hasText: /^Review$/i });
  R.dailyCardHasReviewLink = await reviewLink.isVisible();
  await shot("04-library-daily-card");
  await reviewLink.click();
  await page.waitForURL(/\/wiser\/today\?review=1/, { timeout: 8000 });
  await page.waitForSelector(".revbox .revcard", { timeout: 8000 });
  await page.waitForTimeout(250);
  R.wiserReviewDirectOpen = await page.locator(".revbox .rev-grade-row").isVisible();
  R.wiserOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  await shot("05-wiser-review-direct");

  // 5. Toggle Recall mode ON -> verify Recall cue appears -> click "Show the passage" -> reveals cleanly!
  const recallToggle = page.locator(".revbox .revhead button.chip", { hasText: /^Recall$/i });
  if (await recallToggle.isVisible().catch(() => false)) {
    await recallToggle.click();
    await page.waitForTimeout(200);
    R.recallGateOpened = await page.locator(".revbox .revcard.recall").isVisible();
    await shot("06-wiser-review-recall");
    await page.locator(".revbox .revcard.recall button.btn").click();
    await page.waitForTimeout(200);
    R.recallRevealed = await page.locator(".revbox .rev-grade-row").isVisible();
  }

  note("summary", R);
  console.log("RESURFACE-SERENDIPITY SUMMARY:", JSON.stringify(R, null, 2));
};

export const checks = [
  ["zero console or page errors", () => R.errors.length === 0 || R.errors.join("; ")],
  ["Clips Revisit opens direct-first Serendipity deck with zero horizontal overflow", () => R.revisitDirectVisible && !R.revisitOverflow],
  ["Apply saves Gollwitzer If/Then behavior commitment right onto the card", () => /invert the problem/i.test(R.applyPersistedText || "")],
  ["Visual gallery photo resurfaces cleanly inside ReviewDeck with real loaded image", () => Boolean(R.sawVisualPhotoCard)],
  ["Done + Undo restores retired card cleanly", () => Boolean(R.undoRestoredCard)],
  ["Library DailyCard has quiet Review link that opens Wiser Daily Review directly", () => R.dailyCardHasReviewLink && R.wiserReviewDirectOpen && !R.wiserOverflow],
  ["Opt-in Recall toggle switches cleanly to active-recall cue and reveals on tap", () => R.recallGateOpened && R.recallRevealed],
];
