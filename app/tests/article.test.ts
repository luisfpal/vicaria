import { describe, it, expect } from "vitest";
import { extractArticle, articleFromText, buildArticleEpub, cleanTrackingUrl, formatPodcastShowNotes, parseTranscriptToHtml, fetchArticleEpub } from "../src/core/article";
import { parseEpubSync } from "../src/core/epub";

describe("Substack and web article offline EPUB importer", () => {
  it("extracts clean prose from a Substack-style page, stripping scripts, nav, subscribe walls, and trackers", () => {
    const html = `<!doctype html>
<html lang="en">
<head>
  <title>Mental Models | Substack</title>
  <meta property="og:title" content="Mental Models That Compound" />
  <meta name="author" content="Shane Parrish" />
  <script>window.evilTracker = 1;</script>
</head>
<body>
  <header><nav><a href="/">Home</a><button>Subscribe</button></nav></header>
  <main>
    <div class="available-content">
      <h1>Mental Models That Compound</h1>
      <p>Building a latticework of mental models lets you see clearly when everyone else is guessing in the dark.</p>
      <p>Start with inversion: instead of asking how to guarantee success, ask what would guarantee failure and avoid it relentlessly.</p>
      <div class="subscribe-widget"><p>Enter your email to subscribe now!</p></div>
      <blockquote><p>Tell me where I am going to die, so I never go there.</p></blockquote>
      <img src="https://evil.test/pixel.gif" />
      <script>alert("xss")</script>
    </div>
  </main>
  <footer><p>Copyright footer</p></footer>
</body>
</html>`;

    const art = extractArticle(html, "https://example.substack.com/p/mental-models");
    expect(art.title).toBe("Mental Models That Compound");
    expect(art.author).toBe("Shane Parrish");
    expect(art.wordCount).toBeGreaterThan(25);
    expect(art.bodyHtml).toContain("latticework of mental models");
    expect(art.bodyHtml).toContain("inversion");
    expect(art.bodyHtml).not.toMatch(/subscribe now|evilTracker|alert\(|pixel\.gif|Copyright footer/i);

    // Packages into a real EPUB 3 that Vicaria's parseEpubSync reads cleanly
    const epubBytes = buildArticleEpub(art);
    const parsed = parseEpubSync(epubBytes, "a1b2c3d4e5f60708", Date.now());
    expect(parsed.doc.meta.title).toBe("Mental Models That Compound");
    expect(parsed.doc.meta.author).toBe("Shane Parrish");
    expect(parsed.doc.sections.length).toBe(1);
    expect(parsed.doc.sections[0].blocks.join(" ")).toContain("inversion");
    expect(parsed.doc.sections[0].html).not.toMatch(/<script|evil\.test/i);
  });

  it("turns pasted plain text and markdown headings into a clean EPUB", () => {
    const raw = `## Why Speed and Quality Belong Together

Moving fast without quality creates rework. Moving slowly in the name of perfection creates irrelevance.

> The real golden mean is moving fast intelligently while raising quality at the same time.`;
    const art = articleFromText("Speed and Quality", raw, "Brad Jacobs");
    expect(art.title).toBe("Speed and Quality");
    expect(art.bodyHtml).toContain("<h3>Why Speed and Quality Belong Together</h3>");
    expect(art.bodyHtml).toContain("<blockquote>");

    const epub = buildArticleEpub(art);
    const parsed = parseEpubSync(epub, "1122334455667788", Date.now());
    expect(parsed.doc.meta.title).toBe("Speed and Quality");
    expect(parsed.doc.meta.author).toBe("Brad Jacobs");
    expect(parsed.doc.stats.words).toBeGreaterThan(20);
  });

  it("strips tracking params, cleans Spotify podcast show notes, parses speaker transcripts, and preserves content kind", async () => {
    expect(cleanTrackingUrl("https://open.spotify.com/episode/2NQjkLQl?si=abc&utm_source=native-share-menu&sci=xyz"))
      .toBe("https://open.spotify.com/episode/2NQjkLQl");

    const rawNotes = `Shopify CEO Tobi Lutke joins Shane Parrish to discuss AI agents and judgment.
----- Chapters: () Introduction () The Case for Skeuomorphism () River Internal AI
----- Thank you to the sponsors for this episode: +Applovin +LMNT
More episodes like this: HomeSearchYour Library`;
    const { summaryHtml, chaptersHtml } = formatPodcastShowNotes(rawNotes);
    expect(summaryHtml).toContain("Tobi Lutke joins Shane Parrish");
    expect(summaryHtml).not.toMatch(/Applovin|LMNT|More episodes like this|HomeSearch/i);
    expect(chaptersHtml).toContain("The Case for Skeuomorphism");
    expect(chaptersHtml).toContain("River Internal AI");

    const vtt = `WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nShane Parrish: Welcome to the show.\n\n00:00:04.500 --> 00:00:08.000\nTobi Lutke: Great to be here talking about taste and judgment.`;
    const trHtml = parseTranscriptToHtml(vtt);
    expect(trHtml).toContain("<strong>Shane Parrish:</strong> Welcome to the show.");
    expect(trHtml).toContain("<strong>Tobi Lutke:</strong> Great to be here");

    const res = await fetchArticleEpub(
      "https://open.spotify.com/episode/2NQjkLQl?si=abc&utm_source=native-share-menu",
      async (u) => {
        if (u.includes("oembed")) return JSON.stringify({ title: "Tobi Lutke: The Skills AI Makes More Valuable" });
        if (u.includes("open.spotify.com/episode/")) {
          return `<html><head><meta property="og:title" content="Tobi Lutke: The Skills AI Makes More Valuable"/><meta property="og:description" content="Listen to this episode from The Knowledge Project on Spotify. ${rawNotes.replace(/"/g, "'")}"/></head><body></body></html>`;
        }
        if (u.includes("itunes.apple.com")) return JSON.stringify({ results: [] });
        return "";
      },
      { allowMedia: true },
    );
    expect(res.sourceKind).toBe("podcast");
    const parsed = parseEpubSync(res.bytes, "9988776655443322", Date.now());
    expect(parsed.doc.meta.kind).toBe("podcast");
    expect(parsed.doc.meta.author).toBe("The Knowledge Project");
    expect(parsed.doc.meta.sourceUrl).toBe("https://open.spotify.com/episode/2NQjkLQl");
    expect(parsed.doc.sections[0].html).toContain("Spotify · Open original");
    expect(parsed.doc.sections[0].html).not.toContain("utm_source");
  });

  it("general import refuses Spotify and YouTube links with a clear message", async () => {
    const never = async () => { throw new Error("must not fetch"); };
    await expect(fetchArticleEpub("https://open.spotify.com/episode/2NQjkLQl?si=abc", never)).rejects.toThrow(/text articles and essays/);
    await expect(fetchArticleEpub("https://www.youtube.com/watch?v=dQw4w9WgXcQ", never)).rejects.toThrow(/text articles and essays/);
    await expect(fetchArticleEpub("https://youtu.be/dQw4w9WgXcQ", never)).rejects.toThrow(/text articles and essays/);
  });

  it("wraps <br><br>-delimited essays (Paul Graham style) into real <p data-b> blocks", () => {
    const pgHtml = `<html><head><title>How to Do Great Work</title></head><body><table><tr><td><font size="2" face="verdana">
July 2023<br><br>
If you collected lists of techniques for doing great work in a lot of different fields, what would the intersection look like? I decided to find out by making it.<br><br>
The first step is to decide what to work on. The work you choose needs to have three qualities: natural aptitude, deep interest, and scope.<br><br>
<blockquote>The best lack all conviction, while the worst<br>Are full of passionate intensity.</blockquote><br><br>
[21] Derived from Linus Pauling's advice to have many ideas.
</font></td></tr></table></body></html>`;

    const art = extractArticle(pgHtml, "https://paulgraham.com/greatwork.html");
    expect(art.title).toBe("How to Do Great Work");
    expect(art.bodyHtml).toContain("<p>July 2023</p>");
    expect(art.bodyHtml).toContain("<p>If you collected lists of techniques");
    expect(art.bodyHtml).toContain("<p>The first step is to decide what to work on.");
    expect(art.bodyHtml).toContain("<blockquote>The best lack all conviction");
    expect(art.bodyHtml).toContain("<p>[21] Derived from Linus Pauling");

    const parsed = parseEpubSync(buildArticleEpub(art), "pg00112233445566", Date.now());
    const blocks = parsed.doc.sections[0].blocks;
    expect(blocks.some(b => b.includes("If you collected lists"))).toBe(true);
    expect(blocks.some(b => b.includes("The first step is to decide"))).toBe(true);
    expect(blocks.some(b => b.includes("The best lack all conviction"))).toBe(true);
    expect(blocks.some(b => b.includes("Derived from Linus Pauling"))).toBe(true);
  });
});
