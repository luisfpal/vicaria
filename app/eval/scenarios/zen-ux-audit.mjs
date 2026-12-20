// Whole-app Zen UI & UX dogfood audit: chained real-user journeys with hands (clicks, filters,
// highlights, navigation), eyes (screenshots across Dark/Light/Sepia + automated layout/ergonomics
// heuristics), mouth (voice dictation), and ears (voiceTap speech capture).
import { voiceTap } from "../lib/senses.mjs";

let report = {};

async function auditView(page, name, { expectBrand = true } = {}) {
  return page.evaluate(({ name, expectBrand }) => {
    const issues = [];
    const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
    if (overflow) issues.push(`horizontal overflow (${document.documentElement.scrollWidth} > ${window.innerWidth})`);

    if (expectBrand) {
      const bar = document.querySelector("header.bar");
      const brand = document.querySelector("header.bar .brand");
      if (bar && brand && getComputedStyle(brand).display === "none" && window.innerWidth >= 380) {
        issues.push("top nav brand hidden at >=380px");
      }
    }

    // Check no primary cards are stuck dimmed (e.g. mid-fade opacity bug)
    for (const sel of [".wisercard", ".resume", ".setcard", ".aacard"]) {
      for (const el of document.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const op = parseFloat(getComputedStyle(el).opacity || "1");
        if (op < 0.9) issues.push(`${sel} dimmed (opacity=${op.toFixed(2)})`);
      }
    }

    // Check no raw decorative emojis leaked into headings or buttons
    const emojiRe = /[\u{1F4DA}\u{1F4C1}\u{1F399}]/u;
    for (const el of document.querySelectorAll("h1, h2, h3, summary, button")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (emojiRe.test(el.textContent || "")) {
        issues.push(`raw decorative emoji in <${el.tagName.toLowerCase()}>: "${(el.textContent || "").trim().slice(0, 32)}"`);
      }
    }

    // Check sibling buttons inside the same non-positioned toolbar don't collide
    let overlaps = 0;
    for (const box of document.querySelectorAll(".seg, .lib-quick, .lib-tools, .listenbar, .askscope .scope-chips")) {
      const kids = [...box.children].filter(k => {
        const r = k.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(k).visibility !== "hidden";
      });
      for (let i = 0; i < kids.length; i++) {
        const a = kids[i].getBoundingClientRect();
        for (let j = i + 1; j < kids.length; j++) {
          const b = kids[j].getBoundingClientRect();
          const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (ox > 4 && oy > 4) overlaps++;
        }
      }
    }
    if (overlaps > 0) issues.push(`${overlaps} overlapping toolbar control(s)`);

    // Check tagfilter stays compact single-row when collapsed
    const tf = document.querySelector(".tagfilter:not(.open)");
    const tagFilterHeight = tf ? Math.round(tf.getBoundingClientRect().height) : 0;
    if (tf && tagFilterHeight > 54) {
      issues.push(`collapsed .tagfilter wrapped to multiple rows (height=${tagFilterHeight}px)`);
    }

    // Check legend in Graph stays compact single-row
    const leg = document.querySelector(".legend");
    const legendHeight = leg ? Math.round(leg.getBoundingClientRect().height) : 0;
    if (leg && legendHeight > 54) {
      issues.push(`.legend wrapped to multiple rows (height=${legendHeight}px)`);
    }

    // Check reader .rbar is solid opaque (no ghost text bleeding through!)
    const rbar = document.querySelector(".rbar");
    if (rbar) {
      const bg = getComputedStyle(rbar).backgroundColor;
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      const alpha = m && m[4] !== undefined ? parseFloat(m[4]) : 1;
      if (alpha < 0.96) issues.push(`.rbar background too transparent (alpha=${alpha})`);
    }

    // Real WCAG contrast check on primary text nodes (catches dim cards / faded typography)
    const parseRgb = s => {
      const m = String(s || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      return m ? [+m[1], +m[2], +m[3], m[4] !== undefined ? parseFloat(m[4]) : 1] : null;
    };
    const lum = ([r, g, b]) => {
      const f = v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
    const effectiveBg = el => {
      let cur = el;
      while (cur) {
        const c = parseRgb(getComputedStyle(cur).backgroundColor);
        if (c && c[3] > 0.85) return c;
        cur = cur.parentElement;
      }
      return parseRgb(getComputedStyle(document.body).backgroundColor) || [255, 255, 255, 1];
    };
    for (const sel of [".wisercard .wtext", ".page h1", ".prose p"]) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const fg = parseRgb(getComputedStyle(el).color);
      const bg = effectiveBg(el);
      if (fg && bg) {
        const cr = ratio(fg, bg);
        if (cr < 4.5) issues.push(`low contrast on ${sel} (${cr.toFixed(1)}:1 < 4.5:1)`);
      }
    }

    // Check Places segmented tabs don't clip the 4th tab off-screen
    const ptabs = document.querySelector(".seg.places-tabs");
    if (ptabs && ptabs.scrollWidth > ptabs.clientWidth + 4) {
      issues.push(`.places-tabs clips tabs horizontally (${ptabs.scrollWidth} > ${ptabs.clientWidth})`);
    }

    // Check Library shelf-bar fits default chips + "+ New shelf" without mid-word clipping
    const sbar = document.querySelector(".shelf-bar");
    if (sbar && sbar.scrollWidth > sbar.clientWidth + 4) {
      issues.push(`.shelf-bar clips default filter row (${sbar.scrollWidth} > ${sbar.clientWidth})`);
    }

    return {
      name,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      theme: document.documentElement.dataset.theme || "auto",
      overflow,
      tagFilterHeight,
      legendHeight,
      issues,
    };
  }, { name, expectBrand });
}

export default async ({ page, ctx, base, note, shot, form, scheme }) => {
  const errors = [];
  const audits = [];
  page.on("pageerror", e => errors.push("PAGEERROR: " + e.message));
  page.on("console", msg => {
    const txt = msg.text();
    if (msg.type() === "error" && !/update\.json|WebSocket|status of 404/.test(txt)) {
      errors.push("CONSOLE: " + txt);
    }
  });

  await ctx.route("**/update.json", r => r.fulfill({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ version: "1.0.5" }) }));
  await ctx.route("https://api.openai.com/v1/chat/completions", async route => {
    const body = JSON.parse(route.request().postData() || "{}");
    const sys = String(body.messages?.[0]?.content || "");
    const reply = /one short thought/i.test(sys)
      ? JSON.stringify({ text: "Name the one decision you have been putting off, write its smallest first step in ten words, and do it before noon.", uses: [1] })
      : "## Core principle\n\nMarcus Aurelius returns to **inner discipline**: control your judgment rather than external events [0.1].\n\nFOLLOWUPS: How does Epictetus frame this? | Give one concrete practice";
    const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\ndata: [DONE]\n\n`;
    await route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "access-control-allow-origin": "*" }, body: sse });
  });
  await ctx.route("https://api.openai.com/v1/models", r => r.fulfill({ status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": "*" }, body: JSON.stringify({ data: [{ id: "gpt-4o-mini" }] }) }));

  // Ears (voiceTap) + Mouth (deterministic SpeechRecognition) + fake AI key
  await voiceTap(ctx, { paceMs: 80 });
  await ctx.addInitScript(() => {
    localStorage.setItem("vic:ai:active", "openai");
    localStorage.setItem("vic:aikey:openai", "sk-eval-fake-key");
    localStorage.removeItem("vic:wiser:seen");
    localStorage.removeItem("vic:wiser:off");
    window.__dictated = [];
    class FakeRecognition {
      constructor() { this.lang = "en-US"; this.continuous = false; this.interimResults = true; }
      start() {
        window.__dictated.push("start");
        this._t = setTimeout(() => {
          this.onresult?.({ results: [[{ transcript: "What is the central principle of this passage?" }]] });
          if (!this.continuous) this.onend?.();
        }, 90);
      }
      stop() { clearTimeout(this._t); window.__dictated.push("stop"); this.onend?.(); }
      abort() { clearTimeout(this._t); this.onend?.(); }
    }
    window.SpeechRecognition = FakeRecognition;
    window.webkitSpeechRecognition = FakeRecognition;
  });

  // Journey 1: Library -> Today's thought -> Quick bar -> Filter -> Search
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.waitForSelector(".book-card");
  await page.waitForSelector(".wisercard", { timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(350);
  audits.push(await auditView(page, "library"));
  await shot("01-library");

  const librarySearch = page.locator(".lib-tools input[type=search]");
  await librarySearch.fill("Meditations");
  await page.waitForTimeout(150);
  const filteredBooks = await page.locator(".book-card").count();
  await librarySearch.fill("");
  await page.waitForTimeout(150);

  // Journey 2: Open Meditations via Continue Reading -> Reader -> Listen (Ears) -> Ask (Mouth)
  await page.locator(".resume").first().click();
  await page.waitForSelector(".prose [data-b]", { timeout: 10000 });
  await page.waitForTimeout(300);
  audits.push(await auditView(page, "reader", { expectBrand: false }));
  await shot("02-reader");

  // Listen aloud (Ears via voiceTap) + verify Listen Save never silently fails!
  await page.locator(".rbar button[aria-label*='Listen'], .rbar button[title*='Listen']").first().click();
  await page.waitForSelector(".listenbar", { timeout: 6000 });
  await page.waitForTimeout(350);
  audits.push(await auditView(page, "reader-listen", { expectBrand: false }));
  await shot("03-reader-listen");
  const spokenCount = await page.evaluate(() => (window.__said || []).length);
  await page.locator(".listenbar button", { hasText: /^Save$/i }).click();
  const listenSavedToast = await page.locator(".toasts .toast").first().waitFor({ timeout: 4000 }).then(() => true, () => false);
  await page.locator(".listenbar .close").click();
  await page.waitForTimeout(150);

  // Ask panel -> Dictate question (Mouth) -> Send -> Verify answer & citation (+ phone Ask return chip!)
  await page.locator(".rbar button.ask").click();
  await page.waitForSelector(".panel > .ask", { timeout: 6000 });
  await page.waitForTimeout(200);
  audits.push(await auditView(page, "reader-ask", { expectBrand: false }));
  const micBtn = page.locator(".askbox button.mic");
  let dictatedText = "";
  if (await micBtn.count()) {
    await micBtn.click();
    await page.waitForFunction(() => (document.querySelector(".askbox textarea")?.value || "").includes("central principle"), { timeout: 4000 }).catch(() => {});
    await micBtn.click().catch(() => {});
    dictatedText = await page.locator(".askbox textarea").inputValue();
  }
  if (!dictatedText.trim()) await page.locator(".askbox textarea").fill("What is the central principle of this passage?");
  await page.locator(".askbox button.btn").click();
  await page.waitForSelector(".turns .turn.ai .answer", { timeout: 8000 });
  await page.waitForTimeout(200);
  await shot("04-reader-ask");
  let phoneAskReturnOk = true;
  if (form === "phone") {
    const citeBtn = page.locator(".turns .turn.ai button.cite").first();
    if (await citeBtn.count()) {
      await citeBtn.click();
      await page.waitForTimeout(200);
      const backAsk = page.locator(".backchips .backchip", { hasText: /Ask/i });
      phoneAskReturnOk = await backAsk.isVisible().catch(() => false);
      if (phoneAskReturnOk) {
        await backAsk.click();
        await page.waitForSelector(".panel > .ask", { timeout: 4000 });
      }
    }
  }
  await page.locator(".panel .ptop button").click().catch(() => {});
  await page.locator(".rbar a.icon").first().click();
  await page.waitForSelector("header.bar nav a");

  // Journey 3: Places -> Segmented tabs -> Tagged tab -> Single-row tag strip -> Synthesize auto-sends in Library Brain!
  await page.locator("header.bar nav a", { hasText: /Places/i }).click();
  await page.waitForSelector(".page.places");
  await page.waitForTimeout(250);
  audits.push(await auditView(page, "places"));
  await shot("05-places");

  await page.locator(".places .places-tabs button", { hasText: /Tagged/i }).click();
  await page.waitForTimeout(150);
  await page.locator(".places .tagfilter button.chip").nth(1).click();
  await page.waitForTimeout(150);
  const synthesizeVisible = await page.locator(".places button", { hasText: /Synthesize/i }).isVisible().catch(() => false);
  let synthesizeAutoSent = false;
  if (synthesizeVisible) {
    await page.locator(".places button", { hasText: /Synthesize/i }).click();
    await page.waitForSelector(".libchat", { timeout: 6000 });
    synthesizeAutoSent = await page.locator(".libchat-stream .turn.ai .answer").waitFor({ timeout: 8000 }).then(() => true, () => false);
    await page.waitForTimeout(250);
    audits.push(await auditView(page, "ideas-chat"));
    await shot("06-ideas-chat");
  }

  // Journey 4: Ideas -> Tree -> Graph -> List
  await page.locator("header.bar nav a", { hasText: /Ideas/i }).click();
  await page.waitForSelector(".page.ideas");
  await page.locator(".page.ideas .seg button", { hasText: /^Tree$/i }).click();
  await page.waitForTimeout(250);
  audits.push(await auditView(page, "ideas-tree"));
  await shot("07-ideas-tree");

  await page.locator(".page.ideas .seg button", { hasText: /^Graph$/i }).click();
  await page.waitForSelector(".graphbox");
  await page.waitForTimeout(500);
  audits.push(await auditView(page, "ideas-graph"));
  await shot("08-ideas-graph");

  // Journey 5: Discover -> Compact local card + Progressive 6 -> 16 -> 6 essay disclosure
  await page.locator("header.bar nav a", { hasText: /Discover/i }).click();
  await page.waitForSelector(".page.discover");
  await page.waitForTimeout(250);
  audits.push(await auditView(page, "discover"));
  await shot("09-discover");

  const initialEssays = await page.locator(".essay-picks button.chip").count();
  await page.locator(".essay-picks button.link").click();
  await page.waitForTimeout(150);
  const expandedEssays = await page.locator(".essay-picks button.chip").count();
  await page.locator(".essay-picks button.link").click();
  await page.waitForTimeout(150);
  const collapsedEssays = await page.locator(".essay-picks button.chip").count();

  // Journey 6: Wiser -> Today / Saved thoughts / Lessons
  await page.locator("header.bar nav a", { hasText: /Library/i }).click();
  await page.waitForSelector(".lib-quick a");
  await page.locator(".lib-quick a").nth(1).click(); // Lessons
  await page.waitForSelector(".page.wiser");
  await page.waitForTimeout(250);
  audits.push(await auditView(page, "wiser-lessons"));
  await shot("10-wiser-lessons");

  await page.locator(".wiser-tabs button", { hasText: /Saved thoughts/i }).click();
  await page.waitForTimeout(200);
  audits.push(await auditView(page, "wiser-thoughts"));

  // Journey 7: Settings -> Sepia theme harmony pass (Library + Reader in Sepia!)
  await page.locator("header.bar nav a", { hasText: /Settings/i }).click();
  await page.waitForSelector(".page.settings");
  await page.waitForTimeout(200);
  audits.push(await auditView(page, "settings"));
  await shot("11-settings");

  await page.locator(".setnav-row", { hasText: /Appearance/i }).click();
  await page.waitForSelector(".bgpick");
  await page.locator(".setcard button.chip", { hasText: /^Sepia$/i }).click();
  await page.waitForTimeout(200);
  await page.locator("header.bar nav a", { hasText: /Library/i }).click();
  await page.waitForSelector(".book-card");
  await page.waitForTimeout(250);
  audits.push(await auditView(page, "library-sepia"));
  await shot("12-library-sepia");

  await page.locator(".resume").first().click();
  await page.waitForSelector(".prose [data-b]");
  await page.waitForTimeout(250);
  audits.push(await auditView(page, "reader-sepia", { expectBrand: false }));
  await shot("13-reader-sepia");

  const allIssues = audits.flatMap(a => a.issues.map(i => `[${a.name}] ${i}`));
  report = {
    form,
    scheme,
    filteredBooks,
    spokenCount,
    listenSavedToast,
    phoneAskReturnOk,
    dictatedText,
    synthesizeVisible,
    synthesizeAutoSent,
    essays: { initialEssays, expandedEssays, collapsedEssays },
    audits,
    allIssues,
    errors,
  };
  note("zen-ux-audit", report);
  console.log("ZEN-UX-AUDIT SUMMARY:", JSON.stringify({ form, scheme, spokenCount, listenSavedToast, phoneAskReturnOk, dictatedText, synthesizeAutoSent, essays: report.essays, issues: allIssues, errors }, null, 2));
};

export const checks = [
  ["zero console or page errors", () => !report.errors?.length || report.errors.join("; ")],
  ["zero UX heuristic or WCAG contrast issues across all audited views", () => !report.allIssues?.length || report.allIssues.join("; ")],
  ["Library search filters cleanly", () => report.filteredBooks >= 1 || `got ${report.filteredBooks}`],
  ["Ears (voiceTap) captured spoken narration and Listen Save saved a highlight", () => (report.spokenCount >= 1 && report.listenSavedToast) || `spoken=${report.spokenCount}, saved=${report.listenSavedToast}`],
  ["Mouth (dictation) filled Ask question cleanly and phone citation return works", () => (/central principle/i.test(report.dictatedText || "") && report.phoneAskReturnOk) || `text="${report.dictatedText}", return=${report.phoneAskReturnOk}`],
  ["Places Synthesize auto-sends straight into Library Brain", () => (report.synthesizeVisible && report.synthesizeAutoSent) || `visible=${report.synthesizeVisible}, sent=${report.synthesizeAutoSent}`],
  ["Discover progressive disclosure shows 6 -> 16 -> 6 essays", () =>
    (report.essays?.initialEssays === 6 && report.essays?.expandedEssays >= 16 && report.essays?.collapsedEssays === 6)
    || JSON.stringify(report.essays)],
];
