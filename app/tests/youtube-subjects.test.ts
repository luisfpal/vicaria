import { describe, it, expect, vi } from "vitest";
import { analyzeSource, inferSubject, inferSubjects, thinkerOf } from "../src/core/subjects";
import { formatTimestamp } from "../src/core/timestamp";
import { parseDescriptionChapters, youtubeXmlToArticle, fetchArticleEpub, pickAudioStreamUrl } from "../src/core/article";
import { ideaBooks, graphOf } from "../src/core/ideas";
import { readFileSync } from "node:fs";
import { encodeWavBytes } from "../src/core/wav";
import { renderAnswer } from "../src/ai/render";
import { extractVideoQuestions, transcribeYouTubeWithGemini, firstPrinciplesVideoPrompt } from "../src/ai/youtube";
import { systemPrompt } from "../src/ai/ask";
import { setKey } from "../src/ai/providers";
import { computeVideoResume } from "../src/core/listen-state";
import { unzipSync, strFromU8 } from "fflate";

describe("subject vs. author resolution", () => {
  it("distinguishes the real thinker/subject from biographers, compilers, and YouTube channels", () => {
    expect(inferSubject("Steve Jobs", "Walter Isaacson")).toBe("Steve Jobs");
    expect(inferSubject("Benjamin Franklin: An American Life", "Walter Isaacson")).toBe("Benjamin Franklin");
    expect(inferSubject("The Almanack of Naval Ravikant", "Eric Jorgenson")).toBe("Naval Ravikant");
    expect(inferSubject("The Book of Elon", "Eric Jorgenson")).toBe("Elon Musk");
    expect(inferSubject("Poor Charlie's Almanack", "Peter D. Kaufman")).toBe("Charlie Munger");
    expect(inferSubject("El arte de ver lo que otros no ven | Schopenhauer", "La Mente y el Mundo")).toBe("Arthur Schopenhauer");
    expect(inferSubject("The Autobiography of Benjamin Franklin", "Benjamin Franklin")).toBeNull();
    expect(inferSubject("Meditations", "Marcus Aurelius")).toBeNull();

    expect(thinkerOf("Steve Jobs", "Walter Isaacson")).toBe("Steve Jobs");
    expect(thinkerOf("Meditations", "Marcus Aurelius")).toBe("Marcus Aurelius");
    expect(thinkerOf("El arte de ver lo que otros no ven | Schopenhauer", "La Mente y el Mundo")).toBe("Arthur Schopenhauer");
  });
});

describe("YouTube chaptered transcripts, Gemini native video understanding, and video Ask", () => {
  it("parses description chapters, attaches id='yt-sec' timestamps without polluting spoken text, and formats timestamps", () => {
    const desc = [
      "Ten lessons from Schopenhauer.",
      "0:00 Intro",
      "02:05 Lesson 1: Character never changes",
      "1:02:15 The eleventh lesson",
    ].join("\n");
    const chapters = parseDescriptionChapters(desc);
    expect(chapters).toEqual([
      { at: 0, title: "Intro" },
      { at: 125, title: "Lesson 1: Character never changes" },
      { at: 3735, title: "The eleventh lesson" },
    ]);
    expect(formatTimestamp(125)).toBe("2:05");
    expect(formatTimestamp(3735)).toBe("1:02:15");

    const xml = `<timedtext format="3"><body>
      <p t="2000"><s>Frankfurt in the nineteenth century.</s></p>
      <p t="126000"><s>Character reveals itself in small actions.</s></p>
    </body></timedtext>`;
    const art = youtubeXmlToArticle(xml, {
      title: "El arte de ver | Schopenhauer",
      author: "La Mente y el Mundo",
      lang: "en",
      sourceUrl: "https://www.youtube.com/watch?v=U35Ufbup_m0",
      chapters: chapters.slice(0, 2),
    });
    expect(art.bodyHtml).toContain('<h2 id="yt-0">Intro</h2>');
    expect(art.bodyHtml).toContain('<p id="yt-2">Frankfurt in the nineteenth century.</p>');
    expect(art.bodyHtml).toContain('<h2 id="yt-125">Lesson 1: Character never changes</h2>');
    expect(art.bodyHtml).toContain('<p id="yt-126">Character reveals itself in small actions.</p>');
    // Timestamps never appear as spoken words inside <p> text
    expect(art.bodyHtml).not.toContain("[2:05]");
  });

  it("falls back to Gemini 2.5 Flash native YouTube video understanding when captions are missing or on web", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
    });
    setKey("gemini", "AIza-fake-gemini-key");

    let sentPayload: Record<string, unknown> = {};
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sentPayload = JSON.parse(String(init?.body || "{}"));
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                title: "El arte de ver lo que otros no ven | Schopenhauer",
                author: "La Mente y el Mundo",
                lang: "es",
                sections: [
                  {
                    heading: "La distancia del puercoespín",
                    atSeconds: 225,
                    paragraphs: [{ atSeconds: 225, text: "Arthur Schopenhauer explica cómo mantener una distancia prudente para convivir sin herirse mutuamente." }],
                  },
                ],
              }),
            }],
          },
        }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;

    const res = await transcribeYouTubeWithGemini("U35Ufbup_m0", {}, "es", mockFetch);
    expect(res?.title).toContain("Schopenhauer");
    expect(res?.bodyHtml).toContain('<h2 id="yt-225">La distancia del puercoespín</h2>');
    expect(res?.bodyHtml).toContain('<p id="yt-225">');
    const parts = (sentPayload.contents as { parts: { file_data?: { file_uri: string } }[] }[])[0].parts;
    expect(parts[0].file_data?.file_uri).toBe("https://www.youtube.com/watch?v=U35Ufbup_m0");

    // fetchArticleEpub succeeds on Web when transcribeVideo is provided even with no native player
    const epub = await fetchArticleEpub("https://m.youtube.com/watch?v=U35Ufbup_m0", async () => "", {
      transcribeVideo: async (id, meta) => transcribeYouTubeWithGemini(id, meta, "es", mockFetch),
    });
    expect(epub.sourceKind).toBe("youtube");
    expect(epub.bytes.length).toBeGreaterThan(500);
    vi.unstubAllGlobals();
  });

  it("renders clickable [MM:SS] timestamp chips, builds video starter cards, and credits subject in systemPrompt", () => {
    const html = renderAnswer("The porcupine rule starts at [3:45] and returns at [1:02:15].", { videoTimestamps: true });
    expect(html).toContain('data-sec="225"');
    expect(html).toContain("▶ 3:45");
    expect(html).toContain('data-sec="3735"');
    expect(html).toContain("▶ 1:02:15");

    const qs = extractVideoQuestions("Schopenhauer", ["Intro", "Porcupine distance rule", "The 11th lesson"], "en");
    // no "Explain the jargon" card: every answer explains its terms already (ask.ts)
    expect(qs.length).toBe(4);
    expect(qs.some(q => /jargon/i.test(q.label))).toBe(false);
    expect(qs[0].prompt).toBe(firstPrinciplesVideoPrompt("en"));
    expect(qs[2].label).toContain("Porcupine distance rule");

    const sys = systemPrompt(
      { id: "v1", title: "El arte de ver lo que otros no ven | Schopenhauer", author: "La Mente y el Mundo", kind: "video" },
      { mode: "book", whole: true },
    );
    expect(sys).toContain("this video");
    expect(sys).toContain("about Arthur Schopenhauer");
    expect(sys).toContain("every technical term, name or reference is explained in passing the first time it appears");
  });

  it("extracts compact InnerTube audio stream for zero-API-key Whisper fallback and supports watch-first save without captions", async () => {
    const pick = pickAudioStreamUrl({
      streamingData: {
        adaptiveFormats: [
          { url: "https://rr1---sn.googlevideo.com/videoplayback?itag=251", mimeType: 'audio/webm; codecs="opus"', bitrate: 130000 },
          { url: "https://rr1---sn.googlevideo.com/videoplayback?itag=139", mimeType: 'audio/mp4; codecs="mp4a.40.5"', bitrate: 48800 },
          { url: "https://rr1---sn.googlevideo.com/videoplayback?itag=140", mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128000 },
        ],
      },
    });
    expect(pick?.bitrate).toBe(48800);
    expect(pick?.mime).toContain("audio/mp4");

    // Tier 2 zero-API-key audio transcription fallback triggers when captions are absent
    let sawAudioUrl = "";
    const epubWhisper = await fetchArticleEpub("https://www.youtube.com/watch?v=U35Ufbup_m0", async () => "", {
      player: async () => JSON.stringify({
        videoDetails: { title: "Captionless Talk | Feynman", author: "Physics Archive" },
        streamingData: { adaptiveFormats: [{ url: "https://rr1---sn.googlevideo.com/audio", mimeType: "audio/mp4", bitrate: 48800 }] },
      }),
      transcribeAudio: async (streamPick, meta) => {
        sawAudioUrl = streamPick.url;
        return {
          title: meta.title || "Talk",
          author: meta.author || "YouTube",
          lang: "en",
          bodyHtml: '<p id="yt-0">First principles means boiling things down to fundamental truths.</p>',
          wordCount: 10,
        };
      },
    });
    expect(sawAudioUrl).toBe("https://rr1---sn.googlevideo.com/audio");
    expect(epubWhisper.sourceKind).toBe("youtube");

    // Tier 4 watch-first save works on Web with zero API key and zero captions via noembed metadata
    const epubWatchOnly = await fetchArticleEpub(
      "https://m.youtube.com/watch?v=U35Ufbup_m0",
      async u => u.includes("noembed.com")
        ? JSON.stringify({ title: "El arte de ver lo que otros no ven | Schopenhauer", author_name: "La Mente y el Mundo" })
        : "",
      { allowWatchOnly: true },
    );
    expect(epubWatchOnly.sourceKind).toBe("youtube");
    expect(epubWatchOnly.title).toContain("Schopenhauer");
    expect(epubWatchOnly.bytes.length).toBeGreaterThan(300);
  });

  it("a video saved before its transcript keeps what it is about, not the sponsors, links and plugs of its description", async () => {
    const shortDescription = [
      "Why do some empires last for centuries? A walk through Rome, Venice and the Ottomans.",
      "Thanks to our sponsor NordVPN: go to nordvpn.com/history for 70% off.",
      "Get my new book, out now: https://example.com/book",
      "0:00 Intro\n4:12 Rome",
    ].join("\n\n");
    const epub = await fetchArticleEpub("https://www.youtube.com/watch?v=U35Ufbup_m0", async () => "", {
      player: async () => JSON.stringify({ videoDetails: { title: "Why Empires Last", author: "History Channel", shortDescription } }),
      allowWatchOnly: true,
    });
    const text = Object.entries(unzipSync(epub.bytes)).filter(([n]) => /\.x?html$/.test(n)).map(([, b]) => strFromU8(b)).join(" ");
    expect(text).toContain("Why do some empires last for centuries?");
    expect(text).not.toMatch(/NordVPN|new book|example\.com/);
  });

  it("applies universal 10s video resume rewind and bakes natural audiobook breath silence into WAV buffers", () => {
    const now = 1_700_000_000_000;
    expect(computeVideoResume({ sec: 240, updatedAt: now - 60_000 }, now)).toEqual({ sec: 230, rewound: true });
    expect(computeVideoResume({ sec: 240, updatedAt: now - 5_000 }, now)).toEqual({ sec: 230, rewound: true });
    expect(computeVideoResume({ sec: 8, updatedAt: now - 60_000 }, now)).toEqual({ sec: 0, rewound: true });

    const pcm = new Float32Array(2400); // 100 ms at 24 kHz
    const dry = encodeWavBytes(pcm, 24000, 0);
    const padded = encodeWavBytes(pcm, 24000, 440);
    // 440 ms at 24 kHz = 10,560 samples * 2 bytes = 21,120 extra bytes of zero-amplitude breath
    expect(padded.length - dry.length).toBe(Math.round(24000 * 0.44) * 2);
  });
});

describe("scaled 3-way thinker vs. author vs. ideas-only engine (1,000+ mixed sources)", () => {
  it("separates biographies, curators, essayists, YouTube channels, podcasts, and X handles accurately", () => {
    // Biographies & compilations -> subject-first
    const jobs = analyzeSource({ title: "Steve Jobs", author: "Walter Isaacson", kind: "book" });
    expect(jobs.focus).toBe("subject-first");
    expect(jobs.mentors).toEqual(["Steve Jobs"]);

    const naval = analyzeSource({ title: "The Almanack of Naval Ravikant", author: "Eric Jorgenson", kind: "book" });
    expect(naval.focus).toBe("subject-first");
    expect(naval.mentors).toEqual(["Naval Ravikant"]);

    const senra = analyzeSource({ title: "Founders #312: Sam Walton", author: "David Senra", kind: "podcast" });
    expect(senra.focus).toBe("subject-first");
    expect(senra.mentors).toEqual(["Sam Walton"]);

    const parrishInterview = analyzeSource({ title: "The Knowledge Project: Richard Rumelt on Strategy", author: "Shane Parrish", kind: "podcast" });
    expect(parrishInterview.focus).toBe("subject-first");
    expect(parrishInterview.mentors).toContain("Richard Rumelt");

    // Original thinkers -> author-and-ideas
    const pg = analyzeSource({ title: "How to Do Great Work", author: "Paul Graham", kind: "article" });
    expect(pg.focus).toBe("author-and-ideas");
    expect(pg.mentors).toEqual(["Paul Graham"]);

    const parrishOwn = analyzeSource({ title: "The Great Mental Models", author: "Shane Parrish", kind: "book" });
    expect(parrishOwn.focus).toBe("author-and-ideas");
    expect(parrishOwn.mentors).toEqual(["Shane Parrish"]);

    // YouTube channels: thinker extracted when present, ideas-only when faceless
    const sch = analyzeSource({ title: "El arte de ver lo que otros no ven | Schopenhauer", author: "La Mente y el Mundo", kind: "video" });
    expect(sch.focus).toBe("subject-first");
    expect(sch.mentors).toEqual(["Arthur Schopenhauer"]);

    const veritasium = analyzeSource({ title: "Why Gravity Is Not a Force", author: "Veritasium", kind: "video" });
    expect(veritasium.focus).toBe("ideas-only");
    expect(veritasium.mentors).toEqual([]);

    const stanfordJobs = analyzeSource({ title: "Steve Jobs' 2005 Stanford Commencement Address", author: "Stanford", kind: "video" });
    expect(stanfordJobs.focus).toBe("subject-first");
    expect(stanfordJobs.mentors).toEqual(["Steve Jobs"]);

    // Random X handles -> ideas-only (never pollute mentors!)
    const xRand = analyzeSource({ title: "Why small teams beat giants in AI", author: "@techbro99", kind: "post", sourceUrl: "https://x.com/techbro99/status/1" });
    expect(xRand.focus).toBe("ideas-only");
    expect(xRand.mentors).toEqual([]);

    // Paired subjects in podcast/video titles
    expect(inferSubjects("Walter Isaacson: Elon Musk & Steve Jobs", "Lex Fridman")).toEqual(["Elon Musk", "Steve Jobs"]);
  });

  it("scales cleanly to 1,000 mixed items and connects YouTube videos to books by shared thinker without noisy channel edges", () => {
    const t0 = performance.now();
    const mk = (id: string, title: string, author: string, kind: "book" | "article" | "video" | "post", words = 2000) =>
      ({ id, title, author, kind, format: "epub", words, added: 1, bytes: 1, language: "en" } as unknown as Parameters<typeof ideaBooks>[0][number]);
    const lib = [
      mk("yt-schop", "El arte de ver lo que otros no ven | Schopenhauer", "La Mente y el Mundo", "video", 4000),
      mk("bk-schop", "The Wisdom of Life", "Arthur Schopenhauer", "book", 42000),
      mk("xp-1", "Compound habits over a decade", "@anon_builder_42", "post", 400),
      mk("xp-2", "Why distribution beats code", "@anon_builder_42", "post", 500),
    ];
    for (let i = 0; i < 996; i++) {
      const kind = (["book", "article", "video", "post"] as const)[i % 4];
      const author = kind === "post" ? `@user_${i}` : kind === "video" ? "Philosophy Channel Daily" : kind === "article" ? "Paul Graham" : "Walter Isaacson";
      const title = kind === "book" ? `Lessons from Marcus Aurelius Vol ${i}` : kind === "video" ? `How Physics Explains Entropy ${i}` : `Essay on Systems Thinking ${i}`;
      lib.push(mk(`item-${i}`, title, author, kind));
    }
    const ideas = ideaBooks(lib, {});
    const g = graphOf(ideas);
    const ms = performance.now() - t0;

    expect(ideas.length).toBe(1000);
    expect(ms).toBeLessThan(300);
    // Searching "Arthur Schopenhauer" finds the Spanish YouTube video!
    expect(ideas[0].key).toContain("arthur schopenhauer");
    // The Schopenhauer YouTube video and Schopenhauer book are linked in the graph!
    const hasSchopEdge = g.edges.some(([a, b]) => (a === 0 && b === 1) || (a === 1 && b === 0));
    expect(hasSchopEdge).toBe(true);
    // Two unrelated X posts by the same random handle are NOT linked by fake author edge
    const hasHandleEdge = g.edges.some(([a, b]) => (a === 2 && b === 3) || (a === 3 && b === 2));
    expect(hasHandleEdge).toBe(false);
  });
});

describe("a title is a person only with evidence", () => {
  // "Salary Negotiation" and "Founder Mode" were offered as people to learn from: 14 of the 94 essays Discover lists
  it("no essay Discover offers is taken for a person", () => {
    const src = readFileSync("src/core/essays.ts", "utf8"), list = src.slice(src.indexOf("export const ESSAY_PICKS"), src.indexOf("// What the list knows"));
    const essays = [...list.matchAll(/\["https?:[^"]+", "([^"]+)", "([^"]+)"/g)];
    expect(essays.length).toBeGreaterThan(80);
    expect(essays.flatMap(m => inferSubjects(m[1], m[2]))).toEqual([]);
  });
  it.each(["Compound Interest, Slowly: the Most Patient Force in Your Life", "Bad Blood: Secrets and Lies, a story", "Natural Selection: Life explained", "Silent Spring: the story", "Linear Algebra: The mind of math", "Pale Blue Dot: A story of space"])("%s names nobody", title => expect(inferSubjects(title, "Some Channel")).toEqual([]));
  it.each([["Florence Nightingale: A Biography", "Florence Nightingale"], ["Founders #312: Sam Walton", "Sam Walton"], ["Alexander Fleming: The story of penicillin", "Alexander Fleming"], ["Reed Hastings: building Netflix, a founder story", "Reed Hastings"], ["Barbara McClintock: A Life", "Barbara McClintock"], ["J. Robert Oppenheimer: A Life", "J. Robert Oppenheimer"]])("%s is about %s", (title, who) => expect(inferSubjects(title, "Somebody Else")).toContain(who));
});
