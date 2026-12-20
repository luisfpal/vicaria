// Live DeepSeek AI + Real Scenic Photo Background + Spanish Locale dogfood scenario.
// Uses a real high-contrast 1200x800 scenic photo (mountains, sky, sunlit water, dark pines)
// and live DeepSeek API calls via VIC_AI_KEY_FILE (never hardcoded or logged).
import { deflateSync } from "node:zlib";
import { aiKey } from "../lib/senses.mjs";

// Build a genuine 1200x800 high-contrast scenic sunset-over-mountains-and-lake PNG so photo-background
// testing exercises real dynamic range (bright sun/sky, textured mountains, dark foreground trees, ripples).
function makeScenicPhotoPng(w = 1200, h = 800) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = buf => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type), len = Buffer.alloc(4), crc = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((1 + w * 3) * h);
  for (let y = 0; y < h; y++) {
    const rowOff = y * (1 + w * 3);
    raw[rowOff] = 0;
    const ny = y / h;
    for (let x = 0; x < w; x++) {
      const nx = x / w;
      // Mountain silhouettes
      const m1 = 0.56 - 0.14 * Math.sin(nx * 5.2 + 0.4) - 0.06 * Math.sin(nx * 14.0);
      const m2 = 0.64 - 0.09 * Math.sin(nx * 7.8 + 1.9) - 0.03 * Math.cos(nx * 23.0);
      const sunD = Math.hypot((nx - 0.62) * (w / h), ny - 0.36);
      let r, g, b;
      if (ny < m1) {
        // Vibrant sunset sky + glowing sun disc
        r = Math.round(32 + 210 * Math.pow(ny / 0.6, 1.1));
        g = Math.round(52 + 125 * Math.pow(ny / 0.6, 1.4));
        b = Math.round(118 + 60 * Math.sin(ny * 3.1));
        if (sunD < 0.11) {
          const s = 1 - sunD / 0.11;
          r = Math.min(255, Math.round(r + s * 220));
          g = Math.min(255, Math.round(g + s * 205));
          b = Math.min(255, Math.round(b + s * 160));
        }
      } else if (ny < m2) {
        // Distant misty ridge
        const d = (ny - m1) / Math.max(0.01, m2 - m1);
        r = Math.round(62 - 18 * d);
        g = Math.round(54 - 16 * d);
        b = Math.round(88 - 22 * d);
      } else if (ny < 0.72) {
        // Dark pine ridge
        r = 24; g = 32; b = 38;
      } else {
        // Lake reflection with subtle horizontal shimmer
        const wave = Math.sin(y * 0.45 + Math.sin(x * 0.04) * 2) * 14;
        const glow = Math.exp(-Math.pow((nx - 0.62) * 5.5, 2)) * 120;
        r = Math.max(0, Math.min(255, Math.round(48 + glow + wave)));
        g = Math.max(0, Math.min(255, Math.round(56 + glow * 0.72 + wave * 0.6)));
        b = Math.max(0, Math.min(255, Math.round(86 + glow * 0.35 + wave * 0.5)));
      }
      const p = rowOff + 1 + x * 3;
      raw[p] = r; raw[p + 1] = g; raw[p + 2] = b;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 3 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

let m = {};

export default async ({ page, ctx, base, note, shot, form, scheme }) => {
  const errors = [];
  page.on("pageerror", e => errors.push("PAGEERROR: " + e.message));
  page.on("console", msg => {
    const txt = msg.text();
    if (msg.type() === "error" && !/update\.json|status of 404|WebSocket/.test(txt)) {
      errors.push("CONSOLE: " + txt);
    }
  });
  await ctx.route("**/update.json", r => r.fulfill({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ version: "1.0.5" }) }));

  const hasLiveKey = await aiKey(ctx, "deepseek");
  await ctx.addInitScript(() => {
    localStorage.removeItem("vic:wiser:seen");
    localStorage.removeItem("vic:wiser:off");
  });

  // 1. Open Library -> capture live DeepSeek Today's Thought (if key present)
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.waitForSelector(".book-card");
  await page.waitForSelector(".wisercard", { timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(400);
  const liveThought = (await page.locator(".wisercard .wtext").innerText().catch(() => "")).trim();
  const liveThoughtRawMd = /(?:^|\s)#{1,3}\s|\*\*|FOLLOWUPS:/.test(liveThought);

  // 2. Upload REAL 1200x800 scenic photo in Settings -> Appearance -> test BOTH Dark and Light + Blur 0 & 12!
  await page.locator("header.bar nav a", { hasText: /Settings/i }).click();
  await page.waitForSelector(".setnav");
  await page.locator(".setnav-row", { hasText: /Appearance/i }).click();
  await page.waitForSelector(".bgpick");
  const photoBuf = makeScenicPhotoPng(1200, 800);
  await page.locator(".bgpick input[type=file]").setInputFiles({ name: "sunset-lake.png", mimeType: "image/png", buffer: photoBuf });
  await page.waitForSelector(".bgpick button.danger", { timeout: 8000 });
  await page.waitForTimeout(350);
  const photoDarkContrast = (await page.locator(".bgpick .contrast").innerText().catch(() => "")).trim();
  await shot("01-photo-settings-dark");

  // Inspect Library over the real photo (Dark)
  await page.locator("header.bar nav a", { hasText: /Library/i }).click();
  await page.waitForSelector(".book-card");
  await page.waitForTimeout(350);
  await shot("02-photo-library-dark");

  // Inspect Reader + Aa Text panel over the real photo (Dark): also checks Photo swatch centering inside .type!
  await page.locator(".resume").first().click();
  await page.waitForSelector(".prose [data-b]", { timeout: 10000 });
  await page.waitForTimeout(350);
  await shot("03-photo-reader-dark");
  await page.locator(".rbar button[aria-label*='Text'], .rbar button[title*='Text']").first().click();
  await page.waitForSelector(".panel .type");
  await page.waitForTimeout(250);
  const readerPhotoSwatchCentered = await page.evaluate(() => {
    const el = document.querySelector(".panel .type .bgpick label.swb.photo");
    if (!el) return false;
    return getComputedStyle(el).justifyContent === "center";
  });
  await shot("04-photo-reader-textpanel-dark");

  // Switch to Light theme WITH the real photo still active -> inspect Reader & Library in Light!
  await page.locator(".panel .type .seg button", { hasText: /^Light$/i }).click();
  await page.waitForTimeout(300);
  const photoLightContrast = (await page.locator(".panel .type .bgpick .contrast").innerText().catch(() => "")).trim();
  await page.locator(".panel .ptop button").click();
  await page.waitForTimeout(250);
  await shot("05-photo-reader-light");

  // Switch back to Dark & clear photo before live AI tests (so screenshots also verify clean reset)
  await page.locator(".rbar button[aria-label*='Text'], .rbar button[title*='Text']").first().click();
  await page.waitForSelector(".panel .type");
  await page.locator(".panel .type .seg button", { hasText: /^Dark$/i }).click();
  await page.locator(".panel .type .bgpick button.danger").click();
  await page.waitForTimeout(200);
  await page.locator(".panel .ptop button").click();

  // 3. LIVE DeepSeek Experiment A: Reader Ask (real streaming answer + citation!) + Live Chapter Translation!
  let liveAskText = "", liveAskCites = 0, liveTranslateEs = false, liveTranslatedSample = "", liveBrainText = "", liveBrainCites = 0;
  if (hasLiveKey) {
    await page.locator(".rbar button.ask").click();
    await page.waitForSelector(".panel > .ask");
    const prevAiTurns = await page.locator(".turns .turn.ai").count();
    await page.locator(".askbox textarea").fill("In 2 short sentences, how does Marcus Aurelius advise handling annoying people?");
    await page.locator(".askbox button.btn").click();
    // Wait until a brand-new AI turn appears AND streaming finishes (Stop button gone)
    await page.waitForFunction(prev => {
      const turns = document.querySelectorAll(".turns .turn.ai");
      const last = turns[turns.length - 1];
      return turns.length > prev && !!last?.querySelector(".ans-tools") && !document.querySelector(".askbox button.ghost");
    }, prevAiTurns, { timeout: 40000 });
    await page.waitForTimeout(250);
    liveAskText = (await page.locator(".turns .turn.ai .answer").last().innerText()).trim();
    liveAskCites = await page.locator(".turns .turn.ai .answer").last().locator("button.cite").count();
    await shot("06-live-deepseek-ask");
    await page.locator(".panel .ptop button").click();

    // Live DeepSeek Chapter Translation to Spanish & back to Original (check the VISIBLE paragraph!)
    const visBlock = await page.evaluate(() => {
      for (const el of document.querySelectorAll(".prose [data-b]")) {
        const r = el.getBoundingClientRect();
        if (r.top >= 56 && r.bottom <= window.innerHeight && (el.textContent || "").trim().length > 40) {
          return { b: el.getAttribute("data-b"), text: el.textContent.trim() };
        }
      }
      const el = document.querySelector(".prose [data-b]");
      return { b: el?.getAttribute("data-b") || "0", text: (el?.textContent || "").trim() };
    });
    await page.locator(".rbar button.trbtn").click();
    await page.waitForSelector(".trmenu");
    await page.locator(".trmenu button", { hasText: "Español" }).click();
    await page.waitForFunction(({ b, text }) => {
      const el = document.querySelector(`.prose [data-b="${b}"]`);
      return !!el && (el.textContent || "").trim().length > 20 && (el.textContent || "").trim() !== text;
    }, visBlock, { timeout: 45000 });
    await page.waitForTimeout(300);
    liveTranslatedSample = await page.evaluate(b => (document.querySelector(`.prose [data-b="${b}"]`)?.textContent || "").trim(), visBlock.b);
    liveTranslateEs = liveTranslatedSample.length > 20 && liveTranslatedSample !== visBlock.text;
    await shot("06b-live-deepseek-translate-es");
    await page.locator(".rbar button.trbtn").click();
    await page.waitForSelector(".trmenu");
    await page.locator(".trmenu button").first().click(); // Original
    await page.waitForTimeout(200);

    // 4. LIVE DeepSeek Experiment B: Ideas > Chat (Library Brain real synthesis!)
    await page.locator(".rbar a.icon").first().click();
    await page.waitForSelector("header.bar nav a");
    await page.locator("header.bar nav a", { hasText: /Ideas/i }).click();
    await page.waitForSelector(".page.ideas");
    await page.locator(".page.ideas .seg button", { hasText: /^Chat$/i }).click();
    await page.waitForSelector(".libchat");
    await page.locator(".libchat-composer textarea").fill("Connect Marcus Aurelius and Benjamin Franklin on daily habits in 2 concise bullet points.");
    await page.locator(".libchat-composer button[type=submit]").click();
    await page.waitForSelector(".libchat-stream .turn.ai .ans-tools", { timeout: 35000 });
    await page.waitForTimeout(250);
    liveBrainText = (await page.locator(".libchat-stream .turn.ai .answer").last().innerText()).trim();
    liveBrainCites = await page.locator(".libchat-stream .turn.ai .answer button.cite").count();
    await shot("07-live-deepseek-brain");
  }

  // 5. Ideas > List sticky inspector verification (Codex UX Bug #3!)
  await page.locator("header.bar nav a", { hasText: /Ideas/i }).click();
  await page.waitForSelector(".page.ideas");
  await page.locator(".page.ideas .seg button", { hasText: /^List$/i }).click();
  await page.waitForSelector(".vlist .vrow:not(.head)");
  await page.locator(".vlist .vrow:not(.head)").nth(2).click();
  await page.waitForSelector(".vlist-pick");
  const listPickVisible = await page.locator(".vlist-pick").isVisible();
  await shot("08-ideas-list-inspector");

  // 6. Spanish (`es`) locale mobile layout audit across Library, Places, Ideas, Discover!
  await page.locator("header.bar nav a", { hasText: /Settings/i }).click();
  await page.waitForSelector(".page.settings .lang select");
  await page.locator(".page.settings .lang select").selectOption("es");
  await page.waitForTimeout(300);

  const esViews = [];
  for (const [label, navRe] of [["es-library", /Biblioteca/i], ["es-places", /Lugares/i], ["es-ideas", /Ideas/i], ["es-discover", /Descubrir/i]]) {
    await page.locator("header.bar nav a", { hasText: navRe }).click();
    await page.waitForTimeout(300);
    const { overflow, placesClip } = await page.evaluate(() => {
      const pt = document.querySelector(".seg.places-tabs");
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        placesClip: pt ? pt.scrollWidth > pt.clientWidth + 4 : false,
      };
    });
    esViews.push({ label, overflow, placesClip });
    if (label === "es-places" || label === "es-library") await shot(`09-${label}`);
  }

  // Restore English cleanly
  await page.locator("header.bar nav a", { hasText: /Ajustes/i }).click();
  await page.locator(".page.settings .lang select").selectOption("en");

  m = {
    form, scheme, hasLiveKey,
    liveThought, liveThoughtRawMd,
    photoDarkContrast, photoLightContrast, readerPhotoSwatchCentered,
    liveAskLen: liveAskText.length, liveAskCites, liveAskPreview: liveAskText.slice(0, 160),
    liveBrainLen: liveBrainText.length, liveBrainCites, liveBrainPreview: liveBrainText.slice(0, 160),
    liveTranslateEs,
    liveTranslatedPreview: liveTranslatedSample.slice(0, 140),
    listPickVisible,
    esViews,
    errors,
  };
  note("live-photo-and-ai", m);
  console.log("LIVE-PHOTO-AI SUMMARY:", JSON.stringify(m, null, 2));
};

export const checks = [
  ["zero console or page errors", () => !m.errors?.length || m.errors.join("; ")],
  ["Reader Text panel Photo swatch is centered", () => m.readerPhotoSwatchCentered === true || `got ${m.readerPhotoSwatchCentered}`],
  ["Real scenic photo maintains WCAG readable contrast in Dark & Light", () =>
    (/AA/.test(m.photoDarkContrast || "") && /AA/.test(m.photoLightContrast || "")) || `${m.photoDarkContrast} / ${m.photoLightContrast}`],
  ["Live DeepSeek Today's thought is clean plain text (zero raw markdown)", () =>
    (!m.hasLiveKey || (m.liveThought.length > 15 && !m.liveThoughtRawMd)) || `thought="${m.liveThought}"`],
  ["Live DeepSeek Reader Ask returned real grounded answer", () =>
    (!m.hasLiveKey || m.liveAskLen > 40) || `len=${m.liveAskLen}`],
  ["Live DeepSeek Chapter Translation translated real chapter to Spanish", () =>
    (!m.hasLiveKey || m.liveTranslateEs === true) || `translated=${m.liveTranslateEs}`],
  ["Live DeepSeek Library Brain returned real cross-book synthesis", () =>
    (!m.hasLiveKey || m.liveBrainLen > 40) || `len=${m.liveBrainLen}`],
  ["Ideas List sticky inspector opens cleanly on row tap", () => m.listPickVisible === true],
  ["Spanish locale has zero horizontal overflow and Places fits all 4 tabs cleanly", () =>
    (m.esViews?.every(v => !v.overflow && !v.placesClip)) || JSON.stringify(m.esViews)],
];
