import { describe, expect, it } from "vitest";
import {
  appleHint, appleIds, cuesToHtml, feedItems, feedsFromSearch, isPodcastEpisodeUrl, matchEpisode, notesLines, notesSummary,
  parseDuration, parseTranscript, pickTranscript, resolveEpisode, spotifyEpisodeId, spotifyHint, spreadTimes,
} from "../src/core/podcast-source";

// The shape of Spotify's public episode page (2026-12): the show only in "Show · Episode" and in the description
const SPOTIFY = `<html><head>
<meta name="description" content="Listen to this episode from The Long Table on Spotify. A historian on how cities feed themselves.OUTLINE:(00:00) - Introduction(07:54) - Grain(1:03:11) - Ports"/>
<meta name="music:duration" content="5400"/>
<meta name="music:release_date" content="2026-09-17T00:42:00Z"/>
<meta property="og:title" content="#88 &#x2013; Bread, Ports &amp; Power"/>
<meta property="og:description" content="The Long Table · Episode"/>
<meta property="og:image" content="https://i.scdn.co/image/abc"/>
<script type="application/ld+json">[{"@type":"PodcastEpisode","name":"#88 – Bread, Ports & Power"}]</script>
</head><body></body></html>`;

const FEED = `<?xml version="1.0"?><rss xmlns:itunes="x" xmlns:podcast="y" xmlns:content="z"><channel><title>The Long Table</title>
<item><title><![CDATA[#89 – Salt]]></title><pubDate>Wed, 24 Sep 2026 10:00:00 GMT</pubDate>
<enclosure url="https://cdn.example.com/89.mp3" length="1" type="audio/mpeg"/><itunes:duration>01:30:00</itunes:duration></item>
<item><title>#88 &#8211; Bread, Ports &amp; Power</title><pubDate>Wed, 17 Sep 2026 00:40:00 GMT</pubDate>
<enclosure url="http://cdn.example.com/88.mp3?x=1" length="1" type="audio/mpeg"/><itunes:duration>5431</itunes:duration>
<content:encoded><![CDATA[<p>A historian on how cities feed themselves.</p><p>Sponsors: Acme</p><p>(00:00) Introduction<br/>(07:54) Grain</p>]]></content:encoded>
<podcast:transcript url="https://cdn.example.com/88.txt" type="text/plain"/>
<podcast:transcript url="https://cdn.example.com/88.vtt" type="text/vtt" language="en"/>
<itunes:image href="https://cdn.example.com/88.jpg"/></item>
<item><title>#88 Bonus: Bread Q&amp;A</title><pubDate>Thu, 18 Sep 2026 00:40:00 GMT</pubDate><enclosure url="https://cdn.example.com/88b.mp3"/></item>
</channel></rss>`;

describe("podcast links", () => {
  it("knows Spotify and Apple episode links, and nothing else", () => {
    expect(spotifyEpisodeId("https://open.spotify.com/episode/082a1V6nazH9ZZqskV1vfz?si=abc")).toBe("082a1V6nazH9ZZqskV1vfz");
    expect(appleIds("https://podcasts.apple.com/us/podcast/founders/id1141877104?i=1000713212121")).toEqual({ showId: "1141877104", episodeId: "1000713212121" });
    expect(isPodcastEpisodeUrl("https://podcasts.apple.com/us/podcast/founders/id1141877104")).toBe(false);
    expect(isPodcastEpisodeUrl("https://open.spotify.com/show/2MAi0BvDc6GTFvKFPXnkCL")).toBe(false);
    expect(isPodcastEpisodeUrl("https://example.com/episode/1")).toBe(false);
  });

  it("reads the show name from Spotify's page (the old regex on og:description found nothing)", () => {
    const h = spotifyHint(SPOTIFY)!;
    expect(h.title).toBe("#88 – Bread, Ports & Power");
    expect(h.show).toBe("The Long Table");
    expect(h.durationSec).toBe(5400);
    expect(h.date).toBe(Date.parse("2026-09-17T00:42:00Z"));
    expect(h.notes!.startsWith("A historian")).toBe(true);
  });

  it("parses durations in every form feeds use", () => {
    expect(parseDuration("01:30:00")).toBe(5400);
    expect(parseDuration("62:03")).toBe(3723);
    expect(parseDuration("3723")).toBe(3723);
    expect(parseDuration("")).toBeUndefined();
    expect(parseDuration("abc")).toBeUndefined();
  });

  it("reads a feed's items: CDATA, entities, http made https, transcripts, images", () => {
    const items = feedItems(FEED);
    expect(items.map(i => i.title)).toEqual(["#89 – Salt", "#88 – Bread, Ports & Power", "#88 Bonus: Bread Q&A"]);
    expect(items[1].audioUrl).toBe("https://cdn.example.com/88.mp3?x=1");
    expect(items[1].durationSec).toBe(5431);
    expect(items[1].transcripts.map(t => t.type)).toEqual(["text/plain", "text/vtt"]);
    expect(items[1].image).toBe("https://cdn.example.com/88.jpg");
    expect(pickTranscript(items[1].transcripts)!.url).toBe("https://cdn.example.com/88.vtt");
  });

  it("matches the episode by title, confirmed by date and length, never the bonus with a similar name", () => {
    const items = feedItems(FEED);
    expect(matchEpisode(spotifyHint(SPOTIFY)!, items)!.audioUrl).toContain("/88.mp3");
    // a retitled episode still matches when the date and length agree
    expect(matchEpisode({ title: "Bread, Ports and Power (with a historian)", show: "x", date: Date.parse("2026-09-17T00:00:00Z"), durationSec: 5400 }, items)!.audioUrl).toContain("/88.mp3");
    // a different show with a similar title does not
    expect(matchEpisode({ title: "Power", show: "x" }, items)).toBeNull();
  });

  it("finds the show's feed in Apple's directory, the exact name first", () => {
    const json = JSON.stringify({ results: [{ collectionName: "Relentless Pursuit", feedUrl: "https://a.example/rss" }, { collectionName: "Relentless", feedUrl: "http://b.example/rss" }, { collectionName: "No feed" }] });
    expect(feedsFromSearch(json, "Relentless")).toEqual(["https://b.example/rss", "https://a.example/rss"]);
  });

  it("reads Apple's lookup: the show's feed and the episode's own file", () => {
    const json = JSON.stringify({ results: [
      { wrapperType: "track", kind: "podcast", collectionId: 1, collectionName: "Founders", feedUrl: "https://feeds.example/founders" },
      { wrapperType: "podcastEpisode", trackId: 42, trackName: "#342 The Lessons of History", episodeUrl: "https://traffic.example/342.mp3", trackTimeMillis: 3195600, releaseDate: "2024-03-24T00:00:00Z" },
    ] });
    const h = appleHint(json, { showId: "1", episodeId: "42" })!;
    expect(h).toMatchObject({ title: "#342 The Lessons of History", show: "Founders", durationSec: 3196, audioUrl: "https://traffic.example/342.mp3", feedUrl: "https://feeds.example/founders" });
  });

  it("resolves a Spotify link to the feed's audio, trying each feed until one holds the episode", async () => {
    const asked: string[] = [];
    const text = async (u: string) => {
      asked.push(u);
      if (u.startsWith("https://open.spotify.com/")) return SPOTIFY;
      if (u.includes("itunes.apple.com/search")) return JSON.stringify({ results: [{ collectionName: "The Long Table", feedUrl: "https://wrong.example/rss" }, { collectionName: "The Long Table", feedUrl: "https://right.example/rss" }] });
      if (u === "https://wrong.example/rss") return "<rss><channel><item><title>Other</title><enclosure url=\"https://x/1.mp3\"/></item></channel></rss>";
      if (u === "https://right.example/rss") return FEED;
      throw new Error("unexpected " + u);
    };
    const ep = (await resolveEpisode("https://open.spotify.com/episode/abc123?si=z", { text }))!;
    expect(ep.audioUrl).toBe("https://cdn.example.com/88.mp3?x=1");
    expect(ep.show).toBe("The Long Table");
    expect(ep.feedUrl).toBe("https://right.example/rss");
    expect(ep.sourceUrl).toBe("https://open.spotify.com/episode/abc123?si=z");
    expect(asked.some(u => u.includes("term=The%20Long%20Table"))).toBe(true);
  });

  it("follows Spotify's short share link to the episode, and saves it under the episode's own address", async () => {
    const text = async (u: string) => {
      if (u === "https://spotify.link/6tpneu0iVIb") return '<meta property="og:url" content="https://open.spotify.com/episode/4FGbK3JPx54D3MuFGm2cmA">';
      if (u.startsWith("https://open.spotify.com/")) return SPOTIFY;
      if (u.includes("itunes.apple.com/search")) return JSON.stringify({ results: [{ collectionName: "The Long Table", feedUrl: "https://right.example/rss" }] });
      if (u === "https://right.example/rss") return FEED;
      throw new Error("unexpected " + u);
    };
    expect(isPodcastEpisodeUrl("https://spotify.link/6tpneu0iVIb")).toBe(true);
    const ep = (await resolveEpisode("https://spotify.link/6tpneu0iVIb", { text }))!;
    expect(ep.sourceUrl).toBe("https://open.spotify.com/episode/4FGbK3JPx54D3MuFGm2cmA");
    expect(await resolveEpisode("https://spotify.link/x", { text: async () => "<html>a playlist</html>" })).toBeNull();
  });

  it("gives up honestly when no feed has the episode", async () => {
    const text = async (u: string) => u.startsWith("https://open.spotify.com/") ? SPOTIFY : u.includes("search") ? JSON.stringify({ results: [] }) : "";
    expect(await resolveEpisode("https://open.spotify.com/episode/abc", { text })).toBeNull();
  });
});

describe("podcast transcripts", () => {
  it("reads WebVTT with voice tags and SRT", () => {
    const vtt = "WEBVTT\n\n1\n00:00:00.371 --> 00:00:03.371\n<v SPEAKER_01>So a new essay came out.\n\n2\n00:01:03.714 --> 00:01:07.908\n<v SPEAKER_02>And one idea &amp; another.\n";
    expect(parseTranscript(vtt, "text/vtt")).toEqual([
      { at: 0.371, speaker: "SPEAKER_01", text: "So a new essay came out." },
      { at: 63.714, speaker: "SPEAKER_02", text: "And one idea & another." },
    ]);
    const srt = "1\n00:00:01,000 --> 00:00:02,000\nHello there.\n\n2\n01:00:00,500 --> 01:00:02,000\nLate line.\n";
    expect(parseTranscript(srt, "application/x-subrip").map(c => c.at)).toEqual([1, 3600.5]);
  });

  it("reads Podcasting 2.0 JSON and plain text with speaker lines", () => {
    expect(parseTranscript(JSON.stringify({ segments: [{ startTime: 2, speaker: "Ana", body: "Hola." }] }), "application/json")).toEqual([{ at: 2, speaker: "Ana", text: "Hola." }]);
    const txt = "John Collison\nDo you want to go head-to-head?\n\nNik Storonsky\nYeah.\n\n[00:01:02] Ana: Timed line.\n\nLex Fridman (1:02:03): Another.";
    expect(parseTranscript(txt, "text/plain")).toEqual([
      { speaker: "John Collison", text: "Do you want to go head-to-head?" },
      { speaker: "Nik Storonsky", text: "Yeah." },
      { at: 62, speaker: "Ana", text: "Timed line." },
      { at: 3723, speaker: "Lex Fridman", text: "Another." },
    ]);
  });

  it("spreads times over the episode when the transcript has none", () => {
    const cues = spreadTimes([{ text: "a".repeat(100) }, { text: "b".repeat(300) }], 400);
    expect(cues.map(c => c.at)).toEqual([0, 100]);
  });

  it("writes paragraphs that seek: one per turn, names shown once, generic labels hidden, chapters in place", () => {
    const html = cuesToHtml([
      { at: 0, speaker: "Ana", text: "Hello." },
      { at: 5, speaker: "Ana", text: "Still me." },
      { at: 9, speaker: "Bo", text: "Hi <there>." },
      { at: 70, speaker: "SPEAKER_01", text: "Generic." },
      { at: 200, speaker: "SPEAKER_01", text: "Long." },
    ], [{ at: 60, title: "Part two" }]);
    expect(html).toBe([
      `<p id="yt-0"><b>Ana:</b> Hello. Still me.</p>`,
      `<p id="yt-9"><b>Bo:</b> Hi &lt;there&gt;.</p>`,
      `<h2 id="yt-60">Part two</h2>`,
      `<p id="yt-70">Generic.</p>`,
      `<p id="yt-200">Long.</p>`,
    ].join("\n"));
  });

  it("keeps the notes a person reads and drops sponsors, links and the outline", () => {
    expect(notesSummary("<p>A historian on cities.</p><p>Second thought.</p><p>Sponsors: Acme</p><p>More</p>")).toEqual(["A historian on cities.", "Second thought."]);
    expect(notesSummary("Andrew Scull is a historian.<br><br>(00:00) Intro")).toEqual(["Andrew Scull is a historian."]);
    // Lex Fridman's notes, as his feed has them
    expect(notesSummary("<p>Andrew Scull is a historian of psychiatry.</p><p>Thank you for listening ❤ Check out our sponsors: https://lexfridman.com/sponsors/ep502-sc</p><p>See below for timestamps, transcript, and to give feedback.</p><p>Transcript:<br>https://lexfridman.com/andrew-scull-transcript</p>")).toEqual(["Andrew Scull is a historian of psychiatry."]);
    expect(notesSummary("<p>My new book, “Own Or Be Owned”, is all about building a business so good it doesn't need you. More profit, less pain. It's out NOW.</p><p><a href=\"https://x.y/b\">Grab it here!</a></p><p>David Senra studies the lives of the greatest founders.</p>")).toEqual(["David Senra studies the lives of the greatest founders."]);
    expect(notesSummary("<p>Tickets for the live tour are on sale now.</p><p>Leave us a review on Apple Podcasts.</p><p>A conversation about our first book club, and what it taught us.</p>")).toEqual(["A conversation about our first book club, and what it taught us."]);
    expect(notesLines("OUTLINE:(00:00) - Introduction(01:07) - Sponsors").split("\n")).toEqual(["OUTLINE:", "(00:00) - Introduction", "(01:07) - Sponsors"]);
  });
});
