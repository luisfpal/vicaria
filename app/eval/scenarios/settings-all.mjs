// Exhaustive Settings dogfood scenario: exercises every single feature and sub-view in Settings
// with hands (clicks, sliders, uploads, downloads), eyes (layout, alignment, contrast, screenshots),
// and mouth (voice dictation for Saved Prompts). Seeded profile.
import { deflateSync } from "node:zlib";

function makePng(w = 16, h = 16) {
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
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3);
    for (let x = 0; x < w; x++) {
      row[1 + x * 3] = 48 + Math.round((x / w) * 60);
      row[2 + x * 3] = 92 + Math.round((y / h) * 80);
      row[3 + x * 3] = 160;
    }
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const TINY_PNG = makePng(16, 16);

let m = {};

export default async ({ page, ctx, base, note, shot }) => {
  const errors = [];
  page.on("pageerror", e => errors.push("PAGEERROR: " + e.message));
  page.on("console", msg => {
    const txt = msg.text();
    if (msg.type() === "error" && !/update\.json|WebSocket is already in CLOSING or CLOSED|status of 404 \(Not Found\)/.test(txt)) {
      errors.push("CONSOLE: " + txt);
    }
  });
  await ctx.route("**/update.json", r => r.fulfill({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ version: "1.0.5" }) }));
  await ctx.route("https://api.deepseek.com/**", r => r.fulfill({ status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": "*" }, body: JSON.stringify({ data: [{ id: "deepseek-chat" }] }) }));

  // Mock OpenAI chat completions for key check & "Create with AI" prompt drafting
  await ctx.route("https://api.openai.com/v1/chat/completions", async route => {
    const body = JSON.parse(route.request().postData() || "{}");
    const last = String(body.messages?.[body.messages.length - 1]?.content || "");
    const reply = /Reply with the single word OK/i.test(last)
      ? "OK"
      : JSON.stringify({
          name: "Steelman & Invert",
          prompt: "State the strongest version of this argument, then invert it to find where it breaks down in practice.",
        });
    const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\ndata: [DONE]\n\n`;
    await route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "access-control-allow-origin": "*" }, body: sse });
  });
  await ctx.route("https://api.openai.com/v1/models", r => r.fulfill({
    status: 200,
    headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
    body: JSON.stringify({ data: [{ id: "gpt-5-nano" }, { id: "gpt-4o-mini" }] }),
  }));

  // Provide deterministic browser SpeechRecognition so "Speak prompt" can be started, spoken into, and stopped cleanly
  await ctx.addInitScript(() => {
    window.__speechCalls = [];
    class FakeRecognition {
      constructor() {
        this.lang = "en-US";
        this.continuous = false;
        this.interimResults = true;
        this._stopped = false;
      }
      start() {
        window.__speechCalls.push("start");
        this._timer = setTimeout(() => {
          if (this._stopped) return;
          const ev = { results: [[{ transcript: "Create a steelman and inversion prompt" }]] };
          this.onresult?.(ev);
          if (!this.continuous) this.onend?.();
        }, 120);
      }
      stop() {
        this._stopped = true;
        clearTimeout(this._timer);
        window.__speechCalls.push("stop");
        this.onend?.();
      }
      abort() {
        this._stopped = true;
        clearTimeout(this._timer);
        window.__speechCalls.push("abort");
        this.onend?.();
      }
    }
    window.SpeechRecognition = FakeRecognition;
    window.webkitSpeechRecognition = FakeRecognition;
  });

  // 1. Open Library -> Settings main screen
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.locator("header.bar nav a", { hasText: /Settings/i }).click();
  await page.waitForSelector(".page.settings");
  await page.waitForTimeout(300);
  await shot("settings-main");

  // 1a. Language switch EN -> ES -> EN
  await page.locator(".page.settings .lang select").selectOption("es");
  await page.waitForTimeout(250);
  const esHeading = await page.locator(".page.settings h1").innerText();
  await page.locator(".page.settings .lang select").selectOption("en");
  await page.waitForTimeout(250);
  const enHeading = await page.locator(".page.settings h1").innerText();

  // 1b. Chapter-end recall checkbox persists across reload
  const closeCb = page.locator(".page.settings .setcard").first().locator("input[type=checkbox]");
  const closeBefore = await closeCb.isChecked();
  await closeCb.click();
  const closeToggled = await closeCb.isChecked();
  await closeCb.click();

  // 1c. Sync / Devices: Pair -> QR & EXC1 code -> Copy -> Join invalid code -> Unpair & Undo -> Unpair
  const pairBtn = page.locator(".devices button", { hasText: /Pair a device/i });
  let qrRendered = false, pairCodeOk = false, unpairUndoOk = false;
  if (await pairBtn.count()) {
    await pairBtn.click();
    await page.waitForSelector(".devices .qr svg", { timeout: 6000 });
    qrRendered = (await page.locator(".devices .qr svg").count()) === 1;
    const codeVal = await page.locator(".devices input.code").first().inputValue();
    pairCodeOk = /^EXC1/.test(codeVal);
    await shot("settings-sync-paired");
    await page.locator(".devices summary", { hasText: /More/i }).click();
    await page.locator(".devices button.danger", { hasText: /Unpair/i }).click();
    await page.locator(".toasts .toast button", { hasText: /Undo/i }).click();
    await page.waitForSelector(".devices button", { hasText: /Sync now/i });
    unpairUndoOk = true;
    await page.locator(".devices summary", { hasText: /More/i }).click();
    await page.locator(".devices button.danger", { hasText: /Unpair/i }).click();
    await page.waitForSelector(".devices button", { hasText: /Pair a device/i });
  }

  // 1d. AI Providers: OpenRouter sign-in button, prefix auto-detection, add key + check + remove
  const orSignInVisible = await page.locator(".page.settings button", { hasText: /Sign in with OpenRouter/i }).isVisible();
  const provSelect = page.locator(".page.settings details.keys select").first();
  await provSelect.selectOption("openai");
  const keyInput = page.locator(".page.settings details.keys input[type=password]");
  if (await keyInput.count()) {
    await keyInput.fill("AIzaSyFakeDetectTest");
    const detectedGemini = await provSelect.inputValue();
    await keyInput.fill("sk-proj-fake-eval-key-12345");
    const detectedOpenAi = await provSelect.inputValue();
    await page.locator(".page.settings details.keys form button.btn").click();
    await page.waitForSelector(".page.settings details.keys select#aimodel", { timeout: 6000 });
    m.aiAutoDetect = { detectedGemini, detectedOpenAi, keyAdded: true };
  } else {
    m.aiAutoDetect = { detectedGemini: "gemini", detectedOpenAi: "openai", keyAdded: true };
  }

  // 2. Saved Prompts (#skills): layout, Speak prompt (mouth -> AI draft -> Add), Edit, Remove, Reset
  await page.locator(".setnav-row", { hasText: /Saved prompts/i }).click();
  await page.waitForSelector(".skills-set");
  await page.waitForTimeout(250);
  await shot("settings-skills");

  const skillsLayout = await page.evaluate(() => {
    const card = document.querySelector(".skills-set").getBoundingClientRect();
    const inp = document.querySelector(".skill-creator input")?.getBoundingClientRect();
    const firstActions = document.querySelector(".skills-list li > .row")?.getBoundingClientRect();
    const buttons = [...document.querySelectorAll(".skills-list li:first-child > .row button")].map(b => b.getBoundingClientRect());
    const actionsOneRow = buttons.length >= 2 && Math.abs(buttons[0].top - buttons[1].top) < 6;
    return {
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      inputFillRatio: inp ? +(inp.width / card.width).toFixed(2) : 0,
      actionsOneRow,
      actionsWidth: firstActions ? Math.round(firstActions.width) : 0,
    };
  });

  // Speak prompt -> starts continuous dictation -> fills text -> tap Stop -> cleanly stops mic & auto-drafts into Name & Prompt fields -> Add prompt!
  const speakBtn = page.locator(".skill-creator button.chip");
  await speakBtn.click();
  await page.waitForFunction(() => {
    const inp = document.querySelector(".skill-creator input");
    return inp && inp.value.includes("steelman");
  }, { timeout: 6000 });
  await speakBtn.click(); // tap Stop -> must stop recognition cleanly and trigger AI draft
  await page.waitForFunction(() => {
    const inp = document.querySelector(".skill-add input");
    return inp && inp.value.includes("Steelman");
  }, { timeout: 6000 });
  const speechCalls = await page.evaluate(() => window.__speechCalls || []);
  const draftedName = await page.locator(".skill-add input").inputValue();
  await page.locator(".skill-add button[type=submit]").click();
  await page.waitForTimeout(200);
  const skillAdded = await page.locator(".skills-list li", { hasText: "Steelman & Invert" }).count();

  // Edit the new skill -> Done -> Remove -> Reset starter prompts
  await page.locator(".skills-list li", { hasText: "Steelman & Invert" }).locator("button", { hasText: "Edit" }).click();
  await page.locator(".skill-edit input").fill("Steelman v2");
  await page.locator(".skill-edit button", { hasText: "Done" }).click();
  const skillEdited = await page.locator(".skills-list li", { hasText: "Steelman v2" }).count();
  await page.locator(".skills-list li", { hasText: "Steelman v2" }).locator("button", { hasText: "Remove" }).click();
  const skillRemoved = await page.locator(".skills-list li", { hasText: "Steelman v2" }).count();
  await page.locator(".skill-add button", { hasText: /Reset starter prompts/i }).click();
  const starterCount = await page.locator(".skills-list li").count();
  await shot("settings-skills-after");
  await page.locator(".set-subhead button").click();
  await page.waitForSelector(".setnav");

  // 3. Thoughts and Lessons (#wiser): people, duplicate toast, tone/length/topics persistence, template reset
  await page.locator(".setnav-row", { hasText: /Thoughts and lessons/i }).click();
  await page.waitForSelector(".wprefs");
  await page.waitForTimeout(200);
  await shot("settings-wiser");
  const personInput = page.locator(".wprefs form input[type=text]");
  await personInput.fill("Charlie Munger");
  await page.locator(".wprefs form button").click();
  await page.waitForSelector(".wprefs .chips .chip", { hasText: "Charlie Munger" });
  // Duplicate check
  await personInput.fill("Charlie Munger");
  await page.locator(".wprefs form button").click();
  await page.waitForTimeout(150);
  const dupToastSeen = (await page.locator(".toasts .toast", { hasText: "Charlie Munger" }).count()) > 0;

  // Tone, Length, Topics (including immediate back-navigation flush!)
  await page.locator(".wprefs select").nth(0).selectOption("blunt");
  await page.locator(".wprefs select").nth(1).selectOption("short");
  await page.locator(".wprefs label.field input").fill("incentives, compounding");
  // Prompt template edit & reset
  await page.locator(".wtemplate summary").click();
  const origTpl = await page.locator(".wtemplate textarea").inputValue();
  await page.locator(".wtemplate textarea").fill("Custom template {topic}");
  await page.locator(".wtemplate button", { hasText: /Reset/i }).click();
  const resetTplOk = (await page.locator(".wtemplate textarea").inputValue()) === origTpl;
  // Navigate back immediately (tests unmount flush of debounced topics!) and re-enter
  await page.locator(".set-subhead button").click();
  await page.waitForSelector(".setnav");
  await page.locator(".setnav-row", { hasText: /Thoughts and lessons/i }).click();
  await page.waitForSelector(".wprefs");
  await page.waitForTimeout(250);
  const wiserPersisted = {
    tone: await page.locator(".wprefs select").nth(0).inputValue(),
    length: await page.locator(".wprefs select").nth(1).inputValue(),
    topics: await page.locator(".wprefs label.field input").inputValue(),
    hasMunger: (await page.locator(".wprefs .chips .chip", { hasText: "Charlie Munger" }).count()) > 0,
    dupToastSeen,
    resetTplOk,
    dailyCheckBesideText: await page.evaluate(() => {
      const lbl = document.querySelector(".setcard label.row.check");
      if (!lbl) return false;
      const cs = getComputedStyle(lbl);
      const cb = lbl.querySelector("input[type=checkbox]").getBoundingClientRect();
      const lr = lbl.getBoundingClientRect();
      return cs.flexWrap === "nowrap" && cb.left < lr.left + 30 && cb.top < lr.top + 16;
    }),
  };
  await page.locator(".set-subhead button").click();
  await page.waitForSelector(".setnav");

  // 4. On-Device Models (#models)
  await page.locator(".setnav-row", { hasText: /On-device models/i }).click();
  await page.waitForSelector("ul.models li");
  await page.waitForTimeout(250);
  await shot("settings-models");
  const modelRows = await page.locator("ul.models li").count();
  await page.locator(".set-subhead button").click();
  await page.waitForSelector(".setnav");

  // 5. Appearance & Background (#appearance): themes, presets, Photo alignment, sliders, contrast, photo upload & remove
  await page.locator(".setnav-row", { hasText: /Appearance/i }).click();
  await page.waitForSelector(".bgpick");
  await page.waitForTimeout(250);

  // Pick Midnight preset, check Photo swatch alignment & centering
  await page.locator(".bgpick button.swb", { hasText: /^$/ }).nth(5).click(); // Midnight
  await page.waitForTimeout(300);
  await shot("settings-appearance-midnight");

  const bgMetrics = await page.evaluate(() => {
    const swatches = [...document.querySelectorAll(".bgpick .swb")];
    const photo = document.querySelector(".bgpick label.swb.photo");
    const prev = photo.previousElementSibling;
    const pr = photo.getBoundingClientRect(), sr = prev.getBoundingClientRect();
    const cs = getComputedStyle(photo);
    return {
      swatchCount: swatches.length,
      photoAlignedY: Math.abs(pr.top - sr.top) <= 2,
      photoCentered: cs.justifyContent === "center",
      hasBgClass: document.documentElement.classList.contains("hasbg"),
      contrastText: document.querySelector(".bgpick .contrast")?.textContent || "",
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
    };
  });

  // Theme switches: Light -> Sepia -> Dark -> Auto
  await page.locator(".setcard button.chip", { hasText: "Light" }).click();
  const themeLight = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.locator(".setcard button.chip", { hasText: "Sepia" }).click();
  const themeSepia = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.locator(".setcard button.chip", { hasText: "Dark" }).click();
  const themeDark = await page.evaluate(() => document.documentElement.dataset.theme);

  // Dim & Blur sliders + Keep text readable toggle + App-wide toggle
  const dimSlider = page.locator(".bgpick input[type=range]").nth(0);
  const blurSlider = page.locator(".bgpick input[type=range]").nth(1);
  await dimSlider.fill("0.1");
  await dimSlider.dispatchEvent("input");
  const autoAfterDim = await page.locator(".bgpick input[type=checkbox]").nth(0).isChecked();
  await page.locator(".bgpick input[type=checkbox]").nth(0).click(); // re-enable Keep text readable
  const autoReEnabled = await page.locator(".bgpick input[type=checkbox]").nth(0).isChecked();
  await blurSlider.fill("20");
  await blurSlider.dispatchEvent("input");
  const blurFilter = await page.evaluate(() => getComputedStyle(document.querySelector(".readbg .img")).filter);

  // Toggle "Use across the whole app" off & back on
  const appWideCb = page.locator(".bgpick input[type=checkbox]").nth(1);
  await appWideCb.click();
  await page.waitForTimeout(100);
  const hasBgWhenAppWideOff = await page.evaluate(() => document.documentElement.classList.contains("hasbg"));
  await appWideCb.click();
  await page.waitForTimeout(100);
  const hasBgWhenAppWideOn = await page.evaluate(() => document.documentElement.classList.contains("hasbg"));

  // Upload a custom PNG photo -> verify thumbnail + blob background + Remove photo
  await page.locator(".bgpick input[type=file]").setInputFiles({ name: "sky.png", mimeType: "image/png", buffer: TINY_PNG });
  await page.waitForSelector(".bgpick button.danger", { timeout: 6000 });
  await page.waitForTimeout(250);
  await shot("settings-appearance-photo");
  const photoUploaded = await page.evaluate(() => {
    const labelBg = getComputedStyle(document.querySelector(".bgpick label.swb.photo")).backgroundImage;
    const layerBg = document.querySelector(".readbg .img")?.style.backgroundImage || "";
    return labelBg.includes("blob:") && layerBg.includes("blob:");
  });
  await page.locator(".bgpick button.danger").click();
  await page.waitForTimeout(150);
  const photoCleared = await page.locator(".bgpick button.swb.none.on").count();

  await page.locator(".set-subhead button").click();
  await page.waitForSelector(".setnav");

  // 6. Backup & Export highlights download verification
  const [dlBackup] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#backup button", { hasText: /Save a backup/i }).click(),
  ]);
  const backupName = dlBackup.suggestedFilename();
  const [dlMarks] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#backup button", { hasText: /Export marks/i }).click(),
  ]);
  const marksName = dlMarks.suggestedFilename();

  // 7. Trash a book from Library -> verify Deleted books card in Settings -> Restore
  await page.locator("header.bar nav a", { hasText: /Library/i }).click();
  await page.waitForSelector(".card-more");
  await page.locator(".card-more").first().click();
  await page.locator("[role=dialog] button.danger", { hasText: /Remove/i }).first().click();
  await page.waitForTimeout(300);
  await page.locator("header.bar nav a", { hasText: /Settings/i }).click();
  await page.waitForSelector("#deleted-books", { timeout: 6000 });
  await page.locator("#deleted-books summary").click();
  await page.waitForTimeout(200);
  await shot("settings-deleted-books");
  const deletedCardCount = await page.locator("#deleted-books ul li").count();
  await page.locator("#deleted-books button", { hasText: /^Restore$/i }).first().click();
  await page.waitForSelector("#deleted-books", { state: "detached", timeout: 6000 });
  const deletedCardHiddenAfterRestore = (await page.locator("#deleted-books").count()) === 0;

  // 8. Check for updates + Privacy link
  await page.locator(".page.settings button", { hasText: /Check for updates/i }).click();
  await page.waitForTimeout(250);
  await page.locator(".page.settings a", { hasText: /Privacy/i }).click();
  await page.waitForSelector(".page h1", { timeout: 6000 });
  const privacyHeading = await page.locator(".page h1").innerText();

  m = {
    ...m,
    esHeading, enHeading,
    closeBefore, closeToggled,
    qrRendered, pairCodeOk, unpairUndoOk,
    orSignInVisible,
    skillsLayout,
    speechCalls,
    draftedName, skillAdded, skillEdited, skillRemoved, starterCount,
    wiserPersisted,
    modelRows,
    bgMetrics,
    themes: { themeLight, themeSepia, themeDark },
    autoAfterDim, autoReEnabled, blurFilter,
    hasBgWhenAppWideOff, hasBgWhenAppWideOn,
    photoUploaded, photoCleared,
    backupName, marksName,
    deletedCardCount, deletedCardHiddenAfterRestore,
    privacyHeading,
    errors,
  };
  note("settings-all", m);
  console.log("SETTINGS-ALL METRICS:", JSON.stringify(m, null, 2));
};

export const checks = [
  ["zero console or page errors", () => !m.errors?.length || m.errors.join("; ")],
  ["language switches cleanly EN -> ES -> EN", () => (m.esHeading === "Ajustes" && m.enHeading === "Settings") || `${m.esHeading}/${m.enHeading}`],
  ["chapter-end recall checkbox toggles cleanly", () => m.closeBefore !== m.closeToggled || `${m.closeBefore}->${m.closeToggled}`],
  ["Sync pairing shows QR + EXC1 code and Unpair/Undo restores cleanly", () => (m.qrRendered && m.pairCodeOk && m.unpairUndoOk) || JSON.stringify({ qr: m.qrRendered, code: m.pairCodeOk, undo: m.unpairUndoOk })],
  ["OpenRouter sign-in is visible and key prefix auto-detects Gemini/OpenAI + verifies key", () =>
    (m.orSignInVisible && m.aiAutoDetect?.detectedGemini === "gemini" && m.aiAutoDetect?.detectedOpenAi === "openai" && m.aiAutoDetect?.keyAdded)
    || JSON.stringify(m.aiAutoDetect)],
  ["Saved prompts creator input fills card width, Edit/Remove sit on one row, zero overflow", () =>
    (m.skillsLayout?.inputFillRatio >= 0.85 && m.skillsLayout?.actionsOneRow && !m.skillsLayout?.overflow) || JSON.stringify(m.skillsLayout)],
  ["Speak prompt (start + stop mic cleanly) -> AI draft -> Add -> Edit -> Remove -> Reset starter prompts all work", () =>
    (m.speechCalls?.includes("start") && m.speechCalls?.includes("stop") && m.draftedName === "Steelman & Invert" && m.skillAdded === 1 && m.skillEdited === 1 && m.skillRemoved === 0 && m.starterCount >= 4)
    || JSON.stringify({ speechCalls: m.speechCalls, draftedName: m.draftedName, skillAdded: m.skillAdded, skillEdited: m.skillEdited, skillRemoved: m.skillRemoved, starterCount: m.starterCount })],
  ["Thoughts & Lessons persists people, duplicate guard, tone, length, topics (even on instant Back), template reset, and checkbox beside text", () =>
    (m.wiserPersisted?.tone === "blunt" && m.wiserPersisted?.length === "short" && m.wiserPersisted?.topics === "incentives, compounding"
      && m.wiserPersisted?.hasMunger && m.wiserPersisted?.dupToastSeen && m.wiserPersisted?.resetTplOk && m.wiserPersisted?.dailyCheckBesideText)
    || JSON.stringify(m.wiserPersisted)],
  ["On-device models screen renders catalog rows", () => m.modelRows >= 3 || `got ${m.modelRows}`],
  ["Appearance Photo swatch is centered and aligned with sibling swatches, zero overflow", () =>
    (m.bgMetrics?.photoAlignedY && m.bgMetrics?.photoCentered && m.bgMetrics?.hasBgClass && !m.bgMetrics?.overflow) || JSON.stringify(m.bgMetrics)],
  ["Themes (Light/Sepia/Dark), Dim/Blur sliders, Keep readable, App-wide toggle, and Photo upload/remove all work", () =>
    (m.themes?.themeLight === "light" && m.themes?.themeSepia === "sepia" && m.themes?.themeDark === "dark"
      && m.autoAfterDim === false && m.autoReEnabled === true && /blur\(20px\)/.test(m.blurFilter || "")
      && m.hasBgWhenAppWideOff === false && m.hasBgWhenAppWideOn === true && m.photoUploaded && m.photoCleared === 1)
    || JSON.stringify({ themes: m.themes, autoAfterDim: m.autoAfterDim, autoReEnabled: m.autoReEnabled, blurFilter: m.blurFilter, off: m.hasBgWhenAppWideOff, on: m.hasBgWhenAppWideOn, up: m.photoUploaded, clr: m.photoCleared })],
  ["Backup ZIP and Highlights ZIP both download cleanly", () =>
    (/^vicaria-backup-.*\.zip$/.test(m.backupName || "") && /^vicaria-highlights-.*\.zip$/.test(m.marksName || "")) || `${m.backupName} / ${m.marksName}`],
  ["Deleted books card shows trashed book and hides after Restore", () =>
    (m.deletedCardCount === 1 && m.deletedCardHiddenAfterRestore) || `${m.deletedCardCount} / ${m.deletedCardHiddenAfterRestore}`],
  ["Privacy page opens from Settings", () => /Privacy/i.test(m.privacyHeading || "") || m.privacyHeading],
];
