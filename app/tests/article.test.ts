import { describe, it, expect } from "vitest";
import { extractArticle, articleFromText, buildArticleEpub } from "../src/core/article";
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
});
