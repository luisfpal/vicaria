import { describe, expect, it } from "vitest";
import { sourceKey } from "../src/core/article";

describe("sourceKey: the same thing shared again is recognised before any fetch", () => {
  it("an X post by its id, whatever the host or tracking", () => {
    const k = sourceKey("https://x.com/BookNoteApp/status/2134280092654133323");
    expect(sourceKey("https://twitter.com/BookNoteApp/status/2134280092654133323?s=46&t=abc")).toBe(k);
    expect(sourceKey("x.com/booknoteapp/status/2134280092654133323/photo/1")).toBe(k);
    expect(sourceKey("https://x.com/BookNoteApp/status/2134280092654133324")).not.toBe(k);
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
