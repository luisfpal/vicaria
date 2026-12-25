import { describe, it, expect } from "vitest";
import { youtubeXmlToArticle, extractArticle, articleFromText, buildArticleEpub, cleanTrackingUrl, fetchArticleEpub, xStatusFromUrl, xArticleBlocksToHtml } from "../src/core/article";
import { parseEpubSync } from "../src/core/epub";

// Spotify's small player page, which names the episode and its show in its own data
const spotifyPlayer = (e: object) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity: { type: "episode", id: "x", ...e } } } } } })}</script>`;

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

  it("saves a Spotify episode as its feed's audio, notes and timed transcript, and keeps the content kind", async () => {
    expect(cleanTrackingUrl("https://open.spotify.com/episode/2NQjkLQl?si=abc&utm_source=native-share-menu&sci=xyz"))
      .toBe("https://open.spotify.com/episode/2NQjkLQl");
    const page = spotifyPlayer({ title: "Tobi Lutke: The Skills AI Makes More Valuable", subtitle: "The Knowledge Project", duration: 3600000 });
    const feed = `<rss><channel><title>The Knowledge Project</title><item><title>Tobi Lutke: The Skills AI Makes More Valuable</title>
      <enclosure url="https://cdn.example.com/tobi.mp3" type="audio/mpeg"/><itunes:duration>1:00:05</itunes:duration>
      <description><![CDATA[<p>Shopify CEO Tobi Lutke joins Shane Parrish to discuss AI agents and judgment.</p><p>Sponsors: Applovin, LMNT</p><p>(00:00) Introduction<br>(00:05) The Case for Skeuomorphism</p>]]></description>
      <podcast:transcript url="https://cdn.example.com/tobi.vtt" type="text/vtt"/></item></channel></rss>`;
    const vtt = `WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n<v Shane Parrish>Welcome to the show.\n\n00:00:06.500 --> 00:00:08.000\n<v Tobi Lutke>Great to be here talking about taste and judgment.`;
    const res = await fetchArticleEpub(
      "https://open.spotify.com/episode/2NQjkLQl?si=abc&utm_source=native-share-menu",
      async (u) => {
        if (u.startsWith("https://open.spotify.com/embed/episode/")) return page;
        if (u.includes("itunes.apple.com/search")) return JSON.stringify({ results: [{ collectionName: "The Knowledge Project", feedUrl: "https://feeds.example.com/kp" }] });
        if (u === "https://feeds.example.com/kp") return feed;
        if (u === "https://cdn.example.com/tobi.vtt") return vtt;
        throw new Error("unexpected " + u);
      },
      { allowMedia: true },
    );
    expect(res.sourceKind).toBe("podcast");
    expect(res.needsTranscript).toBe(false);
    const parsed = parseEpubSync(res.bytes, "9988776655443322", Date.now());
    expect(parsed.doc.meta.kind).toBe("podcast");
    expect(parsed.doc.meta.author).toBe("The Knowledge Project");
    expect(parsed.doc.meta.sourceUrl).toBe("https://open.spotify.com/episode/2NQjkLQl");
    expect(parsed.doc.meta.audioUrl).toBe("https://cdn.example.com/tobi.mp3");
    expect(parsed.doc.meta.audioSec).toBe(3605);
    const html = parsed.doc.sections[0].html;
    expect(html).toContain("Spotify · Open original</a>"); // no "↗": iOS draws it as a blue emoji
    expect(html).not.toContain("utm_source");
    expect(html).toContain("Tobi Lutke joins Shane Parrish");
    expect(html).not.toMatch(/Applovin|LMNT/);
    expect(html).toMatch(/id="[^"]*yt-5"[^>]*>The Case for Skeuomorphism/);
    expect(html).toMatch(/id="[^"]*yt-1"[^>]*><b>Shane Parrish:<\/b> Welcome to the show\./);
    expect(html).toMatch(/<b>Tobi Lutke:<\/b> Great to be here/);
  });

  it("saves an episode with no transcript as its notes and chapters, and says one is needed", async () => {
    const res = await fetchArticleEpub("https://podcasts.apple.com/us/podcast/founders/id1141877104?i=1000713212121", async (u) => {
      if (u.includes("itunes.apple.com/lookup")) return JSON.stringify({ results: [
        { wrapperType: "track", kind: "podcast", collectionName: "Founders", feedUrl: "https://feeds.example.com/founders" },
        { wrapperType: "podcastEpisode", trackId: 1000713212121, trackName: "#342 The Lessons of History", episodeUrl: "https://traffic.example.com/342.mp3", trackTimeMillis: 3195600 },
      ] });
      if (u === "https://feeds.example.com/founders") return `<rss><channel><item><title>#342 The Lessons of History</title><enclosure url="https://traffic.example.com/342.mp3?updated=1"/><description>What I learned from reading The Lessons of History.&lt;br&gt;(1:00) A biography of the human species&lt;br&gt;(4:00) Ruthlessly prioritize</description></item></channel></rss>`;
      throw new Error("unexpected " + u);
    }, { allowMedia: true });
    expect(res.needsTranscript).toBe(true);
    const parsed = parseEpubSync(res.bytes, "9988776655443323", Date.now());
    expect(parsed.doc.meta.audioUrl).toBe("https://traffic.example.com/342.mp3?updated=1");
    expect(parsed.doc.sections[0].html).toMatch(/id="[^"]*yt-240"[^>]*>Ruthlessly prioritize/);
    expect(parsed.doc.sections[0].html).toContain("Apple Podcasts · Open original");
  });

  it("names the problem when no feed holds the episode", async () => {
    const page = spotifyPlayer({ title: "A", subtitle: "Gone Show" });
    await expect(fetchArticleEpub("https://open.spotify.com/episode/zzz", async u => u.includes("search") ? JSON.stringify({ results: [] }) : page, { allowMedia: true }))
      .rejects.toMatchObject({ problem: "noEpisode" });
  });

  it("refuses a podcast link, and a video link where YouTube's player cannot be asked (the web version)", async () => {
    const never = async () => { throw new Error("must not fetch"); };
    await expect(fetchArticleEpub("https://open.spotify.com/episode/2NQjkLQl?si=abc", never)).rejects.toMatchObject({ problem: "media" });
    await expect(fetchArticleEpub("https://www.youtube.com/watch?v=dQw4w9WgXcQ", never)).rejects.toMatchObject({ problem: "video" });
    await expect(fetchArticleEpub("https://youtu.be/dQw4w9WgXcQ", never)).rejects.toMatchObject({ problem: "video" });
  });

  it("a YouTube link becomes the transcript in the spoken language, read as prose", async () => {
    const player = JSON.stringify({ videoDetails: { title: "Inside the Mind of a Master Procrastinator | Tim Urban | TED", author: "TED" }, captions: { playerCaptionsTracklistRenderer: { captionTracks: [
      { baseUrl: "https://www.youtube.com/api/timedtext?v=arj7oStGLkU&lang=ar", languageCode: "ar" },
      { baseUrl: "https://www.youtube.com/api/timedtext?v=arj7oStGLkU&lang=en", languageCode: "en" },
      { baseUrl: "https://www.youtube.com/api/timedtext?v=arj7oStGLkU&lang=en&kind=asr", languageCode: "en", kind: "asr" },
    ] } } });
    const srv3 = `<?xml version="1.0" encoding="utf-8" ?><timedtext format="3"><body>
      <p t="0" d="1500">[Music]</p><p t="12645" d="1370">So in college, (Laughter)</p><p t="15349" d="1564">I was a government major,</p>
      <p t="16937" d="2462">which means I had to write
a lot of papers.</p><p t="70000" d="2000">Now, when a normal student writes a paper, they spread the work out.</p></body></timedtext>`;
    const asked: string[] = [];
    const res = await fetchArticleEpub("https://youtu.be/arj7oStGLkU?si=share", async u => { asked.push(u); return srv3; }, { player: async id => { asked.push(`player:${id}`); return player; } });
    expect(asked).toEqual(["player:arj7oStGLkU", "https://www.youtube.com/api/timedtext?v=arj7oStGLkU&lang=en"]); // the written English track, not Arabic or automatic
    const parsed = parseEpubSync(res.bytes, "7788776655443322", Date.now());
    expect(parsed.doc.meta.kind).toBe("video");
    expect(parsed.doc.meta.title).toBe("Inside the Mind of a Master Procrastinator"); // "| Tim Urban | TED" read as speaker and channel
    expect(parsed.doc.meta.author).toBe("Tim Urban");
    expect(parsed.doc.meta.sourceUrl).toBe("https://www.youtube.com/watch?v=arj7oStGLkU");
    const text = parsed.doc.sections[0].blocks.join(" ");
    expect(text).toContain("So in college, I was a government major, which means I had to write a lot of papers.");
    expect(text).not.toMatch(/\[Music\]|Laughter|\d:\d\d/); // no sound cues, no timestamps the voice would read out
    // no caption track at all: refused, never saved as the description
    await expect(fetchArticleEpub("https://youtu.be/arj7oStGLkU", async () => srv3, { player: async () => JSON.stringify({ videoDetails: { title: "x" } }) })).rejects.toMatchObject({ problem: "noCaptions" });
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

  it("reads one <p> that holds a whole essay between <br><br> as its paragraphs (How to Make Wealth)", () => {
    const art = extractArticle(`<html><head><title>How to Make Wealth</title></head><body><table><tr><td><p>
May 2004<br /><br /><i>
(This essay was originally published in <a href="https://example.org/h">Hackers & Painters</a>.)
</i><br /><br />If you wanted to get rich, how would you do it? I think your best bet would be to start or join a startup.<br /><br />
Startups usually involve technology, so much so that the phrase "high-tech startup" is almost redundant.<br />A line of its own.<br /><br /><br />
Lots of people get rich knowing nothing more than that. You don't have to know physics to be a good pitcher.
</p></td></tr></table></body></html>`, "https://paulgraham.com/wealth.html");
    const { blocks, html } = parseEpubSync(buildArticleEpub(art), "pg00112233445567", Date.now()).doc.sections[0];
    const at = (s: string) => blocks.findIndex(b => b.startsWith(s));
    expect([at("(This essay"), at("If you wanted"), at("Startups usually"), at("Lots of people")]).toEqual([1, 2, 3, 4].map(n => n + at("May 2004")));
    expect(blocks[at("Startups usually")]).toBe('Startups usually involve technology, so much so that the phrase "high-tech startup" is almost redundant. A line of its own.');
    const post = parseEpubSync(buildArticleEpub(articleFromText("Post", "First line of the post\nsecond line of it, long enough to keep.", "x")), "pg00112233445568", Date.now()).doc.sections[0].blocks;
    expect(post.some(b => b.includes("the post second line"))).toBe(true);
    expect(html.match(/<p\b/g)?.length).toBe(html.match(/<\/p>/g)?.length);
  });
});

// Failures seen when the 16 built-in essays were saved and listened to (2026-12-06): menus, archive lists, share and
// read-more links, footers and copyright lines were kept and read aloud; titles kept the site's name; authors were
// domains; a 1990s page with no <p> tags could not be read at all.
describe("articles keep the essay and nothing else", () => {
  const essay = Array.from({ length: 6 }, (_, i) => `<p>Paragraph ${i + 1} of the essay has enough words to be real prose about how to do good work over many years.</p>`).join("");
  it("drops menus, archive lists, share and read-more links, footers and copyright lines", () => {
    const html = `<html><head><title>1,000 True Fans | The Technium</title><meta name="author" content="Kevin Kelly"></head><body>
      <div class="content"><p><a href="/feeds">Feeds</a></p><ul><li><a href="/a">Archive »</a></li><li><a href="/b">Most popular postings</a></li></ul>
      <h1>1,000 True Fans</h1>${essay}
      <p><a href="/more">Read More</a></p><p>March 4, 2008 <a href="#c">12 comments</a> <a href="/t">Tweet</a></p>
      <p><a href="/top">Comments Back to Top</a></p><p>© 2023 Kevin Kelly. All rights reserved.</p></div></body></html>`;
    const a = extractArticle(html, "https://kk.org/thetechnium/1000-true-fans/");
    const text = a.bodyHtml.replace(/<[^>]+>/g, " ");
    for (const junk of ["Feeds", "Archive", "Most popular", "Read More", "Tweet", "Back to Top", "©", "comments"]) expect(text).not.toContain(junk);
    expect(text).toContain("Paragraph 6 of the essay");
    expect(a.title).toBe("1,000 True Fans");
    expect(a.author).toBe("Kevin Kelly");
  });
  // seen in the second listening pass (2026-12-07): Orwell's notice and donation appeal, Matuschak's margin notes read
  // in the middle of a sentence and his citation, license and history read after the essay ended
  it("drops a notice paragraph whose every sentence is boilerplate, and keeps prose that mentions copyright", () => {
    const notice = "<p>This material remains under copyright in some jurisdictions, including the US, and is reproduced here with the permission of the Orwell Estate. If you value these resources, please consider making a donation or joining us as a Friend to help maintain them for readers everywhere.</p>";
    const law = "<p>Copyright was meant to reward authors for a limited time. Today it lasts for most of a century, and the essay argues that this length now harms the readers it was meant to serve.</p>";
    const a = extractArticle(`<html><body><article><h1>Politics</h1>${notice}${essay}${law}</article></body></html>`, "https://www.orwellfoundation.com/x/");
    expect(a.bodyHtml).not.toContain("Orwell Estate");
    expect(a.bodyHtml).not.toContain("donation");
    expect(a.bodyHtml).toContain("Copyright was meant to reward");
  });
  it("turns margin notes into footnotes and drops the citation, license and history after the essay", () => {
    const html = `<html><body><article><h1>Why books don't work</h1>${essay}<p>A typical narrative would observe how AI-based learning systems<span class="MarginNoteContainer"><span class="MarginNoteMarker"></span><span class="MarginNote ">For instance, <a href="https://en.wikipedia.org/wiki/Intelligent_tutoring_system">intelligent tutoring systems</a> have long aspired to this.</span></span> could offer automated feedback.</p>
      <h3>Citing this work</h3><blockquote>Andy Matuschak, Why books don't work, San Francisco (2019).</blockquote><h3>License</h3><p>This work is licensed under a Creative Commons license.</p><h3>History</h3><p>This note was first published on May 11, 2019.</p></article></body></html>`;
    const a = extractArticle(html, "https://andymatuschak.org/books/");
    expect(a.bodyHtml).toContain('learning systems<sup><a epub:type="noteref" href="#sn1">1</a></sup> could offer automated feedback.');
    expect(a.bodyHtml).toMatch(/<aside epub:type="footnote" id="sn1"><p>For instance, <a href="https:\/\/en.wikipedia.org\/wiki\/Intelligent_tutoring_system">intelligent tutoring systems<\/a> have long aspired to this.<\/p><\/aside>$/);
    for (const junk of ["Citing this work", "License", "licensed under", "first published"]) expect(a.bodyHtml).not.toContain(junk);
    // in the saved book the note is a real footnote: a tappable number in the sentence, its text out of the flow
    const { doc } = parseEpubSync(buildArticleEpub(a), "a1b2c3d4e5f60709", Date.now());
    expect(doc.stats.noterefs).toBe(1); expect(doc.stats.resolved).toBe(1);
    const out = doc.sections[0].html;
    expect(out).toMatch(/learning systems<sup><a [^>]*class="nref"[^>]*>1<\/a><\/sup> could offer automated feedback\./);
    expect(out).toMatch(/<aside id="s0-sn1"[^>]*hidden><p data-b="\d+">For instance/);
    // the essay's own sections stay, even with a heading of the same name in the middle
    const mid = extractArticle(`<html><body><article><h1>Software</h1><h2>License</h2>${essay}<h2>Why it matters</h2>${essay}</article></body></html>`, "https://example.org/s");
    expect(mid.bodyHtml).toContain("<h2>License</h2>");
  });
  it("takes the title without the site's name and never gives a domain as the author", () => {
    const html = `<html><head><title>Politics and the English Language | The Orwell Foundation</title><meta property="og:site_name" content="The Orwell Foundation"></head><body><article><h1>Politics and the English Language</h1>${essay}</article></body></html>`;
    const a = extractArticle(html, "https://www.orwellfoundation.com/x/");
    expect(a.title).toBe("Politics and the English Language");
    const b = extractArticle(`<html><head><title>How to Do Great Work</title></head><body>${essay}</body></html>`, "https://paulgraham.com/greatwork.html");
    expect(b.author).not.toMatch(/\.(com|org|edu)$/);
  });
  it("never takes someone who left a review for the writer", () => {
    const words = "<p>" + "A page about a thing that many people have reviewed. ".repeat(20) + "</p>";
    const ld = `<script type="application/ld+json">[{"@type":"Review","author":"Pops Callahan","name":"Love it"}]</script>`;
    const page = `<html><head><title>A Thing</title>${ld}</head><body><article><h1>A Thing</h1>${words}</article><section class="reviews"><p class="author">Pops Callahan</p></section></body></html>`;
    expect(extractArticle(page, "https://example.org/thing").author).not.toBe("Pops Callahan");
  });
  it("takes a byline as the author, never a 'by' inside a sentence", () => {
    const prose = `<html><head><title>Machines</title></head><body><article><h1>Machines</h1><p>The method was discovered by Alan Turing in 1936, and it changed what machines could do for the people who used them.</p>${essay}</article></body></html>`;
    expect(extractArticle(prose, "https://example.org/m").author).toBe("");
    const byline = `<html><head><title>Machines</title></head><body><article><h1>Machines</h1><p class="meta">By Grace Hopper</p>${essay}</article></body></html>`;
    expect(extractArticle(byline, "https://example.org/m").author).toBe("Grace Hopper");
  });
  it("reads a 1990s page whose text has no paragraph tags", () => {
    const old = `<title>As We May Think</title><center><h1>As We May Think</h1>by <b>Vannevar Bush</b></center><hr><blockquote>An editor's note of a few sentences that introduces the article to the readers of the magazine.</blockquote>
      ${Array.from({ length: 5 }, (_, i) => `Text block ${i + 1} written as plain lines of an old web page about science and the record of human knowledge, long enough to count.<p>`).join("\n")}`;
    const a = extractArticle(old, "https://www.w3.org/History/1945/vbush/vbush-all.shtml");
    expect(a.title).toBe("As We May Think");
    expect(a.bodyHtml.replace(/<[^>]+>/g, " ")).toContain("Text block 5");
  });
});

import { guessLang } from "../src/core/article";
describe("the language of text with no lang attribute", () => {
  const es = "La paciencia del jardinero no es una virtud que se aprenda en un día. Se trata de volver cada mañana a la tierra, de mirar lo que no ha cambiado y de seguir con el trabajo, porque las raíces crecen donde no se ven.";
  const en = "The patience of a gardener is not a virtue you learn in a day. It is the habit of going back to the soil each morning, of looking at what has not changed, and of doing the work anyway.";
  it("is read from its common words", () => {
    expect(guessLang(es)).toBe("es");
    expect(guessLang(en)).toBe("en");
    expect(guessLang("Ok.", "es")).toBe("es"); // too short to tell: the fallback
  });
  it("is kept when text is pasted (a Spanish article was saved as English until 2026-12-08)", () => {
    expect(articleFromText("Jardines", es).lang).toBe("es");
  });
});

import { articleProblem } from "../src/ui/article-problem";
import { ArticleError } from "../src/core/article";
describe("a link that cannot be saved", () => {
  it("is explained in the reader's language, never as a code or in English by default", () => {
    expect(articleProblem(new ArticleError("media"))).toMatch(/^Podcast links are saved in the desktop and Android apps/);
    expect(articleProblem(new ArticleError("noEpisode"))).toMatch(/public feed/);
    expect(articleProblem(new ArticleError("video"))).toMatch(/desktop and Android apps/);
    expect(articleProblem(new Error(""))).toBe("The link could not be saved.");
  });
});

describe("pages that carry more than the essay", () => {
  it("a MediaWiki page keeps its content and footnotes, not the wiki's header, edit links, page numbers or hatnotes", () => {
    const html = `<html lang="en"><head><title>Essays: First Series/Self-Reliance - Wikisource</title></head><body>
      <div id="siteSub">From Wikisource</div>
      <div class="mw-parser-output">
        <div class="hatnote">For works with similar titles, see Self-Reliance.</div>
        <div id="headertemplate" class="ws-header">Essays: First Series by Ralph Waldo Emerson</div>
        <p><span class="pagenum ws-pagenum">25</span>"Ne te quaesiveris extra."<sup class="reference"><a href="#cite_note-1">[1]</a></sup></p>
        <p>I read the other day some verses written by an eminent painter which were original and not conventional. The soul always hears an admonition in such lines, let the subject be what it may.</p>
        <h2>Notes<span class="mw-editsection">[edit]</span></h2>
        <ol class="references"><li><span class="reference-text">“Do not seek yourself outside yourself.”</span></li></ol>
      </div><div class="catlinks">Hidden category</div></body></html>`;
    const a = extractArticle(html, "https://en.wikisource.org/wiki/Essays:_First_Series/Self-Reliance");
    const text = a.bodyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("Ne te quaesiveris extra");
    expect(text).toContain("Do not seek yourself outside yourself");
    for (const furniture of ["From Wikisource", "similar titles", "Essays: First Series by", "[edit]", "Hidden category", " 25 "]) expect(text).not.toContain(furniture);
  });
  it("an advertising line, a list of translations and a heading left at the end are dropped", () => {
    const body = "To do something well you have to like it. That idea is not exactly novel, and doing what you love is complicated for most of us. ".repeat(3);
    const html = `<html><body><article><p>Want to start a startup? Get funded by <a href="/yc">Y Combinator</a>.</p><p>${body}</p><p>Thanks to Trevor Blackwell for reading drafts of this.</p><p><a>Hebrew Translation</a> <a>Japanese Translation</a></p><h2>Related</h2></article></body></html>`;
    const text = extractArticle(html, "https://paulgraham.com/love.html").bodyHtml.replace(/<[^>]+>/g, " ");
    expect(text).toContain("To do something well");
    expect(text).toContain("Thanks to Trevor Blackwell");
    expect(text).not.toMatch(/Y Combinator|Translation|Related/);
  });
});

describe("a page that ends in a heading, or lists many", () => {
  const p = (w: string) => `<p>${`The ${w} part says something worth reading at some length. `.repeat(6)}</p>`;
  it("keeps every part of the article (John Baez's blog came in as its first lines, the Guardian as nothing)", () => {
    const html = `<html><head><title>Three parts</title></head><body><article>${p("opening")}<h2>One</h2>${p("first")}<h2>Two</h2>${p("second")}<h2>Leave a comment</h2><h3>More stories</h3></article></body></html>`;
    const { bodyHtml } = extractArticle(html, "https://example.org/three");
    for (const w of ["opening", "first", "second"]) expect(bodyHtml).toContain(`The ${w} part`);
    expect(bodyHtml).toMatch(/<h2>Two<\/h2>/);
    expect(bodyHtml).not.toMatch(/Leave a comment|More stories/);
  });
  it("takes no time over headings that follow one another (a report with thirty of them froze the app)", () => {
    const html = `<html><body><article>${p("opening")}${Array.from({ length: 28 }, (_, i) => `<h3>Finding number ${i}</h3>`).join("")}${p("last")}</article></body></html>`;
    const t = performance.now(), { bodyHtml } = extractArticle(html, "https://example.org/list");
    expect(performance.now() - t).toBeLessThan(1000);
    expect(bodyHtml).toContain("Finding number 27"); expect(bodyHtml).toContain("The last part");
  });
});

describe("pages as the big sites write them", () => {
  const p = (w: string, cls = "") => `<p${cls && ` class="${cls}"`}>${`The ${w} part says something worth reading at some length. `.repeat(6)}</p>`;
  const page = (body: string, head = "") => `<html><head><title>A story</title>${head}</head><body>${body}</body></html>`;
  it("Wired and Tom's Hardware call the article itself 'paywall'; a prompt to subscribe is no part of it", () => {
    const { bodyHtml } = extractArticle(page(`<main><article><div>${p("opening")}<div class="body__inner-container">${p("second", "paywall")}${p("third", "paywall")}</div><div id="article-body" class="text-copy paywall-locker">${p("last")}</div><div class="paywall"><p>This post is for paid subscribers. Subscribe to read the rest of it.</p></div></div></article></main>`), "https://www.wired.com/story/x/");
    for (const w of ["opening", "second", "third", "last"]) expect(bodyHtml).toContain(`The ${w} part`);
    expect(bodyHtml).not.toContain("paid subscribers");
  });
  it("Ars Technica cuts one article into several blocks: all of them are the article, the next article is not", () => {
    const { bodyHtml } = extractArticle(page(`<main><article><div class="post-content">${p("first")}</div><div>An ad</div><div class="post-content">${p("second")}</div></article><article><div class="post-content">${p("other")}</div></article></main>`), "https://arstechnica.com/x/");
    expect(bodyHtml).toContain("The first part"); expect(bodyHtml).toContain("The second part"); expect(bodyHtml).not.toContain("The other part");
  });
  it("Quanta does the same with no article around them; the next story's teaser is not one of the pieces", () => {
    const { bodyHtml } = extractArticle(page(`<main><div class="wrap"><div class="post__content">${p("first")}</div></div><div class="ad">An ad</div><div class="post__content">${p("second").repeat(2)}</div><div class="post__content">${p("third")}</div><div class="next-post"><div class="next-post__content"><p>Next article</p><p>Why Does Nature Rhyme?</p></div></div></main>`), "https://www.quantamagazine.org/x");
    for (const w of ["first", "second", "third"]) expect(bodyHtml).toContain(`The ${w} part`);
    expect(bodyHtml.indexOf("The first part")).toBeLessThan(bodyHtml.indexOf("The second part")); expect(bodyHtml).not.toContain("Nature Rhyme");
  });
  it("the post is the post, though a comment under it is longer (LessWrong, whose page comes in blocks a script puts in place)", () => {
    const { bodyHtml } = extractArticle(page(`<div hidden id="S:5"><div class="PostsPage-postContent"><div><div>${p("first")}${p("second")}</div></div></div><div class="CommentsItem-body">${p("comment").repeat(4)}</div></div>`), "https://www.lesswrong.com/posts/x/y");
    expect(bodyHtml).toContain("The first part"); expect(bodyHtml).toContain("The second part"); expect(bodyHtml).not.toContain("The comment part");
  });
  it("Business Insider keeps the article in what it calls a modal, beside a longer list of its other stories", () => {
    const { bodyHtml } = extractArticle(page(`<section class="post-page"><ul>${`<li><a href="https://x.org/1">${"Another story with a long headline to read next. ".repeat(4)}</a></li>`.repeat(12)}</ul><section id="post-body" class="post-body"><div class="image-modal"><section class="post-body-content">${p("first")}${p("second")}</section></div></section></section>`), "https://www.businessinsider.com/x");
    expect(bodyHtml).toMatch(/^<p>The first part/); expect(bodyHtml).toContain("The second part"); expect(bodyHtml).not.toContain("Another story");
  });
  it("words of two boxes, or of two cells, never run into one", () => {
    const { bodyHtml } = extractArticle(page(`<article><div><div>2 May 2023</div><div>Zoe Kleinman</div></div>${p("only")}<table><tr><td>Born</td><td>1918</td></tr><tr><td>Died</td><td>1988</td></tr></table></article>`), "https://www.bbc.com/x");
    expect(bodyHtml).toMatch(/^<p>2 May 2023<\/p><p>Zoe Kleinman<\/p><p>The only part/); expect(bodyHtml).toMatch(/<p>Born 1918<\/p><p>Died 1988<\/p>/);
  });
  it("the author is a name, never the address of a profile", () => {
    const by = (head: string) => extractArticle(page(`<article>${p("only")}</article>`, head), "https://www.theguardian.com/x").author;
    expect(by('<meta property="article:author" content="https://www.theguardian.com/profile/jane-doe"><script type="application/ld+json">{"author":[{"name":"Jane Doe"}]}</script>')).toBe("Jane Doe");
    expect(by('<meta name="author" content="By Zoe Kleinman &amp; Chris Vallance">')).toBe("Zoe Kleinman & Chris Vallance");
  });
  it("a Wikipedia page with a star in its corner is the article all the same, and Wikipedia is its author", () => {
    const html = page(`<div class="mw-indicators"><div class="mw-parser-output"><span><a href="https://en.wikipedia.org/wiki/FA"><img src="star.png"></a></span></div></div><main><div class="mw-parser-output"><div class="hatnote">For other uses, see Feynman (disambiguation).</div><table class="infobox"><tr><td>Born</td><td>1918</td></tr></table>${p("whole")}</div></main>`, '<script type="application/ld+json">{"author":{"@type":"Organization","name":"Contributors to Wikimedia projects"}}</script>');
    const a = extractArticle(html, "https://en.m.wikipedia.org/wiki/Richard_Feynman");
    expect(a.bodyHtml).toMatch(/^<p>The whole part/); expect(a.author).toBe("Wikipedia");
  });
  it("a page that only asks for JavaScript, or for proof of being human, is not an article", () => {
    for (const x of ["JavaScript is not available. We’ve detected that JavaScript is disabled in this browser. Please enable JavaScript or switch to a supported browser to continue using x.com.", "This is an automated check to get rid of most bots. If you have JavaScript enabled, it should redirect you soon, and this page will not be seen again for a while.", "Sorry, you have been blocked. You are unable to access this site. This website is using a security service to protect itself from online attacks and robots."])
      expect(() => extractArticle(page(`<div><p>${x}</p></div>`), "https://example.org/x")).toThrow("closed");
    expect(extractArticle(page(`<article><h1>Enable JavaScript</h1>${p("first")}<p>Then enable JavaScript in the settings of your browser, and load the page again.</p>${p("second")}${p("third")}</article>`), "https://example.org/how").wordCount).toBeGreaterThan(150);
  });

  // distill.pub: 1,857 words of thanks and author lists were saved as the article, and nobody was told
  it("a page that leaves its article to a script says so, and does not save what is left over", () => {
    const thanks = "<h3>Acknowledgments</h3>" + `<p>${"We are deeply grateful to everybody who read a draft of this paper and wrote to us about it. ".repeat(20)}</p>`;
    expect(() => extractArticle(page(`<d-article></d-article><d-appendix>${thanks}</d-appendix><script src="index.bundle.js"></script>`), "https://distill.pub/2021/multimodal-neurons/")).toThrow("closed");
    expect(extractArticle(page(`<article> </article><article>${thanks}</article>`), "https://example.org/x").wordCount).toBeGreaterThan(300); // one empty place among others is a layout
    expect(extractArticle(page(`<article><img src="a.png"></article><main>${thanks}</main>`), "https://example.org/x").wordCount).toBeGreaterThan(300); // a picture first
    // an empty place that is no place for the article: what a machine reads, what is hidden, what stands beside it
    for (const x of ['<meta itemprop="articleBody" content="x">', "<template><article></article></template>", "<aside><article></article></aside>", "<div hidden><article></article></div>", "<div><article class='card'></article></div>"])
      expect(extractArticle(page(`<main>${thanks}${thanks.replace("Acknowledgments", "Dust")}${x}</main>`), "https://example.org/x").wordCount).toBeGreaterThan(300);
  });
  it("a figure that stands beside the text is part of the article, and of its two sizes one is kept", () => {
    const img = (n: string, c: string) => `<img src="/${n}.webp" class="block ${c}" width="1500" height="1000" alt="A man in a gray shirt">`, side = (x: string) => `<aside class="post__aside">${x}</aside>`;
    const a = extractArticle(page(`<article>${p("one")}${side(`<figure><div>${img("wide", "s:hidden m:hidden")}${img("narrow", "l:hidden")}</div><figcaption>Sam Bowman</figcaption></figure>`)}${p("two")}${side(`<h4>Related</h4><p>Ten other stories that you may want to read after this one is over</p><figure>${img("ad", "")}</figure>`)}
      <div class="hidden md:block">${img("big", "")}</div><div class="md:hidden">${img("small", "")}</div>${p("three")}</article>`), "https://example.org/x", true).bodyHtml;
    expect([...a.matchAll(/([a-z]+)\.webp/g)].map(m => m[1])).toEqual(["wide", "big"]); expect(a).toContain("<figcaption>Sam Bowman</figcaption>");
  });
});

describe("auto-captions without punctuation", () => {
  it("still break into paragraphs about a minute long, each with its time", () => {
    const cues = Array.from({ length: 300 }, (_, i) => `<text start="${i * 2}" dur="2">and then we talk about rockets number ${i}</text>`).join("");
    const art = youtubeXmlToArticle(`<transcript>${cues}</transcript>`, { title: "T", author: "A", lang: "en", sourceUrl: "https://www.youtube.com/watch?v=abcdefghijk", timestamps: true });
    const paras = art.bodyHtml.match(/<p id="yt-\d+">/g) || [];
    expect(paras.length).toBeGreaterThanOrEqual(9);
    expect(paras.length).toBeLessThanOrEqual(11);
  });
  it("turn a speaker change (>>) into a paragraph break and never keep the marks", () => {
    const xml = `<transcript><text start="0" dur="2">so the question is</text><text start="25" dur="2">what matters most</text><text start="30" dur="2">&gt;&gt; Taste. It comes down to taste.</text></transcript>`;
    const art = youtubeXmlToArticle(xml, { title: "T", author: "A", lang: "en", sourceUrl: "https://www.youtube.com/watch?v=abcdefghijk", timestamps: true });
    expect(art.bodyHtml).not.toMatch(/&gt;|>>/);
    expect(art.bodyHtml).toContain('<p id="yt-30">Taste. It comes down to taste.</p>');
  });
});

describe("X posts, X Articles, and quoted posts", () => {
  it("recognizes both /status/ and /article/ X URLs", () => {
    expect(xStatusFromUrl("https://x.com/EricJorgenson/article/2121318166517199338")).toEqual({ user: "EricJorgenson", id: "2121318166517199338", isArticle: true });
    expect(xStatusFromUrl("https://x.com/poteto/status/2121417335055831368")).toEqual({ user: "poteto", id: "2121417335055831368" });
  });
  it("renders full X Article blocks (headings, paragraphs, lists, quotes) and imports X Articles as readable offline EPUBs", async () => {
    const html = xArticleBlocksToHtml([
      { type: "header-two", text: "The Core Principle" },
      { type: "unstyled", text: "Live by the sword, die by the sword." },
      { type: "blockquote", text: "You can just do things." },
      { type: "unordered-list-item", text: "First point" },
      { type: "unordered-list-item", text: "Second point" },
    ]);
    expect(html).toContain("<h2>The Core Principle</h2>");
    expect(html).toContain("<blockquote><p>You can just do things.</p></blockquote>");
    expect(html).toContain("<ul>\n<li>First point</li>\n<li>Second point</li>\n</ul>");

    const fxPayload = JSON.stringify({
      tweet: {
        author: { name: "Eric Jorgenson", screen_name: "EricJorgenson" },
        text: "https://x.com/i/article/123",
        article: {
          title: "Who Do You Have to Become to Win?",
          content: {
            blocks: [
              { type: "header-two", text: "Opening" },
              { type: "unstyled", text: "My father used to say this a lot about compounding habits." },
            ],
          },
        },
        quote: {
          author: { name: "Lauris", screen_name: "lauris" },
          text: "Do the thing and come back with a demo.",
        },
      },
    });
    const res = await fetchArticleEpub("https://x.com/EricJorgenson/article/2121318166517199338", async () => fxPayload);
    expect(res.title).toBe("Who Do You Have to Become to Win?");
    const { doc } = parseEpubSync(res.bytes, "xarticle12345678", Date.now());
    expect(doc.meta.kind).toBe("article");
    const allText = doc.sections[0].blocks.join(" ");
    expect(allText).toContain("My father used to say this a lot");
    expect(allText).toContain("Do the thing and come back with a demo.");
  });

  it("folds a slide's words under its picture: kept for search and Ask, not printed as the post twice", async () => {
    const fxPayload = JSON.stringify({ tweet: { text: "How to use Leverage to build generational wealth:", author: { name: "Book Notes" }, media: { all: [{ type: "photo", url: "https://pbs.twimg.com/media/abc.jpg" }] } } });
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), { headers: { "content-type": "image/jpeg" } })) as typeof fetch;
    try {
      const res = await fetchArticleEpub("https://x.com/BookNoteApp/status/2134280092654133323", async () => fxPayload, { describeImages: async () => ["Most people are paid for what they put in.\n\nLeverage lets output grow without effort growing."] });
      const { doc } = parseEpubSync(res.bytes, "xslides123456789", Date.now());
      const html = doc.sections[0].html;
      expect(html).toMatch(/<div data-t="imgtext"><p data-b="\d+">Most people are paid/);
      expect(doc.sections[0].blocks.join(" ")).toContain("Leverage lets output grow");
      expect(html.match(/build generational wealth/g)?.length ?? 0, "the post's first line is the title, said once").toBeLessThanOrEqual(1);
    } finally { globalThis.fetch = realFetch; }
  });

  it("keeps a post's quoted videos as a link each, with their length", async () => {
    const fxPayload = JSON.stringify({ tweet: { text: "Starship flight videos", author: { name: "Elon Musk" }, quote: { url: "https://x.com/SpaceX/status/2105003298692448470", text: "Slow motion views of Flight 14 liftoff", author: { name: "SpaceX" },
      media: { all: [{ type: "video", duration: 150.15 }, { type: "video", duration: 130.2 }] } } } });
    const res = await fetchArticleEpub("https://x.com/elonmusk/status/2105030525132124476", async () => fxPayload);
    const { doc } = parseEpubSync(res.bytes, "xvideo1234567890", Date.now());
    const html = doc.sections[0].html;
    expect(html).toContain("Slow motion views of Flight 14 liftoff");
    expect(html.match(/▶ Video · 2:30/g)?.length).toBe(1);
    expect(html).toContain("▶ Video · 2:10");
    expect(html).toContain('href="https://x.com/SpaceX/status/2105003298692448470"');
    expect(html.match(/Starship flight videos/g)?.length).toBe(1);
  });

  it("keeps an X Article's dividers, inline pictures, bold, italics and links, as X marked them", async () => {
    const entityMap = [
      { key: "0", value: { type: "DIVIDER", data: {} } },
      { key: "1", value: { type: "MEDIA", data: { mediaItems: [{ mediaId: "77" }] } } },
      { key: "2", value: { type: "LINK", data: { url: "https://ouros.energy/" } } },
    ];
    const blocks = [
      { type: "unstyled", text: "Ask yourself: \u201cWho would I have to become?\u201d", inlineStyleRanges: [{ style: "Bold", offset: 14, length: 29 }] },
      { type: "atomic", text: " ", entityRanges: [{ key: 0, offset: 0, length: 1 }] },
      { type: "atomic", text: " ", entityRanges: [{ key: 1, offset: 0, length: 1 }] },
      { type: "unstyled", text: "We back Ouros and The \u200b\u200bWebsite\u200b\u200b too, quietly.", entityRanges: [{ key: 2, offset: 8, length: 5 }], inlineStyleRanges: [{ style: "Italic", offset: 39, length: 7 }] },
      { type: "header-two", text: "Go find users", inlineStyleRanges: [{ style: "Bold", offset: 0, length: 13 }] },
    ];
    const html = xArticleBlocksToHtml(blocks, entityMap, id => (id === "77" ? { href: "img-100.jpg", alt: "" } : null));
    expect(html).toContain("<p>Ask yourself: <strong>\u201cWho would I have to become?\u201d</strong></p>");
    expect(html).toContain("<hr/>");
    expect(html).toContain('<figure><img src="img-100.jpg" alt=""/></figure>');
    expect(html).toContain('We back <a href="https://ouros.energy/">Ouros</a> and The Website too, <em>quietly</em>.');
    expect(html).toContain("<h2>Go find users</h2>");
    expect(html).not.toMatch(/\u200b/);

    const fx = JSON.stringify({ tweet: { author: { name: "Eric" }, text: "", article: {
      title: "Win", content: { blocks, entityMap },
      media_entities: [{ media_id: "77", media_info: { original_img_url: "https://pbs.twimg.com/media/ABC.jpg" } }],
    } } });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
    const realFetch = globalThis.fetch;
    const asked: string[] = [];
    globalThis.fetch = (async (u: string) => { asked.push(String(u)); return new Response(jpeg, { headers: { "content-type": "image/jpeg" } }); }) as typeof fetch;
    try {
      const res = await fetchArticleEpub("https://x.com/EricJorgenson/article/2121318166517199338", async () => fx);
      const { doc } = parseEpubSync(res.bytes, "xarticleimgs0001", Date.now());
      expect(asked.some(u => u.includes("pbs.twimg.com/media/ABC"))).toBe(true);
      expect(doc.sections[0].html).toMatch(/<img[^>]+img-100\.jpg/);
      expect(doc.sections[0].html).toContain("https://ouros.energy/");
    } finally { globalThis.fetch = realFetch; }
  });

  it("embeds Vision-transcribed slide text as searchable figcaptions on X photo carousels", async () => {
    const png1x1 = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
      0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
      0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
      0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const fxPayload = JSON.stringify({
      code: 200,
      tweet: {
        text: "4 mental models from Charlie Munger:",
        author: { name: "Book Note", screen_name: "BookNoteApp" },
        media: {
          photos: [
            { url: "https://pbs.twimg.com/media/slide1.png" },
            { url: "https://pbs.twimg.com/media/slide2.png" },
          ],
        },
      },
    });
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () => ({
      ok: true,
      headers: { get: () => "image/png" },
      arrayBuffer: async () => png1x1.buffer,
    })) as unknown as typeof fetch;
    try {
      const res = await fetchArticleEpub(
        "https://x.com/BookNoteApp/status/2121318166517199339",
        async () => fxPayload,
        {
          describeImages: async (imgs) => {
            expect(imgs).toHaveLength(2);
            return [
              "Inversion: avoid stupidity before seeking brilliance.",
              "Circle of competence: know the perimeter of what you understand.",
            ];
          },
        },
      );
      const { doc } = parseEpubSync(res.bytes, "xslides123456789", Date.now());
      const allText = doc.sections[0].blocks.join(" ");
      expect(allText).toContain("Inversion: avoid stupidity before seeking brilliance.");
      expect(allText).toContain("Circle of competence: know the perimeter of what you understand.");
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});

import { pickCaptionTrack } from "../src/core/article";
describe("YouTube caption track selection", () => {
  it("picks the Spanish track for a Spanish video instead of alphabetically-first Arabic", () => {
    const tracks = [
      { baseUrl: "https://yt/ar", languageCode: "ar" },
      { baseUrl: "https://yt/de", languageCode: "de" },
      { baseUrl: "https://yt/es", languageCode: "es" },
      { baseUrl: "https://yt/fr", languageCode: "fr" },
    ];
    const picked = pickCaptionTrack(tracks, {
      title: "El trabajo duro te condena a la pobreza (¡Nadie te lo dijo!) | Schopenhauer",
      description: "La pregunta incómoda sobre tu dinero y cómo pensar en la libertad.",
    });
    expect(picked?.languageCode).toBe("es");
  });

  it("prefers a human-written track over ASR in the same language, and respects defaultTrackIndex", () => {
    const tracks = [
      { baseUrl: "https://yt/ar", languageCode: "ar" },
      { baseUrl: "https://yt/es-asr", languageCode: "es", kind: "asr" },
      { baseUrl: "https://yt/es-man", languageCode: "es" },
    ];
    expect(pickCaptionTrack(tracks, { title: "El trabajo duro" })?.baseUrl).toBe("https://yt/es-man");
    expect(pickCaptionTrack(
      [{ baseUrl: "https://yt/ar", languageCode: "ar" }, { baseUrl: "https://yt/ja", languageCode: "ja" }],
      { title: "Test", defaultTrackIndex: 1 },
    )?.languageCode).toBe("ja");
  });

  it("still picks Arabic when the video title itself is Arabic", () => {
    const tracks = [
      { baseUrl: "https://yt/ar", languageCode: "ar" },
      { baseUrl: "https://yt/en", languageCode: "en" },
    ];
    expect(pickCaptionTrack(tracks, { title: "اسمح لي أن أبدأ بسؤال مزعج عن المال" })?.languageCode).toBe("ar");
  });

  it("reads an English video in English when one line of its description is Russian (3Blue1Brown, dubbed)", () => {
    const codes = ["ar", "zh", "de", "en", "en:asr", "fr", "ru", "es", "uk"];
    const tracks = codes.map(c => { const [l, k] = c.split(":"); return { baseUrl: `https://yt/${c}`, languageCode: l, ...(k ? { kind: k } : {}) }; });
    const description = "What are the neurons, why are there layers, and what is the math underlying it?\n\n" +
      "Звуковая дорожка на русском языке: Влад Бурмистров.\n\nThanks to these viewers for their contributions to translations";
    const hint = { title: "But what is a neural network? | Deep learning chapter 1", description };
    expect(pickCaptionTrack(tracks, hint)?.baseUrl).toBe("https://yt/en");
    expect(pickCaptionTrack(tracks.filter(t => t.kind !== "asr"), hint)?.languageCode).toBe("en");
  });

  it("follows the spoken language of the auto captions over a misleading title", () => {
    const tracks = [{ baseUrl: "https://yt/es", languageCode: "es" }, { baseUrl: "https://yt/en-asr", languageCode: "en", kind: "asr" }, { baseUrl: "https://yt/en", languageCode: "en" }];
    expect(pickCaptionTrack(tracks, { title: "¿Por qué? El trabajo duro te condena" })?.baseUrl).toBe("https://yt/en");
  });

  it("picks Spanish instead of alphabetically-first Arabic when multiple ASR tracks exist", () => {
    const tracks = [
      { baseUrl: "https://yt/ar-asr", languageCode: "ar", kind: "asr" },
      { baseUrl: "https://yt/en-asr", languageCode: "en", kind: "asr" },
      { baseUrl: "https://yt/es-asr", languageCode: "es", kind: "asr" },
    ];
    const picked = pickCaptionTrack(tracks, {
      title: "El trabajo duro te condena a la pobreza (¡Nadie te lo dijo!) | Schopenhauer",
      description: "La pregunta incómoda sobre tu dinero y cómo pensar en la libertad.",
    });
    expect(picked?.languageCode).toBe("es");
  });
});
