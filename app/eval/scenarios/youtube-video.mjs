// End-to-end Zen YouTube Cinema, Zero-Key Watch-First, Conversation Save & Delete,
// and Full Ideas View (Tree / List / Graph / Library Brain) dogfood scenario.
let metrics = {};

export default async ({ page, ctx, base, note, shot }) => {
  const errors = [];
  const geminiCalls = [];
  const llmCalls = [];
  page.on("pageerror", e => errors.push("PAGEERROR: " + e.message));
  page.on("console", msg => {
    const t = msg.text();
    if (msg.type() === "error" && !/update\.json|youtube-nocookie/.test(t)) errors.push("CONSOLE: " + t);
  });
  page.on("response", res => {
    if (res.status() >= 400 && !/update\.json|youtube-nocookie/.test(res.url())) {
      errors.push(`HTTP ${res.status()} ${res.url()}`);
    }
  });
  await ctx.route("**/update.json", r => r.fulfill({ status: 200, headers: { "content-type": "application/json" }, body: "{}" }));

  await ctx.route("https://www.youtube-nocookie.com/**", r => r.fulfill({
    status: 200,
    headers: { "content-type": "text/html" },
    body: "<!doctype html><html><body style='margin:0;background:#0a0a0a;color:#eee;font:14px -apple-system,system-ui;display:grid;place-items:center;height:100vh'><div>Distraction-free YouTube Cinema</div></body></html>",
  }));
  const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  await ctx.route("https://i.ytimg.com/**", r => r.fulfill({ status: 200, headers: { "content-type": "image/png" }, body: tinyPng }));
  await ctx.route("https://noembed.com/**", r => {
    const u = r.request().url();
    const isJobs = u.includes("UF8uR6Z6KLc");
    return r.fulfill({
      status: 200,
      headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
      body: JSON.stringify(isJobs
        ? { title: "Steve Jobs' 2005 Stanford Commencement Address", author_name: "Stanford" }
        : { title: "El arte de ver lo que otros no ven | Schopenhauer", author_name: "La Mente y el Mundo" }),
    });
  });

  await ctx.route("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash*", async route => {
    const url = route.request().url();
    const body = JSON.parse(route.request().postData() || "{}");
    geminiCalls.push({ url, body });
    if (url.includes("streamGenerateContent")) {
      const sse = `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "## Visual & spoken breakdown\n\nAt [3:45] the slide shows Schopenhauer's **porcupine dilemma**: move too close and spines hurt; stay too far and you freeze.\n\nFOLLOWUPS: How does this apply to teamwork? | What is the 11th lesson? | Contrast with Marcus Aurelius" }] } }] })}\n\n`;
      await route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "access-control-allow-origin": "*" }, body: sse });
      return;
    }
    const transcriptJson = {
      title: "El arte de ver lo que otros no ven | Schopenhauer",
      author: "La Mente y el Mundo",
      lang: "es",
      sections: [
        {
          heading: "El carácter no cambia con promesas",
          atSeconds: 15,
          paragraphs: [
            { atSeconds: 15, text: "Arthur Schopenhauer observaba a las personas con la frialdad de un naturalista. El carácter real no se mide en promesas sino en pequeños actos repetidos cuando nadie vigila." },
          ],
        },
        {
          heading: "La distancia del puercoespín",
          atSeconds: 225,
          paragraphs: [
            { atSeconds: 225, text: "En invierno, dos puercoespines buscan calor pero se pinchan si se acercan demasiado. La cortesía es la distancia óptima para convivir sin herirse." },
          ],
        },
        {
          heading: "La undécima lección",
          atSeconds: 980,
          paragraphs: [
            { atSeconds: 980, text: "Ver con lucidez evita el engaño, pero la lucidez sin afecto conduce a la soledad. La undécima lección es distinguir prudencia de cinismo." },
          ],
        },
      ],
    };
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
      body: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(transcriptJson) }] } }] }),
    });
  });

  await ctx.route("https://api.openai.com/v1/models", async route => {
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
      body: JSON.stringify({ data: [{ id: "gpt-4o-mini" }] }),
    });
  });
  await ctx.route("https://api.openai.com/v1/chat/completions", async route => {
    const body = JSON.parse(route.request().postData() || "{}");
    llmCalls.push(body);
    const reply = "## First-principles summary\n\nSchopenhauer argues that human character is stable, so small everyday actions predict major choices better than grand promises [0.1]. At [3:45] he introduces the **porcupine dilemma**: keeping measured distance preserves warmth without mutual harm.\n\nFOLLOWUPS: What is the 11th lesson? | How does this compare to Stoicism? | Turn this into 3 daily rules";
    const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\ndata: [DONE]\n\n`;
    await route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "access-control-allow-origin": "*" }, body: sse });
  });

  await ctx.addInitScript(() => {
    localStorage.setItem("vic:ai:active", "openai");
    localStorage.setItem("vic:aikey:openai", "sk-eval-fake-key");
  });

  // 0. Zero-API-key Watch-First save (NO Gemini key set!): save Steve Jobs Stanford Commencement video!
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.locator("header.bar nav a", { hasText: /Discover/i }).click();
  await page.waitForSelector(".artcard input[type=url]");
  await page.locator(".artcard input[type=url]").fill("https://youtu.be/UF8uR6Z6KLc");
  await page.locator(".artcard form button.btn").click();
  await page.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 12000 });
  await page.waitForSelector(".yt-dock iframe", { timeout: 8000 });
  const zeroKeySavedTitle = await page.locator(".yt-zen-card h1").innerText();

  // Add Gemini key for the second video + navigate via in-app back/Settings link (SPA) to add "Steve Jobs" to Mentors
  await page.evaluate(() => localStorage.setItem("vic:aikey:gemini", "AIza-eval-fake-key"));
  await page.locator(".rbar a.icon").first().click();
  await page.waitForSelector("header.bar nav a");
  await page.locator("header.bar nav a", { hasText: /Settings/i }).click();
  await page.locator(".setnav-row", { hasText: /Thoughts and lessons/i }).click();
  await page.waitForSelector(".wprefs");
  await page.locator(".wprefs form input[type=text]").fill("Steve Jobs");
  await page.locator(".wprefs form button").click();
  await page.waitForSelector(".wprefs .chips .chip", { hasText: "Steve Jobs" });

  // 1. Save Schopenhauer video via Discover
  await page.locator("header.bar nav a", { hasText: /Discover/i }).click();
  await page.waitForSelector(".artcard input[type=url]");
  await page.locator(".artcard input[type=url]").fill("https://m.youtube.com/watch?v=U35Ufbup_m0");
  await page.locator(".artcard form button.btn").click();
  await page.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 12000 });
  await page.waitForSelector(".yt-dock iframe", { timeout: 8000 });
  await page.waitForTimeout(300);

  // Verify watch-first Zen default (transcript hidden by default!)
  const transcriptHiddenByDefault = await page.locator(".pagewrap").evaluate(el => el.hasAttribute("hidden"));
  await shot("video-zen-watch-first");

  // 2. Test Cinema Focus Mode (portrait letterboxing / landscape fullscreen)
  await page.locator(".yt-controls button", { hasText: /Focus/i }).click();
  await page.waitForSelector(".yt-dock.cinema");
  await page.waitForTimeout(200);
  const cinemaActive = await page.locator(".yt-dock.cinema").isVisible();
  await shot("video-cinema-focus");
  await page.locator(".yt-cinema-bar button", { hasText: /Exit focus/i }).click();
  await page.waitForSelector(".yt-controls");

  // 3. Test 1-tap speed cycler (1x -> 1.25x -> 1.5x), CC toggle, and Transcript expand
  await page.locator(".yt-controls .yt-rate").click();
  await page.locator(".yt-controls .yt-rate").click();
  const savedYtRate = await page.evaluate(() => localStorage.getItem("vic:yt:rate"));
  await page.locator(".yt-controls button", { hasText: /^CC$/ }).click();
  const savedYtCc = await page.evaluate(() => localStorage.getItem("vic:yt:cc"));
  await page.locator(".yt-controls button", { hasText: /Transcript/i }).click();
  await page.waitForTimeout(200);

  const playerStats = await page.evaluate(() => {
    const iframe = document.querySelector(".yt-dock iframe");
    const tsEls = [...document.querySelectorAll("[data-yt-ts]")];
    return {
      src: iframe?.getAttribute("src") || "",
      tsCount: tsEls.length,
      firstTs: tsEls[0]?.getAttribute("data-yt-ts") || "",
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
    };
  });

  // 4. Open Ask about this video -> verify 5 clean prompt cards + crisp human user bubble + clickable [3:45] seek + Gemini direct watch + persist + DELETE conversation!
  await page.locator(".yt-controls button", { hasText: /^Ask$/i }).click();
  await page.waitForSelector(".video-ask-cards");
  await page.waitForTimeout(200);
  const cardCount = await page.locator(".video-ask-card").count();
  const geminiToggleVisible = await page.locator(".askscope button", { hasText: /Watch video \(Gemini\)/i }).isVisible();
  await shot("video-ask-cards");

  await page.locator(".video-ask-card").first().click();
  await page.waitForSelector("button.cite.ts", { timeout: 8000 });
  const userBubbleText = (await page.locator(".turn.me p").first().innerText()).trim();
  const tsChipSec = await page.locator("button.cite.ts").first().getAttribute("data-sec");
  await page.locator("button.cite.ts").first().click();
  await shot("video-ask-answer");

  // Toggle Watch video (Gemini) and ask directly
  await page.locator(".askscope button", { hasText: /Watch video \(Gemini\)/i }).click();
  await page.locator(".askbox textarea").fill("What diagram appears at 3:45?");
  await page.locator(".askbox button.btn").click();
  await page.waitForSelector(".turn.ai:nth-of-type(4)", { timeout: 8000 });
  const geminiVisionUri = geminiCalls.find(c => c.url.includes("streamGenerateContent"))
    ?.body?.contents?.[0]?.parts?.[0]?.file_data?.file_uri || "";

  // Close & reopen Ask -> verify saved conversation persisted
  await page.locator(".panel .ptop button").click();
  await page.locator(".rbar button.ask").click();
  await page.waitForSelector(".turn.ai");
  const savedTurnsCount = await page.locator(".turns .turn").count();

  // Delete conversation via Clear -> close & reopen Ask -> verify deletion persisted!
  await page.locator(".convtools button", { hasText: /Clear/i }).click();
  await page.waitForSelector(".video-ask-cards");
  await page.locator(".panel .ptop button").click();
  await page.locator(".rbar button.ask").click();
  await page.waitForSelector(".video-ask-cards");
  const turnsAfterDelete = await page.locator(".turns .turn").count();
  await page.locator(".panel .ptop button").click();

  // 5. Full Ideas stress check: navigate via in-app back/Ideas link (SPA) -> Tree -> List -> Graph -> Chat (Library Brain)
  await page.locator(".rbar a.icon").first().click();
  await page.waitForSelector("header.bar nav a");
  await page.locator("header.bar nav a", { hasText: /Ideas/i }).click();
  await page.waitForSelector(".page.ideas");
  await page.waitForTimeout(300);
  const treeVisible = await page.locator(".page.ideas").isVisible();

  await page.locator(".page.ideas .seg button", { hasText: /^List$/i }).click();
  await page.waitForTimeout(250);
  await page.locator(".page.ideas button.chip", { hasText: /Videos/i }).click();
  await page.locator(".page.ideas input[type=search]").fill("Arthur Schopenhauer");
  await page.waitForTimeout(200);
  const listFoundSchopenhauer = await page.locator(".page.ideas").innerText().then(tx => /Schopenhauer/i.test(tx));

  // Switch to Graph while Videos filter was active, search a book -> verify NO false "No matches" bug
  await page.locator(".page.ideas .seg button", { hasText: /^Graph$/i }).click();
  await page.locator(".page.ideas input[type=search]").fill("Meditations");
  await page.waitForTimeout(450);
  const graphFalseNoMatch = await page.locator(".page.ideas p.muted", { hasText: /Nothing matches/i }).isVisible().catch(() => false);
  await page.locator(".page.ideas input[type=search]").fill("");
  await page.waitForTimeout(350);
  await shot("ideas-graph-zen");

  // Switch to Chat (Library Brain) -> verify Mentors & Subject-vs-Author flow into Sources & system prompt
  await page.locator(".page.ideas .seg button", { hasText: /^Chat$/i }).click();
  await page.waitForSelector(".libchat");
  await page.locator(".libchat-head button", { hasText: /items/i }).click();
  await page.waitForSelector(".libchat-sources");
  await page.locator(".libchat-sources", { hasText: /Steve Jobs/i }).waitFor({ timeout: 5000 }).catch(() => {});
  const sourcesText = await page.locator(".libchat-sources").innerText();
  const sourcesHasMentor = /Steve Jobs/i.test(sourcesText);
  await shot("brain-sources-mentors");

  await page.locator(".libchat-composer textarea").fill("Connect Steve Jobs, Schopenhauer, and Marcus Aurelius.");
  await page.locator(".libchat-composer button.btn").click();
  await page.waitForSelector(".libchat-stream .turn.ai .answer", { timeout: 8000 });
  const brainSystem = String(llmCalls[llmCalls.length - 1]?.messages?.[0]?.content || "");
  const brainHasMentors = /Steve Jobs/i.test(brainSystem) && /People the reader wants to learn from/i.test(brainSystem);
  const brainHasSchopenhauerSubject = /about Arthur Schopenhauer/i.test(brainSystem);

  metrics = {
    zeroKeySavedTitle,
    transcriptHiddenByDefault,
    cinemaActive,
    savedYtRate,
    savedYtCc,
    playerStats,
    cardCount,
    geminiToggleVisible,
    userBubbleText,
    tsChipSec,
    geminiVisionUri,
    savedTurnsCount,
    turnsAfterDelete,
    treeVisible,
    listFoundSchopenhauer,
    graphFalseNoMatch,
    sourcesHasMentor,
    brainHasMentors,
    brainHasSchopenhauerSubject,
    errors,
  };
  note("youtube-video-metrics.json", JSON.stringify(metrics, null, 2));
};

export const checks = [
  ["zero console, page, or HTTP errors", () => metrics.errors?.length === 0 ? true : metrics.errors?.join("; ")],
  ["zero horizontal overflow on video reader", () => metrics.playerStats?.overflow === false],
  ["zero-API-key Watch-First saves YouTube video cleanly without captions or keys", () => /Steve Jobs/i.test(metrics.zeroKeySavedTitle || "") || metrics.zeroKeySavedTitle],
  ["watch-first Zen layout hides transcript by default and Cinema Focus mode works cleanly", () => (metrics.transcriptHiddenByDefault === true && metrics.cinemaActive === true) || JSON.stringify({ hidden: metrics.transcriptHiddenByDefault, cinema: metrics.cinemaActive })],
  ["isolated youtube-nocookie player persists 1.5x speed, CC captions toggle, and clickable transcript timestamps", () => (metrics.playerStats?.src?.includes("youtube-nocookie.com/embed/U35Ufbup_m0") && metrics.savedYtRate === "1.5" && metrics.savedYtCc === "1" && metrics.playerStats?.tsCount >= 4) || JSON.stringify({ rate: metrics.savedYtRate, cc: metrics.savedYtCc, ts: metrics.playerStats?.tsCount })],
  ["Video Ask shows 5 clean cards, human bubble label, Gemini toggle, and clickable [3:45] timestamp seek", () => (metrics.cardCount === 5 && metrics.geminiToggleVisible && metrics.tsChipSec === "225" && metrics.userBubbleText === "First-principles summary") || JSON.stringify({ cards: metrics.cardCount, bubble: metrics.userBubbleText, sec: metrics.tsChipSec })],
  ["Gemini Watch sends exact YouTube URL, conversation persists on reload, and Clear deletes cleanly", () => (metrics.geminiVisionUri === "https://www.youtube.com/watch?v=U35Ufbup_m0" && metrics.savedTurnsCount === 4 && metrics.turnsAfterDelete === 0) || JSON.stringify({ uri: metrics.geminiVisionUri, saved: metrics.savedTurnsCount, afterDel: metrics.turnsAfterDelete })],
  ["Ideas Tree/List/Graph/Brain integrate YouTube videos, Mentors (Steve Jobs), and Subject-vs-Author (Schopenhauer) cleanly", () => (metrics.treeVisible && metrics.listFoundSchopenhauer && metrics.graphFalseNoMatch === false && metrics.sourcesHasMentor && metrics.brainHasMentors && metrics.brainHasSchopenhauerSubject) || JSON.stringify({ list: metrics.listFoundSchopenhauer, graphBug: metrics.graphFalseNoMatch, mentors: metrics.brainHasMentors, subj: metrics.brainHasSchopenhauerSubject })],
];
