// Library Brain Chat & Natural Voice Studio dogfood scenario (Ideas > Chat):
// exercises the full interconnected network chat on the seeded library (books, highlights, mental models,
// full-text excerpts, Saved Prompts/Skills lens, multi-thread branching, delete+Undo, clickable [Book] citations,
// on-the-spot Voice Picker with OpenAI gpt-4o-mini-tts bilingual voices, and Talk voice orb).
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mouth, voiceTap } from "../lib/senses.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
let metrics = {};

export default async ({ page, ctx, base, note, shot }) => {
  await voiceTap(ctx, { paceMs: 30 });
  await mouth(ctx, join(HERE, "../ears/clips"), ["q-en.wav"]);

  const llmCalls = [];
  const ttsCalls = [];
  const geminiTtsCalls = [];
  const errors = [];
  page.on("pageerror", e => errors.push("PAGEERROR: " + e.message));
  page.on("console", m => {
    if (m.type() === "error" && !/update\.json/.test(m.text())) errors.push("CONSOLE: " + m.text());
  });
  await ctx.route("**/update.json", route => route.fulfill({ status: 200, headers: { "content-type": "application/json" }, body: "{}" }));

  // Mock OpenAI chat completions (real boundary for offline dogfood) and inspect exact prompt payload
  await ctx.route("https://api.openai.com/v1/chat/completions", async route => {
    const body = JSON.parse(route.request().postData() || "{}");
    llmCalls.push(body);
    const userMsg = String(body.messages?.[body.messages.length - 1]?.content || "");
    const isEs = /[¿¡]|estoicismo|español/i.test(userMsg);
    const reply = isEs
      ? "## Diálogo en tu biblioteca\n\nEn [Meditations] la serenidad proviene de separar lo controlable de lo externo, mientras el **interés compuesto** premia repetir buenas decisiones sin interrupciones.\n\n- **Regla diaria**: evita pérdidas terminales antes de buscar retornos altos.\n\nFOLLOWUPS:\n- ¿Qué libro de mi biblioteca contradice esta postura?\n- Conviértelo en tres hábitos concretos"
      : "## Council of authors\n\nAcross [Meditations] and your broader library, two principles reinforce each other:\n\n1. **Control what is up to you** ([Meditations]): judge actions by internal principle rather than applause.\n2. **Compounding small advantages**: steady daily execution outperforms erratic bursts.\n\n$$V(t) = V_0 (1 + r)^t$$\n\nFOLLOWUPS: Where do my authors disagree most sharply? | Turn this into a 3-point morning checklist | Which mental model am I neglecting?";
    const chunks = reply.match(/.{1,55}/gs) || [reply];
    const sse = chunks.map(c => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`).join("") + "data: [DONE]\n\n";
    await route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "access-control-allow-origin": "*" }, body: sse });
  });

  // Mock OpenAI gpt-4o-mini-tts audio speech endpoint (verifies voice, model, and bilingual instructions)
  await ctx.route("https://api.openai.com/v1/audio/speech", async route => {
    const body = JSON.parse(route.request().postData() || "{}");
    ttsCalls.push(body);
    // Tiny valid silent WAV/MP3 bytes are fine; use a minimal 44-byte valid WAV so HTMLAudioElement plays cleanly
    const wav = Buffer.alloc(44 + 1600);
    wav.write("RIFF", 0); wav.writeUInt32LE(36 + 1600, 4); wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
    wav.write("data", 36); wav.writeUInt32LE(1600, 40);
    await route.fulfill({ status: 200, headers: { "content-type": "audio/wav", "access-control-allow-origin": "*" }, body: wav });
  });

  // Mock Google Gemini 2.5 Flash TTS endpoint (verifies Kore/Zephyr natural voice & 24kHz PCM16 -> WAV playback)
  await ctx.route("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent", async route => {
    const body = JSON.parse(route.request().postData() || "{}");
    geminiTtsCalls.push({ body, key: route.request().headers()["x-goog-api-key"] || "" });
    const pcm = Buffer.alloc(4800); // 100ms of 24kHz 16-bit PCM silence
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
      body: JSON.stringify({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: pcm.toString("base64") } }] } }],
      }),
    });
  });

  await ctx.addInitScript(() => {
    localStorage.setItem("vic:ai:active", "openai");
    localStorage.setItem("vic:aikey:openai", "sk-eval-fake-key");
    localStorage.setItem("vic:aikey:gemini", "AIza-eval-fake-key");
  });

  // 1. Open Library like a real reader, tap the 1-tap "Ask library" quick-nav pill -> lands straight in Ideas > Chat!
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.locator(".lib-quick a.qnav", { hasText: /Ask library/i }).click();
  await page.waitForSelector(".libchat");
  await page.waitForTimeout(300);
  await shot("chat-empty");

  // 2. Open Sources peek + Voice Picker, pick Marin (OpenAI natural bilingual voice)
  await page.locator(".libchat-ctx-pill").click();
  await page.waitForSelector(".libchat-sources");
  const sourceBookCount = await page.locator(".libchat-src-chips button").count();
  await shot("chat-sources");
  await page.locator(".libchat-ctx-pill").click();

  await page.locator(".libchat-head .vpick-btn").click();
  await page.waitForSelector(".vpick-pop");
  const voicePopClipped = await page.evaluate(() => {
    const r = document.querySelector(".vpick-pop").getBoundingClientRect();
    return r.left < 0 || r.right > window.innerWidth || r.bottom > window.innerHeight;
  });
  await shot("voice-picker");
  await page.locator(".vpick-pop .vpick-main", { hasText: "Marin" }).click();
  await page.locator(".libchat-head .vpick-btn").click();
  const voiceLabel = await page.locator(".libchat-head .vpick-btn").innerText();

  // 3. Pin the "Council of authors" Skill / Lens
  await page.locator(".libchat-lenses button", { hasText: "Council of authors" }).click();
  await page.waitForFunction(() => document.querySelector(".libchat-lenses button.on")?.textContent?.includes("Council of authors"));

  // 4. Send a starter prompt -> verify rich markdown, KaTeX, clickable [Meditations] cite, follow-ups
  await page.locator(".libchat-starters button").first().click();
  await page.waitForSelector(".libchat-stream .answer h2", { timeout: 8000 });
  await page.waitForSelector(".libchat-stream .answer .katex", { timeout: 8000 });
  await page.waitForTimeout(250);
  await shot("chat-answer");

  const ansStats = await page.evaluate(() => {
    const ans = document.querySelector(".libchat-stream .answer");
    const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth + 2;
    return {
      h2: ans.querySelectorAll("h2").length,
      strong: ans.querySelectorAll("strong").length,
      katex: ans.querySelectorAll(".katex").length,
      cites: [...ans.querySelectorAll("button.cite")].map(b => b.textContent),
      rawMd: /(?:^|\n)#{1,3}\s|\*\*|FOLLOWUPS:/.test(ans.textContent || ""),
      followups: document.querySelectorAll(".libchat-stream .followups button").length,
      overflow,
    };
  });

  // 5. Click Listen -> verify gpt-4o-mini-tts was called with Marin + bilingual instructions
  await page.locator(".libchat-stream .ans-tools button").first().click();
  await page.waitForTimeout(400);
  // Stop playback cleanly
  await page.locator(".libchat-stream .ans-tools button").first().click().catch(() => {});

  // 6. Branch this conversation into a 2nd independent thread
  await page.locator(".libchat-stream .ans-tools button", { hasText: /Branch|Ramificar/i }).click();
  await page.waitForTimeout(250);

  // 7. Start a 3rd thread in Spanish, listen with Gemini 2.5 Flash TTS (Kore), then delete & Undo
  const newBtn = page.locator(".libchat-mob-new").isVisible().then(v => v ? page.locator(".libchat-mob-new") : page.locator(".libchat-rail-top button.btn"));
  await (await newBtn).click();
  await page.locator(".libchat-composer textarea").fill("¿Cómo se conectan el estoicismo y el interés compuesto en mis libros?");
  await page.locator(".libchat-composer button[type=submit]").click();
  await page.waitForSelector(".libchat-stream .answer h2", { timeout: 8000 });
  await page.waitForTimeout(200);
  await shot("chat-spanish-thread");

  // Switch voice on the spot to Google Gemini "Kore" and tap Listen on the Spanish reply
  await page.locator(".libchat-head .vpick-btn").click();
  await page.waitForSelector(".vpick-pop");
  await page.locator(".vpick-pop .vpick-main", { hasText: "Kore" }).click();
  await page.locator(".libchat-head .vpick-btn").click();
  const geminiVoiceLabel = await page.locator(".libchat-head .vpick-btn").innerText();
  await page.locator(".libchat-stream .ans-tools button").first().click();
  await page.waitForTimeout(450);
  await page.locator(".libchat-stream .ans-tools button").first().click().catch(() => {});

  const threadsBeforeDel = await page.locator(".libchat-rail-list .libchat-item").count();
  await page.locator(".libchat-head button.danger").click();
  await page.waitForFunction(n => document.querySelectorAll(".libchat-rail-list .libchat-item").length === n - 1, threadsBeforeDel);
  await page.locator(".toasts .toast button", { hasText: /Undo|Deshacer/i }).click();
  await page.waitForFunction(n => document.querySelectorAll(".libchat-rail-list .libchat-item").length === n, threadsBeforeDel);
  const threadsAfterUndo = await page.locator(".libchat-rail-list .libchat-item").count();

  // 8. Open Talk voice orb -> verify title, voice picker inside Talk, and clean close
  await page.locator(".libchat-talk-btn").click();
  await page.waitForSelector(".vchat .vorb", { timeout: 6000 });
  await page.waitForTimeout(250);
  await shot("chat-talk-orb");
  const talkVoicePickerVisible = await page.locator(".vchat-top .vpick-btn").isVisible();
  await page.locator(".vchat-foot button").click();
  await page.waitForSelector(".vchat", { state: "detached" });

  // 9. Click the [Meditations] citation pill -> verify it navigates straight to that book!
  await page.locator(".libchat-stream .answer button.cite", { hasText: /Meditations/i }).first().click();
  await page.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 8000 });
  const jumpedToBook = /\/book\/[0-9a-f]{16}/.test(page.url());

  // 10. David Senra workflow: go back -> open Places -> filter by a tag -> tap "Synthesize with Library Brain" -> lands in Chat with seeded prompt!
  await page.goBack();
  await page.waitForSelector("header.bar nav a", { timeout: 6000 });
  await page.locator("header.bar nav a", { hasText: /Places/i }).click();
  await page.getByRole("tab", { name: /Tagged/i }).click();
  await page.waitForTimeout(300);
  const firstTagChip = page.locator(".tagfilter button.chip").nth(1);
  let placesSynthSeeded = false;
  if (await firstTagChip.count()) {
    await firstTagChip.click();
    await page.waitForTimeout(200);
    await page.locator("button", { hasText: /Synthesize with Library Brain/i }).click();
    await page.waitForSelector(".libchat-composer textarea", { timeout: 6000 });
    const prefilled = await page.locator(".libchat-composer textarea").inputValue();
    placesSynthSeeded = /Synthesize all my highlights/i.test(prefilled);
    await shot("places-synth-seeded");
  }

  const libCall = llmCalls.find(c => /entire reading library/i.test(String(c.messages?.[0]?.content || "")));
  const firstSysPrompt = String(libCall?.messages?.[0]?.content || "");
  const geminiSpokenText = geminiTtsCalls.map(c => String(c.body?.contents?.[0]?.parts?.[0]?.text || "")).join(" ");
  metrics = {
    sourceBookCount,
    voiceLabel,
    geminiVoiceLabel,
    voicePopClipped,
    ansStats,
    ttsCalled: ttsCalls.length,
    ttsModel: ttsCalls[0]?.model || "",
    ttsVoice: ttsCalls[0]?.voice || "",
    ttsBilingual: /Latin American Spanish/i.test(String(ttsCalls[0]?.instructions || "")),
    geminiTtsCalled: geminiTtsCalls.length,
    geminiTtsVoice: geminiTtsCalls[0]?.body?.generationConfig?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName || "",
    geminiTtsSpanish: /Diálogo|serenidad|interés compuesto/i.test(geminiSpokenText),
    sysHasLens: /Council of authors/i.test(firstSysPrompt),
    sysHasLibrary: /entire reading library/i.test(firstSysPrompt),
    sysHasModels: /mental models/i.test(firstSysPrompt),
    sysHasExcerpts: /Direct excerpts|Relevant highlights/i.test(firstSysPrompt),
    threadsBeforeDel,
    threadsAfterUndo,
    talkVoicePickerVisible,
    jumpedToBook,
    placesSynthSeeded,
    errors,
  };
  note("ideas-chat-metrics", metrics);
  console.log("IDEAS-CHAT METRICS:", JSON.stringify(metrics, null, 2));
};

export const checks = [
  ["zero console or page errors", () => !metrics.errors?.length || metrics.errors.join("; ")],
  ["zero horizontal overflow on viewport", () => !metrics.ansStats?.overflow || "horizontal overflow detected"],
  ["voice picker popover fits fully inside viewport (never clipped on phone or desktop)", () => !metrics.voicePopClipped || "voice picker clipped outside viewport"],
  ["sources peek lists real books from seeded library", () => metrics.sourceBookCount > 0 || `got ${metrics.sourceBookCount}`],
  ["voice picker switches to Marin AI natural voice", () => /Marin/.test(metrics.voiceLabel || "") || `got ${metrics.voiceLabel}`],
  ["voice picker switches on the spot to Gemini Kore natural voice", () => /Kore/.test(metrics.geminiVoiceLabel || "") || `got ${metrics.geminiVoiceLabel}`],
  ["rich Markdown + KaTeX + clickable Meditations citation + 3 follow-ups", () => {
    const a = metrics.ansStats;
    return (a?.h2 >= 1 && a?.strong >= 2 && a?.katex >= 1 && !a?.rawMd && a?.followups === 3 && a?.cites?.some(c => /Meditations/i.test(c)))
      || JSON.stringify(a);
  }],
  ["LLM system prompt combines library, mental models, active Skill lens, and excerpts/highlights", () =>
    (metrics.sysHasLens && metrics.sysHasLibrary && metrics.sysHasModels && metrics.sysHasExcerpts)
    || JSON.stringify({ lens: metrics.sysHasLens, lib: metrics.sysHasLibrary, models: metrics.sysHasModels, ex: metrics.sysHasExcerpts })],
  ["Listen calls OpenAI gpt-4o-mini-tts with Marin and bilingual Latin American Spanish / English instructions", () =>
    (metrics.ttsCalled >= 1 && metrics.ttsModel === "gpt-4o-mini-tts" && metrics.ttsVoice === "marin" && metrics.ttsBilingual)
    || JSON.stringify({ n: metrics.ttsCalled, model: metrics.ttsModel, voice: metrics.ttsVoice, bi: metrics.ttsBilingual })],
  ["Spanish Listen calls Google Gemini 2.5 Flash TTS with Kore on Spanish reply text", () =>
    (metrics.geminiTtsCalled >= 1 && metrics.geminiTtsVoice === "Kore" && metrics.geminiTtsSpanish)
    || JSON.stringify({ n: metrics.geminiTtsCalled, voice: metrics.geminiTtsVoice, es: metrics.geminiTtsSpanish })],
  ["multi-thread branching + Spanish thread + Delete & Undo restore all 3 threads", () =>
    (metrics.threadsBeforeDel === 3 && metrics.threadsAfterUndo === 3) || `before=${metrics.threadsBeforeDel} after=${metrics.threadsAfterUndo}`],
  ["Talk voice orb opens with on-the-spot voice picker", () => !!metrics.talkVoicePickerVisible || "Talk voice picker missing"],
  ["clicking [Meditations] citation jumps directly to that book in the reader", () => !!metrics.jumpedToBook || "citation did not navigate"],
  ["Places tag filter -> Synthesize with Library Brain opens Chat with seeded prompt", () => !!metrics.placesSynthSeeded || "Places synthesis did not prefill prompt"],
];
