import { describe, expect, it } from "vitest";
import { linksIn } from "../src/core/same-source";
import { fileKey, sourceKey } from "../src/core/source-key";

describe("sourceKey: the same thing shared again is recognised before any fetch", () => {
  it("an X post by its id, whatever the host or tracking", () => {
    const k = sourceKey("https://x.com/BookNoteApp/status/2134280092654133323");
    expect(sourceKey("https://twitter.com/BookNoteApp/status/2134280092654133323?s=46&t=abc")).toBe(k);
    expect(sourceKey("x.com/booknoteapp/status/2134280092654133323/photo/1")).toBe(k);
    expect(sourceKey("https://x.com/BookNoteApp/status/2134280092654133324")).not.toBe(k);
  });
  it("an episode by its id in any country's store, and a show by nothing: its link means the newest episode", () => {
    expect(sourceKey("https://podcasts.apple.com/ec/podcast/x/id1141877104?i=42")).toBe(sourceKey("https://podcasts.apple.com/us/podcast/442-long-name/id1141877104?i=42&uo=4"));
    expect(sourceKey("https://podcasts.apple.com/us/podcast/founders/id1141877104")).toBe("");
    expect(sourceKey("https://open.spotify.com/show/2MAi0BvDc6GTFvKFPXnkCL?si=1")).toBe("");
  });
  it("a YouTube video by its id", () => {
    expect(sourceKey("https://youtu.be/dQw4w9WgXcQ?si=xyz")).toBe(sourceKey("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42"));
  });
  it("a page without tracking, www or a trailing slash, but keeping the parameters that choose the page", () => {
    expect(sourceKey("https://www.paulgraham.com/greatwork.html?utm_source=x")).toBe(sourceKey("http://paulgraham.com/greatwork.html"));
    expect(sourceKey("https://example.com/essay/")).toBe(sourceKey("https://example.com/essay"));
    expect(sourceKey("https://news.ycombinator.com/item?id=1")).not.toBe(sourceKey("https://news.ycombinator.com/item?id=2"));
  });
});

describe("linksIn", () => {
  it("finds every link in what was pasted, once each", () => {
    expect(linksIn("https://youtu.be/aircAruvnKk\nhttps://paulgraham.com/do.html https://youtu.be/aircAruvnKk")).toEqual(["https://youtu.be/aircAruvnKk", "https://paulgraham.com/do.html"]);
    expect(linksIn("Read this (https://paulgraham.com/do.html), it is short.")).toEqual(["https://paulgraham.com/do.html"]);
    expect(linksIn("https://web.archive.org/web/2020/https://a.com/x")).toEqual(["https://web.archive.org/web/2020/https://a.com/x"]);
  });
  it("completes an address typed by hand, and takes no word of a sentence for one", () => {
    expect(linksIn("paulgraham.com/do.html")).toEqual(["https://paulgraham.com/do.html"]);
    expect(linksIn("  paulgraham.com ")).toEqual(["https://paulgraham.com"]);
    expect(linksIn("http://example.com/a")).toEqual(["https://example.com/a"]);
    expect(linksIn("The end.Start again, e.g. tomorrow")).toEqual([]);
    expect(linksIn("")).toEqual([]);
  });
});

it("an episode is its sound file, whatever counters stand behind it", () => {
  const f = "media.blubrry.com/a/lex_ai_jensen_huang.mp3";
  expect(fileKey(`https://${f}?_=1`)).toBe(f); expect(fileKey(`http://${f}`)).toBe(f); expect(fileKey()).toBe("");
  expect(fileKey("https://x.com/get?id=1")).not.toBe(fileKey("https://x.com/get?id=2"));
});
