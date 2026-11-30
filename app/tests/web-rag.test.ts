import { describe, it, expect } from "vitest";
import { parseWikiSearch, formatWebContext, searchWeb, stripHtml } from "../src/ai/web-rag";
import { lessonMessages } from "../src/wiser/prompts";
import { buildMessages } from "../src/ai/ask";
import { DEFAULT_PREFS } from "../src/wiser/data";

describe("live web RAG grounding", () => {
  it("strips HTML and parses Wikipedia search JSON into clean snippets", () => {
    const raw = {
      query: {
        search: [
          { title: "Charlie Munger", snippet: "Known for a <span class=\"searchmatch\">latticework</span> of mental models &amp; inversion." },
        ],
      },
    };
    const hits = parseWikiSearch(raw, "en.wikipedia.org");
    expect(hits.length).toBe(1);
    expect(hits[0].title).toBe("Charlie Munger");
    expect(hits[0].snippet).toBe("Known for a latticework of mental models & inversion.");
    expect(hits[0].url).toBe("https://en.wikipedia.org/wiki/Charlie_Munger");
    expect(formatWebContext(hits)).toContain("Charlie Munger (Wikipedia):");
  });

  it("fails open to [] when network fails or query is too short", async () => {
    const failingFetch = (() => Promise.reject(new Error("offline"))) as unknown as typeof fetch;
    expect(await searchWeb("mental models", "en", 3, failingFetch)).toEqual([]);
    expect(await searchWeb("a", "en", 3, failingFetch)).toEqual([]);
    expect(stripHtml("<b>Hi</b> &quot;world&quot;")).toBe('Hi "world"');
  });

  it("injects web context cleanly into both Wiser lessons and Ask prompts", () => {
    const lmsgs = lessonMessages({
      prefs: DEFAULT_PREFS,
      lang: "en",
      library: [],
      memory: [],
      items: [],
      topic: "inversion",
      webContext: "- Inversion (Wikipedia): Solving problems backwards.",
    });
    expect(String(lmsgs[1].content)).toContain("Live web research notes");
    expect(String(lmsgs[1].content)).toContain("Solving problems backwards.");

    const amsgs = buildMessages(
      { id: "b1", title: "Meditations", author: "Marcus Aurelius" },
      { mode: "chapter", whole: false, upTo: { section: 0, block: 0 } },
      [],
      [],
      "How does this connect to Stoic logic?",
      [],
      "Book I",
      "- Stoicism (Wikipedia): Hellenistic school of philosophy.",
    );
    expect(String(amsgs[1].content)).toContain("Live web context");
    expect(String(amsgs[1].content)).toContain("Hellenistic school");
  });
});
