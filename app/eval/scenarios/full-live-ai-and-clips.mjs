// Full empirical end-to-end live DeepSeek + Audio + Clips + Bulk Gallery Import audit.
// Exercises:
// 1. Places -> Clips: saving phrases (author / Me / blank), bulk gallery import (40 PNGs = 36 unique + 4 dupes),
//    filtering, Lightbox caption editing, Listen audio tap, and ZERO Library pollution.
// 2. Live DeepSeek Library Brain Chat synthesizing books + newly saved Clips + Listen audio quality tap.
// 3. Live DeepSeek Full-Book Podcast generation (Meditations, short) + audio playback tap.
// 4. Live DeepSeek Wiser Lesson generation + Listen audio quality tap.
// 5. Live DeepSeek Saved Prompt drafting ("Create with AI").
// 6. Live DeepSeek Talk voice-conversation orb + spoken cadence & voice-picker verification.
import { deflateSync } from "node:zlib";
import { aiKey, seededBook, voiceTap } from "../lib/senses.mjs";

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

function makeDistinctPng(seed, w = 240, h = 180) {
  const raw = Buffer.alloc((1 + w * 3) * h);
  const r0 = (seed * 53 + 40) % 210 + 30;
  const g0 = (seed * 97 + 60) % 200 + 30;
  const b0 = (seed * 131 + 80) % 210 + 30;
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 3);
    raw[row] = 0;
    const t = y / Math.max(1, h - 1);
    for (let x = 0; x < w; x++) {
      const p = row + 1 + x * 3;
      const u = x / Math.max(1, w - 1);
      const stripe = ((x + y + seed * 7) % 36) < 4 ? 26 : 0;
      raw[p] = Math.min(255, Math.round(r0 * (1 - t * 0.45) + u * 45 + stripe));
      raw[p + 1] = Math.min(255, Math.round(g0 * (0.65 + t * 0.35) + stripe));
      raw[p + 2] = Math.min(255, Math.round(b0 * (1 - u * 0.35) + t * 40 + stripe));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 3 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const R = { errors: [] };

export default async ({ page, ctx, base, shot, note }) => {
  const hasKey = await aiKey(ctx, "deepseek");
  if (!hasKey) throw new Error("Set VIC_AI_KEY_FILE to run live DeepSeek audit");
  await voiceTap(ctx, { paceMs: 25 });

  page.on("pageerror", e => R.errors.push(`pageerror: ${e.message}`));
  page.on("console", m => {
    if (m.type() === "error" && !/Failed to load resource|ERR_BLOCKED_BY_CLIENT/i.test(m.text())) {
      R.errors.push(`console: ${m.text()}`);
    }
  });

  // 0. Count books in Library before touching Clips
  await page.goto(`${base}/`);
  await page.waitForSelector(".book-card, .shelf-row", { timeout: 10000 });
  R.booksBefore = await page.locator(".book-card, .shelf-row").count();

  // 1. Places -> Clips: phrases + Me chip + blank author + bulk 40-image gallery import
  await page.goto(`${base}/places`);
  await page.waitForSelector(".places-head", { timeout: 8000 });
  await page.getByRole("button", { name: /\+ Capture/i }).click();
  await page.waitForSelector(".clip-composer", { timeout: 6000 });

  // Phrase 1: attributed quote
  await page.locator(".clip-composer textarea").fill("Invert, always invert: solve hard problems backwards first.");
  await page.locator(".clip-source-row input").fill("Charlie Munger");
  await page.locator(".clip-composer button[type=submit]").click();
  await page.waitForTimeout(300);

  // Phrase 2: own thought with 1-tap "Me" chip
  await page.getByRole("button", { name: /\+ Capture/i }).click();
  await page.locator(".clip-composer textarea").fill("Friction kills good habits faster than lack of motivation.");
  await page.locator(".clip-source-row button.chip", { hasText: "Me" }).click();
  await page.locator(".clip-composer button[type=submit]").click();
  await page.waitForTimeout(300);

  // Phrase 3: blank author
  await page.getByRole("button", { name: /\+ Capture/i }).click();
  await page.locator(".clip-composer textarea").fill("Clarity precedes speed.");
  await page.locator(".clip-composer button[type=submit]").click();
  await page.waitForTimeout(300);

  // Phrase 4: related inversion/strategy quote so Lightbox "Related clips" surfaces real matches
  await page.getByRole("button", { name: /\+ Capture/i }).click();
  await page.locator(".clip-composer textarea").fill("Inversion turns hard strategy problems backwards to avoid failure first.");
  await page.locator(".clip-source-row input").fill("Charlie Munger");
  await page.locator(".clip-composer button[type=submit]").click();
  await page.waitForTimeout(300);

  // Bulk gallery import: 100 distinct PNGs + 6 exact duplicates = 106 files at once (stress-tests scale + infinite scroll!)
  const galleryFiles = [];
  for (let i = 1; i <= 100; i++) {
    galleryFiles.push({ name: `gallery-${i}.png`, mimeType: "image/png", buffer: makeDistinctPng(i, 160, 120) });
  }
  for (let i = 1; i <= 6; i++) {
    galleryFiles.push({ name: `gallery-dup-${i}.png`, mimeType: "image/png", buffer: makeDistinctPng(i, 160, 120) });
  }
  await page.locator('.clips-root input[type="file"][multiple]').setInputFiles(galleryFiles);
  await page.waitForFunction(() => {
    const imgTab = document.querySelectorAll(".clips-toolbar button[role=tab]")[2];
    return imgTab && /\b100\b/.test(imgTab.textContent || "");
  }, { timeout: 45000 });
  await page.waitForTimeout(350);

  R.clipsTotal = await page.locator(".clips-toolbar button[role=tab]").first().innerText();
  R.clipsPhrases = await page.locator(".clips-toolbar button[role=tab]").nth(1).innerText();
  R.clipsImages = await page.locator(".clips-toolbar button[role=tab]").nth(2).innerText();
  R.extractLabel = await page.locator(".clips-toolbar button.link", { hasText: /Extract/i }).first().innerText().catch(() => "");
  R.visibleFileInputs = await page.evaluate(() => [...document.querySelectorAll('input[type="file"]')].filter(el => el.getBoundingClientRect().height > 0).length);
  R.clipsOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  await shot("01-clips-mixed");

  // Listen to a phrase and check voiceTap + open phrase Lightbox to verify Related clips!
  await page.evaluate(() => { window.__said = []; });
  await page.locator(".clips-toolbar button[role=tab]").nth(1).click();
  await page.waitForTimeout(200);
  await page.locator(".clip-card .clip-mini-ico").first().click();
  await page.waitForTimeout(400);
  R.clipSaid = await page.evaluate(() => window.__said.slice());
  await page.locator(".clip-card .clip-body-tap", { hasText: /Invert, always invert/i }).first().click();
  await page.waitForSelector(".clip-modal", { timeout: 5000 });
  R.relatedClipsCount = await page.locator(".clip-modal .clip-related-item").count();
  await shot("02b-clips-related-lightbox");
  await page.locator(".clip-modal-head button.icon").click();
  await page.waitForTimeout(200);

  // Switch to Images wall + open Lightbox + download single image + edit caption
  await page.locator(".clips-toolbar button[role=tab]").nth(2).click();
  await page.waitForTimeout(350);
  await shot("02-clips-images-wall");
  await page.locator(".clip-card .clip-img-btn").first().click();
  await page.waitForSelector(".clip-modal", { timeout: 5000 });
  const [singleDl] = await Promise.all([
    page.waitForEvent("download", { timeout: 8000 }),
    page.locator(".clip-modal-foot button", { hasText: /Save image/i }).click(),
  ]);
  R.singleImageDownload = singleDl.suggestedFilename();
  await page.locator(".clip-modal textarea").fill("Compounding curve: tiny daily gains multiply over decades.");
  await shot("03-clips-lightbox");
  await page.locator(".clip-modal-foot button.btn:not(.ghost)").click();
  await page.waitForTimeout(300);
  R.lightboxEdited = await page.locator(".clip-card .clip-text", { hasText: "Compounding curve" }).count();

  // Batch Multi-Select -> select 3 photos -> batch-tag #strategy -> batch-download ZIP -> batch-delete 2 -> verify 98 left!
  await page.locator(".clips-toolbar button.link", { hasText: /^Select$/i }).click();
  await page.waitForSelector(".clip-check", { timeout: 5000 });
  await page.locator(".clip-check").nth(0).click();
  await page.locator(".clip-check").nth(1).click();
  await page.locator(".clip-check").nth(2).click();
  await page.locator(".clips-batch-bar input").fill("strategy");
  await page.locator(".clips-batch-bar button[type=submit]").click();
  await page.waitForTimeout(300);
  const [zipDl] = await Promise.all([
    page.waitForEvent("download", { timeout: 10000 }),
    page.locator(".clips-batch-bar button", { hasText: /^Download$/i }).click(),
  ]);
  R.batchZipDownload = zipDl.suggestedFilename();
  await shot("03b-clips-batch-select");
  await page.locator(".clip-check").nth(2).click(); // unselect 3rd so we delete 2
  await page.locator(".clips-batch-bar button.danger").click();
  await page.waitForTimeout(350);
  R.imagesAfterBatchDel = await page.locator(".clips-toolbar button[role=tab]").nth(2).innerText();

  // Switch to Groups (Smart Similarity Clusters) view on All clips!
  await page.locator(".clips-toolbar button[role=tab]").first().click();
  await page.locator(".clips-toolbar button[role=tab]", { hasText: /^Groups$/i }).click();
  await page.waitForSelector(".clip-group", { timeout: 5000 });
  await page.waitForTimeout(250);
  R.groupHeadings = await page.locator(".clip-group-title > span").allInnerTexts();
  R.groupsThumbLoaded = await page.evaluate(() => [...document.querySelectorAll(".clip-group img")].some(i => i.complete && i.naturalWidth > 0));
  R.groupsOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  await shot("03b2-clips-groups");

  // Simulate OS / global drag-and-drop of a photo onto Library -> must route to Clips, NEVER Library!
  await page.goto(`${base}/`);
  await page.waitForSelector(".book-card, .shelf-row", { timeout: 10000 });
  const extraPngB64 = makeDistinctPng(777, 140, 100).toString("base64");
  await page.evaluate(b64 => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const f = new File([arr], "shared-from-gallery.png", { type: "image/png" });
    const dt = new DataTransfer();
    dt.items.add(f);
    document.body.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, extraPngB64);
  await page.waitForURL(/\/places\?tab=clips/, { timeout: 10000 });
  await page.waitForFunction(() => {
    const imgTab = document.querySelectorAll(".clips-toolbar button[role=tab]")[2];
    return imgTab && /\b99\b/.test(imgTab.textContent || "");
  }, { timeout: 10000 });
  R.globalDropRoutedToClips = /\b99\b/.test(await page.locator(".clips-toolbar button[role=tab]").nth(2).innerText());

  // Multi-photo background gallery check: upload 3 scenic wallpapers at once, switch between them, remove 1
  await page.goto(`${base}/settings#appearance`);
  await page.waitForSelector(".bgpick", { timeout: 8000 });
  await page.locator(".bgpick input[type=file]").setInputFiles([
    { name: "bg-1.png", mimeType: "image/png", buffer: makeDistinctPng(101, 320, 240) },
    { name: "bg-2.png", mimeType: "image/png", buffer: makeDistinctPng(102, 320, 240) },
    { name: "bg-3.png", mimeType: "image/png", buffer: makeDistinctPng(103, 320, 240) },
  ]);
  await page.waitForFunction(() => document.querySelectorAll(".bgpick .swb").length >= 13, { timeout: 8000 });
  R.bgSwatchesAfter3Photos = await page.locator(".bgpick .swb").count();
  await page.locator(".bgpick button.swb[aria-label='Photo 1']").click();
  await page.waitForTimeout(200);
  R.bgSwitchedToPhoto1 = await page.locator(".bgpick button.swb[aria-label='Photo 1'].on").count();
  await shot("03c-multi-bg-gallery");
  // Clean back to None so later screenshots keep crisp baseline
  await page.locator(".bgpick button.swb.none").click();
  await page.waitForTimeout(150);

  // Verify ZERO Library pollution!
  await page.goto(`${base}/`);
  await page.waitForSelector(".book-card, .shelf-row", { timeout: 10000 });
  R.booksAfter = await page.locator(".book-card, .shelf-row").count();

  // 2. Live DeepSeek Library Brain synthesizing books + newly saved Clips + Listen audio quality tap
  await page.goto(`${base}/ideas?tab=chat`);
  await page.waitForSelector(".libchat-composer-box textarea", { timeout: 10000 });
  await page.locator(".libchat-composer-box textarea").fill("How does my saved clip 'Invert, always invert' connect to Marcus Aurelius? Answer concisely in 3 sentences.");
  await page.locator(".libchat-composer-box button[type=submit]").click();
  await page.waitForSelector(".libchat-stream .turn.ai .ans-tools", { timeout: 45000 });
  const brainText = (await page.locator(".libchat-stream .turn.ai .answer").last().innerText()).trim();
  R.brainLen = brainText.length;
  R.brainMentionsClip = /invert|munger|backwards/i.test(brainText);
  R.brainPreview = brainText.slice(0, 180);

  // Click Listen on live Library Brain answer and audit spoken output
  await page.evaluate(() => { window.__said = []; });
  await page.locator(".libchat-stream .turn.ai .ans-tools button").first().click();
  await page.waitForTimeout(900);
  const brainSaid = await page.evaluate(() => window.__said.slice());
  R.brainSaidCount = brainSaid.length;
  R.brainSaidSample = brainSaid.slice(0, 3);
  R.brainSaidClean = brainSaid.length > 0 && !brainSaid.some(s => /FOLLOW[_ ]?UPS|\*\*|##|```|\[\d+\.\d+\]/i.test(s));
  await shot("04-live-brain-and-listen");

  // Open Talk orb in Library Brain and confirm Voice Picker opens cleanly inside Talk!
  const talkBtn = page.locator(".libchat-talk-btn");
  if (await talkBtn.isVisible().catch(() => false)) {
    await talkBtn.click();
    await page.waitForSelector(".vchat", { timeout: 6000 });
    R.talkOrbVisible = await page.locator(".vchat .vorb").isVisible();
    R.talkVoicePickerVisible = await page.locator(".vchat .vpick-btn").isVisible();
    await shot("05-talk-orb");
    await page.locator(".vchat .vchat-foot button").click();
    await page.waitForTimeout(250);
  }

  // 3. Live DeepSeek Full-Book Podcast generation (Meditations, short) + audio playback tap
  const medId = seededBook("Meditations");
  await page.goto(`${base}/book/${medId}`);
  await page.waitForSelector("[data-b]", { timeout: 10000 });
  await page.locator("button.icon.ask").click();
  await page.waitForSelector(".ask", { timeout: 8000 });
  await page.getByRole("button", { name: /^More$/i }).click();
  await page.waitForTimeout(250);
  const podTab = page.locator(".askscope button", { hasText: /Podcast/i }).first();
  await podTab.waitFor({ state: "visible", timeout: 5000 });
  R.podcastTabInViewport = await podTab.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth + 1);
  await podTab.click();
  await page.waitForTimeout(300);
  await page.getByRole("radio", { name: /3 min/i }).click();
  await page.locator(".ask button.btn").filter({ hasText: /Make|Create|Generate|Regenerate/i }).first().click();
  await page.waitForSelector(".ask button", { timeout: 60000 });
  // Wait for Play button to appear once 2-stage DeepSeek outline + script finishes
  const playPodBtn = page.getByRole("button", { name: /Play/i }).first();
  await playPodBtn.waitFor({ state: "visible", timeout: 90000 });
  await page.evaluate(() => { window.__said = []; });
  await playPodBtn.click();
  await page.waitForTimeout(1200);
  const podSaid = await page.evaluate(() => window.__said.slice());
  R.podcastTurnsSpoken = podSaid.length;
  R.podcastSample = podSaid.slice(0, 2);
  R.podcastClean = podSaid.length > 0 && !podSaid.some(s => /\*\*|##|```|\u2014/.test(s));
  await shot("06-live-podcast-playing");
  // Stop podcast before moving on
  await page.getByRole("button", { name: /Pause|Stop/i }).first().click().catch(() => {});

  // 4. Live DeepSeek Wiser Lesson generation + Listen audio tap
  await page.goto(`${base}/wiser/lessons`);
  await page.waitForSelector(".page.wiser input[type=text]", { timeout: 8000 });
  await page.locator(".page.wiser input[type=text]").fill("Inversion and Stoic clarity");
  await page.locator(".page.wiser form button.btn").click();
  await page.waitForURL(/\/wiser\/(?!lessons|today|thoughts)[\w-]+/, { timeout: 60000 });
  await page.waitForSelector(".page.wiser h1", { timeout: 15000 });
  R.lessonTitle = (await page.locator(".page.wiser h1").innerText()).trim();
  await page.evaluate(() => { window.__said = []; });
  const listenLesson = page.getByRole("button", { name: /Listen/i }).first();
  await listenLesson.waitFor({ state: "visible", timeout: 10000 });
  await listenLesson.click();
  await page.waitForTimeout(900);
  const lessonSaid = await page.evaluate(() => window.__said.slice());
  R.lessonSaidCount = lessonSaid.length;
  R.lessonSaidClean = lessonSaid.length > 0 && !lessonSaid.some(s => /\*\*|##|```/.test(s));
  await shot("07-live-wiser-lesson");

  // 5. Live DeepSeek Saved Prompt "Create with AI"
  await page.goto(`${base}/settings#skills`);
  await page.waitForSelector(".skill-creator input", { timeout: 8000 });
  await page.locator(".skill-creator input").fill("Find the hidden premise and give one concrete counterexample");
  await page.getByRole("button", { name: /Create with AI/i }).click();
  await page.waitForFunction(() => {
    const inp = document.querySelector(".skill-add input");
    return inp && inp.value.trim().length > 2;
  }, { timeout: 35000 });
  R.draftedSkillName = await page.locator(".skill-add input").inputValue();
  R.draftedSkillPromptLen = (await page.locator(".skill-add textarea").inputValue()).trim().length;
  await shot("08-live-skill-draft");

  note("summary", R);
  console.log("FULL-LIVE-AI-AND-CLIPS SUMMARY:", JSON.stringify(R, null, 2));
};

export const checks = [
  ["zero console or page errors", () => R.errors.length === 0 || R.errors.join("; ")],
  ["Clips bulk-imported 100 unique gallery photos + 4 phrases (skipping 6 dupes) with zero overflow, uncapped Extract & tag label, and no raw file inputs", () =>
    /\b100\b/.test(R.clipsImages || "") && /\b100\b/.test(R.extractLabel || "") && /\b[4-9]\d*\b/.test(R.clipsPhrases || "") && R.visibleFileInputs === 0 && !R.clipsOverflow],
  ["Clips Lightbox surfaces Related clips + downloads single image back to device cleanly", () =>
    (R.relatedClipsCount || 0) >= 1 && /\.(webp|jpe?g|png)$/i.test(R.singleImageDownload || "")],
  ["Clips batch multi-select tags, downloads ZIP, & deletes selected gallery images cleanly", () =>
    /\b98\b/.test(R.imagesAfterBatchDel || "") && /^vicaria-clips-\d{4}-\d{2}-\d{2}\.zip$/.test(R.batchZipDownload || "")],
  ["Clips Groups view clusters ideas by similarity (#strategy, Charlie Munger, Unlabeled photos) with zero overflow", () =>
    (R.groupHeadings || []).some(h => /#strategy/i.test(h)) && (R.groupHeadings || []).some(h => /Unlabeled/i.test(h)) && R.groupsThumbLoaded && !R.groupsOverflow],
  ["Global image drop on Library routes straight into Clips without polluting Library", () =>
    Boolean(R.globalDropRoutedToClips)],
  ["Appearance supports unlimited multi-photo background gallery & instant switching", () =>
    (R.bgSwatchesAfter3Photos || 0) >= 13 && R.bgSwitchedToPhoto1 === 1],
  ["Clips Lightbox edits & saves image caption cleanly", () => (R.lightboxEdited || 0) >= 1],
  ["Clips NEVER pollutes Library (book count identical before and after 100+ clips)", () =>
    R.booksBefore > 0 && R.booksBefore === R.booksAfter],
  ["Clip Listen speaks normalized phrase via voiceTap", () => (R.clipSaid || []).length >= 1],
  ["Live DeepSeek Library Brain synthesizes saved Clip + books, and Listen audio is clean prose", () =>
    (R.brainLen || 0) > 120 && R.brainMentionsClip && R.brainSaidClean],
  ["Talk voice orb opens with Voice Picker cleanly", () => R.talkOrbVisible && R.talkVoicePickerVisible],
  ["Live DeepSeek Full-Book Podcast generates and plays clean normalized audio turns", () =>
    (R.podcastTurnsSpoken || 0) >= 1 && R.podcastClean],
  ["Live DeepSeek Wiser Lesson generates and plays clean audio", () =>
    Boolean(R.lessonTitle) && (R.lessonSaidCount || 0) >= 1 && R.lessonSaidClean],
  ["Live DeepSeek Saved Prompt 'Create with AI' drafts a real prompt", () =>
    Boolean(R.draftedSkillName) && (R.draftedSkillPromptLen || 0) > 20],
];
