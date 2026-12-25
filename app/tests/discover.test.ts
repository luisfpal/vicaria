import { describe, expect, it, vi } from "vitest";

// discover.tsx imports UI state that touches localStorage and location at load; only the data is under test here.
vi.mock("../src/ui/state", () => ({ toast: () => {}, fold: (x: string) => x }));
vi.mock("../src/ui/importer", () => ({ importFiles: async () => {} }));
vi.mock("../src/ui/download", () => ({ importNativeUrl: async () => {} }));
vi.mock("../src/ui/covers", () => ({ Cover: () => null }));

describe("Discover essay picks", () => {
  it("has only unique, valid HTTPS URLs with titles", async () => {
    const { ESSAY_PICKS } = await import("../src/core/essays");
    expect(ESSAY_PICKS.length).toBeGreaterThanOrEqual(16);
    const seen = new Set<string>();
    for (const [href, title] of ESSAY_PICKS) {
      expect(new URL(href).protocol).toBe("https:");
      expect(title.trim().length).toBeGreaterThan(0);
      expect(seen.has(href)).toBe(false);
      seen.add(href);
    }
  });
  it("opens on six essays by six writers, in the list's order", async () => {
    const { ESSAY_PICKS, firstPicks } = await import("../src/core/essays");
    const first = firstPicks(ESSAY_PICKS);
    expect(first.length).toBe(6);
    expect(new Set(first.map(p => p[2])).size).toBe(6);
    expect(first[0]).toEqual(ESSAY_PICKS[0]);
  });
});

// Standard Ebooks keeps in-app search and download for its Patrons Circle: the app only links to its site, where the
// reader downloads as on any web page. Its address appears nowhere but in links, so no code fetches its pages again.
describe("Standard Ebooks through its front door", () => {
  it("is only ever a link the reader taps", async () => {
    const { readFileSync, readdirSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) && !p.includes("/i18n/") ? [p] : []; });
    const uses: string[] = [];
    for (const f of walk(join(__dirname, "../src"))) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/standardebooks\.org|\$\{SE\}/g)) {
        const line = src.slice(src.lastIndexOf("\n", m.index) + 1, src.indexOf("\n", m.index));
        if (!/href=\{`\$\{SE\}|^const SE = "https:\/\/standardebooks\.org";$|^\/\/ /.test(line.trim())) uses.push(`${f.split("/src/")[1]}: ${line.trim().slice(0, 120)}`);
      }
    }
    expect(uses).toEqual([]);
  });
  it("the suggested readings are Gutenberg editions", async () => {
    const src = (await import("node:fs")).readFileSync(new URL("../src/ui/discover.tsx", import.meta.url), "utf8");
    const block = src.slice(src.indexOf("const SUGGESTED_READINGS"), src.indexOf("];", src.indexOf("const SUGGESTED_READINGS")));
    expect(block.match(/pg\(\d+,/g)?.length).toBeGreaterThanOrEqual(12);
  });
});

describe("Project Gutenberg's own search (native apps)", () => {
  it("reads the book entries of an OPDS search and skips the navigation entries", async () => {
    const { parseGutenbergOpds } = await import("../src/ui/discover");
    const xml = (await import("node:fs")).readFileSync(new URL("./fixtures/gutenberg-opds-meditations.xml", import.meta.url), "utf8");
    const items = parseGutenbergOpds(xml);
    expect(items.length).toBeGreaterThan(10);
    expect(items.every(x => /^\d+$/.test(x.key) && x.title && x.src === "pg")).toBe(true);
    expect(items.find(x => x.key === "55317")).toMatchObject({ title: "The Meditations of the Emperor Marcus Aurelius Antoninus", author: "Emperor of Rome Marcus Aurelius" });
    expect(parseGutenbergOpds("<feed><entry><id>x</id><title>Subjects &amp; more</title></entry></feed>")).toEqual([]);
  });
});

describe("a page that names no author", () => {
  it("gets the writer whose site it is, and nobody when several write there", async () => {
    const { known } = await import("../src/core/essays");
    expect(known("https://www.paulgraham.com/an-essay-we-do-not-list.html")).toEqual({ author: "Paul Graham" });
    expect(known("http://paulgraham.com/wealth.html")).toEqual({ title: "How to Make Wealth", author: "Paul Graham" });
    expect(known("https://en.wikisource.org/wiki/Some_Other_Page")).toEqual({});
    expect(known("https://example.org/a")).toEqual({});
  });
});

it("a shared essay carries its writer too, not only one saved from Discover", async () => {
  const { fetchArticleEpub } = await import("../src/core/article"), { parseEpub } = await import("../src/core/epub");
  const page = `<html><head><title>What to Do</title></head><body><p>${"What should one do? That may seem a strange question. ".repeat(20)}</p></body></html>`;
  const r = await fetchArticleEpub("https://paulgraham.com/do.html", async () => page);
  expect((await parseEpub(r.bytes, 0)).doc.meta.author).toBe("Paul Graham");
  // one saved by an older version without its writer gets it when it is read again
  const { buildArticleEpub } = await import("../src/core/article");
  const old = buildArticleEpub({ title: "What to Do", author: "", lang: "en", sourceUrl: "https://paulgraham.com/do.html", bodyHtml: "<p>What should one do?</p>", wordCount: 4 });
  expect((await parseEpub(old, 0)).doc.meta.author).toBe("Paul Graham");
});
