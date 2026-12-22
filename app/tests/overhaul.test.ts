import { describe, it, expect } from "vitest";
import { codeOf, newPairing, parseCode } from "../src/sync/pairing";
import { annotatedHtmlFor, type ExportBook } from "../src/core/export";
import { targetLessonCount, chapterPrompt } from "../src/ai/cards";
import { ideaBooks, graphOf, inferredConcepts } from "../src/core/ideas";
import { youtubeIdFromUrl, xStatusFromUrl, youtubeXmlToArticle } from "../src/core/article";
import { parsePodcastJson, podcastTranscript } from "../src/ai/podcast";
import type { Mark } from "../src/core/marks";
import type { LibraryBook } from "../src/core/read";

describe("v1.2.4 real-device overhaul regressions", () => {
  it("pairing accepts raw EXC1, vicaria://pair/, and legacy #pair= links", () => {
    const p = newPairing();
    const raw = codeOf(p);
    expect(parseCode(raw)).toEqual({ lib: p.lib, key: p.key, relays: [] });
    expect(parseCode(`vicaria://pair/${raw}`)).toEqual({ lib: p.lib, key: p.key, relays: [] });
    expect(parseCode(`tauri://localhost/#pair=${raw}`)).toEqual({ lib: p.lib, key: p.key, relays: [] });
    expect(parseCode(`http://tauri.localhost/#pair=${raw}`)).toEqual({ lib: p.lib, key: p.key, relays: [] });
    expect(parseCode(`My Vicaria code: “${raw}”`)).toEqual({ lib: p.lib, key: p.key, relays: [] });
    expect(parseCode(raw.slice(0, -1))).toBeNull();
    expect(parseCode(raw + "x")).toBeNull();
    expect(parseCode("not-a-code")).toBeNull();
  });

  it("chapter cards scale lesson count down for short subchapters", () => {
    const shortText = Array(150).fill("asteroid").join(" ");
    const medText = Array(320).fill("starship").join(" ");
    const longText = Array(900).fill("civilization").join(" ");
    expect(targetLessonCount(150)).toBe(1);
    expect(targetLessonCount(320)).toBe(2);
    expect(targetLessonCount(900)).toBe(3);
    expect(chapterPrompt("Book", "Author", "Asteroids", shortText)).toContain("1 sharp lesson");
    expect(chapterPrompt("Book", "Author", "Mars", medText)).toContain("2 sharp lessons");
    expect(chapterPrompt("Book", "Author", "Future", longText)).toContain("Exactly 3 lessons");
  });

  it("Ideas lattice automatically connects books by inferred mental-model domains without manual tags", () => {
    expect(inferredConcepts("Meditations", "Marcus Aurelius")).toContain("Philosophy");
    expect(inferredConcepts("The Book of Elon", "Eric Jorgenson")).toContain("Technology");
    const lib: LibraryBook[] = [
      { id: "b1", sha256: "1", title: "Meditations", author: "Marcus Aurelius", language: "en", dir: "ltr", vertical: false, cover: null, size: 100, addedAt: 1, start: 0, v: 2, words: 1000, sections: 1, storage: "idb" },
      { id: "b2", sha256: "2", title: "Letters from a Stoic", author: "Seneca", language: "en", dir: "ltr", vertical: false, cover: null, size: 100, addedAt: 2, start: 0, v: 2, words: 1000, sections: 1, storage: "idb" },
      { id: "b3", sha256: "3", title: "The Book of Elon", author: "Eric Jorgenson", language: "en", dir: "ltr", vertical: false, cover: null, size: 100, addedAt: 3, start: 0, v: 2, words: 1000, sections: 1, storage: "idb" },
      { id: "b4", sha256: "4", title: "Artificial Intelligence Systems", author: "A. Researcher", language: "en", dir: "ltr", vertical: false, cover: null, size: 100, addedAt: 4, start: 0, v: 2, words: 1000, sections: 1, storage: "idb" },
    ];
    const ib = ideaBooks(lib, {});
    const g = graphOf(ib);
    expect(g.edges.length).toBeGreaterThanOrEqual(2);
  });

  it("annotatedHtmlFor embeds highlights and notes safely with HTML escaping", () => {
    const b: ExportBook = { id: "b1", title: "Test <Book>", author: "Author", sha256: "a".repeat(64), toc: [] };
    const m: Mark = {
      id: "m1", book: "b1", made: 1, edited: 1, gone: false, tags: ["stoic"], tagOps: {}, conflicts: [],
      color: "yellow", note: "Key insight <script>alert(1)</script>",
      at: { section: 0, block: 0, offset: 0, endBlock: 0, endOffset: 10, exact: "important", prefix: "", suffix: "" },
    };
    const html = annotatedHtmlFor(b, [{ idx: 0, title: "Ch 1", blocks: ["An important sentence."] }], [m]);
    expect(html).toContain("<mark style=\"background:#fef08a\">important</mark>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
  });

  it("universal importer parses YouTube URLs, captions XML, and X/Twitter URLs", () => {
    expect(youtubeIdFromUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(youtubeIdFromUrl("https://youtu.be/dQw4w9WgXcQ?t=42")).toBe("dQw4w9WgXcQ");
    expect(xStatusFromUrl("https://x.com/paulg/status/1234567890")).toEqual({ user: "paulg", id: "1234567890" });
    const art = youtubeXmlToArticle(
      `<transcript><text start="0" dur="5">First principles matter.</text><text start="50" dur="5">Second paragraph here.</text></transcript>`,
      { title: "Talk", author: "Speaker", lang: "en", sourceUrl: "https://youtu.be/dQw4w9WgXcQ" },
    );
    // two paragraphs (50 s apart, the first ends a sentence), no timestamps for the voice to read out
    expect(art.bodyHtml).toBe("<p>First principles matter.</p>\n<p>Second paragraph here.</p>");
  });

  it("podcast parser validates both solo and two-host book episodes strictly", () => {
    const duo = parsePodcastJson(
      `{"title":"Comets & Risk","turns":[{"speaker":"Alex","text":"Why care about comets?"},{"speaker":"Maya","text":"Because one impact ends everything."}]}`,
      "Fallback",
      "en",
      "duo",
    );
    expect(duo?.turns.length).toBe(2);
    expect(podcastTranscript(duo!)).toContain("**Alex:** Why care about comets?");
    expect(podcastTranscript(duo!)).toContain("**Maya:** Because one impact ends everything.");

    const solo = parsePodcastJson(
      `{"title":"Founders Deep Dive","turns":[{"speaker":"Host","text":"Start with the constraint."},{"speaker":"Host","text":"Then follow the decision."}]}`,
      "Fallback",
      "en",
      "solo",
    );
    expect(solo?.turns.length).toBe(2);
    expect(podcastTranscript(solo!)).toContain("Start with the constraint.");

    // Strict validation: unknown speaker in duo mode is rejected rather than silently patched
    const bad = parsePodcastJson(
      `{"title":"Bad","turns":[{"speaker":"Unknown","text":"Hello"},{"speaker":"Maya","text":"Hi"}]}`,
      "Fallback",
      "en",
      "duo",
    );
    expect(bad).toBeNull();
  });
});
