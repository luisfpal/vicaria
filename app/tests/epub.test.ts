import { TIME_SCALE } from "./time-scale";
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import fc from "fast-check";
import { unzipSync, zipSync } from "fflate";
import { cleanAuthor, parseEpub, BookError } from "../src/core/epub";
import type { BookDoc } from "../src/core/types";
import { makeEpub } from "./fixtures";

const CORPUS = new URL("../../tests/corpus/", import.meta.url).pathname;
const books = readdirSync(CORPUS).filter(f => f.endsWith(".epub")).sort();
const docs = new Map<string, { doc: BookDoc; ms: number }>();
async function load(f: string) {
  if (!docs.has(f)) { const t0 = performance.now(); const { doc } = await parseEpub(new Uint8Array(readFileSync(CORPUS + f)), 0); docs.set(f, { doc, ms: performance.now() - t0 }); }
  return docs.get(f)!;
}

describe("corpus", () => {
  it.each(books)("%s: summary snapshot", async f => {
    const { doc } = await load(f);
    const s = doc.stats;
    expect({ title: doc.meta.title, author: doc.meta.author, language: doc.meta.language, dir: doc.meta.dir, vertical: doc.meta.vertical, start: doc.meta.start,
      toc: doc.toc.slice(0, 5).map(t => `${t.depth}:${t.title}@${t.section}.${t.block}`), sections: s.sections, notes: s.notes, noterefs: s.noterefs,
      resolved: s.resolved, math: s.math, firstPassages: doc.passages.slice(0, 3).map(p => `${p.id} [${p.chapter}] ${p.text.slice(0, 60)}`) }).toMatchSnapshot();
  });
  it.each(books)("%s: every note reference resolves or is reported", async f => {
    const { doc } = await load(f);
    const s = doc.stats;
    expect(s.resolved + s.unresolved.length).toBe(s.noterefs);
    for (const sec of doc.sections) for (const m of sec.html.matchAll(/data-note="([^"]+)"/g)) expect(doc.notes[m[1]], m[1]).toBeTruthy();
  });
  it.each(books)("%s: output is safe and blocks are consistent", async f => {
    const { doc } = await load(f);
    for (const sec of doc.sections) {
      expect(sec.html).not.toMatch(/<script|\son[a-z]+\s*=|javascript:/i);
      const bs = [...sec.html.matchAll(/data-b="(\d+)"/g)].map(m => +m[1]);
      if (!sec.fixed) expect(bs).toEqual(bs.map((_, i) => i));
      if (!sec.fixed) expect(bs.length).toBe(sec.blocks.length);
    }
    for (const p of doc.passages) expect(p.b1).toBeGreaterThanOrEqual(p.b0);
  });
  it.each(books.filter(b => !b.includes("kusamakura")))("%s: imports in under 2 s", async f => {
    // the first parse runs cold and beside 30 other test files: it has a looser budget of its own, and a miss of the
    // 2 s budget is measured once more before it counts
    let { ms } = await load(f);
    expect(ms, "cold parse").toBeLessThan(4000 * TIME_SCALE);
    if (ms >= 2000 * TIME_SCALE) { const t0 = performance.now(); await parseEpub(new Uint8Array(readFileSync(CORPUS + f)), 0); ms = Math.min(ms, performance.now() - t0); }
    expect(ms).toBeLessThan(2000 * TIME_SCALE);
  });
  it("Meditations: all 122 notes resolve and pop over with their text", async () => {
    const { doc } = await load("meditations-se.epub");
    expect(doc.stats.noterefs).toBe(122);
    expect(doc.stats.resolved).toBe(122);
    const n = Object.values(doc.notes)[0];
    expect(n.html.length).toBeGreaterThan(20);
    expect(n.html).not.toMatch(/backlink|↩/);
  });
  it("linear algebra: MathML survives", async () => {
    const { doc } = await load("idpf-linear-algebra.epub");
    expect(doc.stats.math).toBeGreaterThan(10000);
    expect(doc.sections.some(s => s.html.includes('<math xmlns="http://www.w3.org/1998/Math/MathML"'))).toBe(true);
  });
  it("Arabic sample is right to left, Japanese sample is vertical", async () => {
    expect((await load("idpf-regime-anticancer-arabic.epub")).doc.meta.dir).toBe("rtl");
    if (existsSync(CORPUS + "idpf-kusamakura-japanese-vertical-writing.epub")) expect((await load("idpf-kusamakura-japanese-vertical-writing.epub")).doc.meta.vertical).toBe(true);
  });
  it("Gutenberg books open at chapter one, and the license is left out of passages", async () => {
    const art = (await load("pg132.epub")).doc, q = (await load("pg2000.epub")).doc;
    expect(art.sections[art.meta.start].blocks[art.meta.startBlock ?? 0]).toMatch(/^Chapter I\b/);
    expect(q.sections[q.meta.start].blocks[q.meta.startBlock ?? 0]).toMatch(/^Capítulo primero/);
    for (const d of [art, q]) {
      expect(d.passages.some(p => /PROJECT GUTENBERG|Project Gutenberg License|gutenberg\.org\/license/i.test(p.text) && /START OF|END OF|FULL PROJECT/i.test(p.text))).toBe(false);
      expect(d.sections.at(-1)!.kind).toBe("back");
    }
    expect(art.meta.author).toBe("Sunzi");
  });
  it("fixed layout pages are kept as sandboxable pages", async () => {
    const { doc } = await load("idpf-sous-le-vent.epub");
    expect(doc.sections.every(s => s.fixed)).toBe(true);
    expect(doc.meta.start).toBe(0);
  });
});

describe("fixtures", () => {
  it("Standard Ebooks style m:math with alttext", async () => {
    const { doc } = await parseEpub(makeEpub({ "a.xhtml": `<p>Area is <m:math alttext="pi r squared"><m:mi>π</m:mi><m:msup><m:mi>r</m:mi><m:mn>2</m:mn></m:msup></m:math> exactly.</p>` }));
    expect(doc.stats.math).toBe(1);
    expect(doc.sections[0].html).toContain("<msup><mi>r</mi><mn>2</mn></msup>");
    expect(doc.sections[0].blocks[0]).toContain("pi r squared");
    expect(doc.stats.noterefs).toBe(0); // the superscript 2 is math, never a footnote
  });
  it("a formula holds the sign that closes after it, and the text stays the same", async () => {
    const m = '<math alttext="t=0"><mi>t</mi><mo>=</mo><mn>0</mn></math>';
    const { doc } = await parseEpub(makeEpub({ "a.xhtml": `<p>close to ${m}. Then ${m} goes on</p>` }));
    const { html, blocks } = doc.sections[0];
    expect(html).toMatch(/close to <span class="held"><math[\s\S]*?<\/math>\.<\/span> Then <math/);
    expect(html.match(/class="held"/g)).toHaveLength(1);
    expect(blocks[0]).toBe("close to t=0 t=0. Then t=0 t=0 goes on");
  });
  it("a chapter named with a formula shows its signs, not the source beside them", async () => {
    const long = `<p>${"Words of the chapter that make it long enough to have contents. ".repeat(120)}</p>`;
    const h = '<h2>Parameterization of <math alttext="\\beta_t"><msub><mi>β</mi><mi>t</mi></msub></math></h2>';
    const { doc } = await parseEpub(makeEpub({ "a.xhtml": `<p>A verse that is long enough to stand alone.<br/><br/>Alone stands <math alttext="x_0"><mi>x</mi></math></p><h2>Forward <em>process</em></h2>${long}${h}${long}` }));
    expect(doc.toc.map(t => t.title)).toEqual(["Forward process", "Parameterization of βt"]);
    expect(doc.sections.flatMap(s => s.blocks).join(" ")).toContain("\\beta_t"); // search and Ask still read the source
  });
  it("Gutenberg style bracket footnotes become notes", async () => {
    const { doc } = await parseEpub(makeEpub({ "a.xhtml": `<p>Text<a href="#fn1" id="r1">[1]</a> more text<sup><a href="#fn2">2</a></sup>.</p><p>x</p><div class="footnotes"><p><a id="fn1" href="#r1">[1]</a> First note.</p><p id="fn2"><a href="#r1">2</a> Second note.</p></div>` }));
    expect(doc.stats.noterefs).toBe(2);
    expect(doc.stats.resolved).toBe(2);
    const html = Object.values(doc.notes).map(n => n.html).join(" ");
    expect(html).toContain("First note.");
    expect(html).toContain("Second note.");
  });
  it("superscripts without links stay typography", async () => {
    const { doc } = await parseEpub(makeEpub({ "a.xhtml": `<p>E = mc<sup>2</sup> and the 1<sup>st</sup> day.</p>` }));
    expect(doc.stats.noterefs).toBe(0);
    expect(doc.sections[0].html).toContain("<sup>2</sup>");
  });
  it("EPUB 3 aside footnotes are hidden in the flow and shown as notes", async () => {
    const { doc } = await parseEpub(makeEpub({ "a.xhtml": `<p>Claim<a epub:type="noteref" href="#n1">1</a>.</p><aside epub:type="footnote" id="n1"><p>The source.</p></aside>` }));
    expect(doc.stats.resolved).toBe(1);
    expect(doc.sections[0].html).toMatch(/<aside[^>]*hidden/);
    expect(Object.values(doc.notes)[0].html).toContain("The source.");
  });
  it("scripts, handlers and javascript links are removed", async () => {
    const { doc } = await parseEpub(makeEpub({ "a.xhtml": `<p onclick="alert(1)">Hi<script>alert(2)</script> <a href="javascript:alert(3)">x</a><img src="x.png" onerror="alert(4)"/></p>` }));
    expect(doc.sections[0].html).not.toMatch(/alert|onclick|onerror|script/);
  });
  it("DRM-locked files are refused with a plain message", async () => {
    const bytes = makeEpub({ "a.xhtml": "<p>x</p>" }, { extra: { "META-INF/encryption.xml": `<encryption><EncryptedData><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/></EncryptedData></encryption>` } });
    await expect(parseEpub(bytes)).rejects.toThrow(/DRM/);
  });
});

describe("author names", () => {
  it("catalog forms read as names", () => {
    const cases: [string, string][] = [["active 6th century B.C. Sunzi", "Sunzi"], ["Dickens, Charles, 1812-1870", "Charles Dickens"], ["Cervantes Saavedra, Miguel de", "Miguel de Cervantes Saavedra"],
      ["Plato (427? BC-347? BC)", "Plato"], ["Laozi, active 6th century B.C.", "Laozi"], ["Martin Luther King, Jr.", "Martin Luther King, Jr."], ["Pr David Khayat, Nathalie Hutter-Lardeau", "Pr David Khayat, Nathalie Hutter-Lardeau"], ["Marcus Aurelius", "Marcus Aurelius"]];
    for (const [a, b] of cases) expect(cleanAuthor(a)).toBe(b);
  });
});

describe("author roles", () => {
  const withOpf = (creators: string) => {
    const z = unzipSync(makeEpub({ "ch1.xhtml": "<p>Text</p>" })), opf = new TextDecoder().decode(z["OEBPS/content.opf"]);
    z["OEBPS/content.opf"] = new TextEncoder().encode(opf.replace("<dc:creator>Test Author</dc:creator>", creators));
    return zipSync(z);
  };
  const role = (id: string, r: string) => `<meta property="role" refines="#${id}" scheme="marc:relators">${r}</meta>`;
  it("an author who also has other roles (Standard Ebooks lists aut, ann, ill) is still the author", async () => {
    const { doc } = await parseEpub(withOpf(`<dc:creator id="author">Charles Darwin</dc:creator>${role("author", "ann")}${role("author", "aut")}${role("author", "ill")}`));
    expect(doc.meta.author).toBe("Charles Darwin");
  });
  it("a creator whose only roles are not author (an illustrator listed as creator) is left out", async () => {
    const { doc } = await parseEpub(withOpf(`<dc:creator id="a">Jane Writer</dc:creator>${role("a", "aut")}<dc:creator id="i">Ivy Drawer</dc:creator>${role("i", "ill")}`));
    expect(doc.meta.author).toBe("Jane Writer");
  });
  it("wraps bare text and <br><br>-separated paragraphs in legacy EPUBs into data-b blocks", async () => {
    const legacy = makeEpub(
      { "essay.xhtml": `<h1>How to Do Great Work</h1><hr/>July 2023<br/><br/>The first step is to decide what to work on.<br/><br/><blockquote>The best lack all conviction.</blockquote><br/><br/>[21] Derived from Linus Pauling.` },
      { title: "How to Do Great Work" },
    );
    const { doc } = await parseEpub(legacy);
    const sec = doc.sections[0];
    expect(sec.blocks.some(b => b.includes("July 2023"))).toBe(true);
    expect(sec.blocks.some(b => b.includes("The first step is to decide"))).toBe(true);
    expect(sec.blocks.some(b => b.includes("The best lack all conviction"))).toBe(true);
    expect(sec.blocks.some(b => b.includes("Derived from Linus Pauling"))).toBe(true);
    expect(sec.html).toMatch(/<p data-b="\d+">The first step is to decide/);
  });
  it("classifies legacy urn:vicaria:article and web-domain essays as article while keeping normal books as book", async () => {
    const legacyPg = makeEpub(
      { "article.xhtml": `<h1>How to Do Great Work</h1><p><em>paulgraham.com</em></p><p class="src"><a href="https://paulgraham.com/greatwork.html">paulgraham.com · Open original ↗</a></p><hr/><p>If you collected lists of techniques for doing great work.</p>` },
      { title: "How to Do Great Work" },
    );
    const { doc: pgDoc } = await parseEpub(legacyPg);
    expect(pgDoc.meta.kind).toBe("article");
    expect(pgDoc.meta.sourceUrl).toBe("https://paulgraham.com/greatwork.html");
    // the reader strips this arrow from copies saved before 1.3 (iOS draws it as an emoji): ui/bookcache.ts matches it exactly
    expect(pgDoc.sections[0].html).toContain(" ↗</a>");

    const normalBook = makeEpub(
      { "c1.xhtml": `<h1>Chapter 1</h1><p>Call me Ishmael.</p>`, "c2.xhtml": `<h1>Chapter 2</h1><p>The carpet-bag.</p>` },
      { title: "Moby-Dick" },
    );
    const { doc: bookDoc } = await parseEpub(normalBook);
    expect(bookDoc.meta.kind).toBeUndefined();
  });
  it("keeps a one-chapter book from a book library a book (the bundled Spanish story was filed as an article)", async () => {
    const { readFileSync } = await import("node:fs");
    const story = new Uint8Array(readFileSync("public/classics/almohadon-de-pluma.epub"));
    expect((await parseEpub(story)).doc.meta.kind).toBeUndefined();
  });
  it("splits multi-chapter Gutenberg spine files into isolated chapters", async () => {
    const body = (n: number) =>
      `<h2 id="c${n}">Chapter ${n}</h2><p>${`This is the full body text of chapter ${n} with plenty of prose so that it counts as a real chapter. `.repeat(6)}</p>`;
    const navDoc = `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="part1.xhtml#top">Autobiography</a><ol>`
      + [1, 2, 3, 4, 5].map(n => `<li><a href="part1.xhtml#c${n}">Chapter ${n}</a></li>`).join("")
      + [6, 7, 8, 9].map(n => `<li><a href="part2.xhtml#c${n}">Chapter ${n}</a></li>`).join("")
      + `</ol></li></ol></nav></body></html>`;
    const base = makeEpub({
      "part1.xhtml": `<h1 id="top">Autobiography</h1>${body(1)}${body(2)}${body(3)}${body(4)}${body(5)}`,
      "part2.xhtml": `${body(6)}${body(7)}${body(8)}${body(9)}`,
    }, { title: "Autobiography of Benjamin Franklin", extra: { "OEBPS/toc.xhtml": navDoc } });
    const z = unzipSync(base);
    const opf = new TextDecoder().decode(z["OEBPS/content.opf"]);
    z["OEBPS/content.opf"] = new TextEncoder().encode(
      opf.replace("</manifest>", `<item id="nav" href="toc.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest>`),
    );
    const { doc } = await parseEpub(zipSync(z));
    const chToc = doc.toc.filter(t => /^Chapter \d+$/.test(t.title));
    expect(chToc).toHaveLength(9);
    // Every chapter must live in its own distinct section (no two chapters intertwined)
    const sectionIds = new Set(chToc.map(t => t.section));
    expect(sectionIds.size).toBe(9);
    // Pressing Next from Chapter 1 advances strictly to Chapter 2, ..., Chapter 9
    for (let i = 1; i < chToc.length; i++) {
      expect(chToc[i].section).toBe(chToc[i - 1].section + 1);
    }
    // Every section has cleanly renumbered data-b indices starting at 0
    for (const s of doc.sections) {
      expect(s.blocks.length).toBeGreaterThan(0);
      expect(s.html).toContain('data-b="0"');
    }
  });

  it("recovers chapter TOC and splits sections when an EPUB ships with a degenerate Start-only TOC (Art of War)", async () => {
    const ch = (roman: string, name: string) =>
      `<h2>${roman}. ${name}</h2><p>${`Sun Tzu said: the art of war is of vital importance to the state and governs life and death. `.repeat(6)}</p>`;
    const navDoc = `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="book.xhtml">Start</a></li></ol></nav></body></html>`;
    const base = makeEpub({
      "book.xhtml": `${ch("I", "Laying Plans")}${ch("II", "Waging War")}${ch("III", "Attack by Stratagem")}`,
    }, { title: "The Art of War", extra: { "OEBPS/toc.xhtml": navDoc } });
    const z = unzipSync(base);
    const opf = new TextDecoder().decode(z["OEBPS/content.opf"]);
    z["OEBPS/content.opf"] = new TextEncoder().encode(
      opf.replace("</manifest>", `<item id="nav" href="toc.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest>`),
    );
    const { doc } = await parseEpub(zipSync(z));
    expect(doc.toc.map(t => t.title)).toEqual(["I. Laying Plans", "II. Waging War", "III. Attack by Stratagem"]);
    expect(doc.sections).toHaveLength(3);
  });

  it("does not chop a single aphorism-numbered book file into dozens of bare-number fragments (Nietzsche)", async () => {
    const aphorisms = Array.from({ length: 18 }, (_, i) =>
      `<h3 id="a${i + 1}">${i + 1}</h3><p>${`Aphorism ${i + 1} reflecting on truth, values, and human psychology across generations. `.repeat(5)}</p>`,
    ).join("");
    const navDoc = `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>`
      + Array.from({ length: 18 }, (_, i) => `<li><a href="book.xhtml#a${i + 1}">${i + 1}</a></li>`).join("")
      + `</ol></nav></body></html>`;
    const base = makeEpub({ "book.xhtml": `<h1>De los prejuicios</h1>${aphorisms}` }, { title: "Más allá del bien y del mal", extra: { "OEBPS/toc.xhtml": navDoc } });
    const z = unzipSync(base);
    const opf = new TextDecoder().decode(z["OEBPS/content.opf"]);
    z["OEBPS/content.opf"] = new TextEncoder().encode(
      opf.replace("</manifest>", `<item id="nav" href="toc.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest>`),
    );
    const { doc } = await parseEpub(zipSync(z));
    expect(doc.sections).toHaveLength(1);
  });
});

describe("fuzz", () => {
  const seed = new Uint8Array(readFileSync(CORPUS + "meditations-se.epub"));
  const entries = unzipSync(seed);
  const names = Object.keys(entries);
  const ok = (e: unknown) => e instanceof BookError;
  it("random byte damage never crashes the importer", async () => {
    await fc.assert(fc.asyncProperty(fc.array(fc.tuple(fc.nat(seed.length - 1), fc.integer({ min: 0, max: 255 })), { minLength: 1, maxLength: 40 }), async muts => {
      const b = seed.slice(); for (const [i, v] of muts) b[i] = v;
      try { await parseEpub(b); } catch (e) { if (!ok(e)) throw e; }
    }), { numRuns: 60 });
  }, 120000);
  it("missing or garbled entries never crash the importer", async () => {
    await fc.assert(fc.asyncProperty(fc.subarray(names), fc.subarray(names), fc.string(), async (drop, garble, junk) => {
      const files: Record<string, Uint8Array> = {};
      for (const n of names) if (!drop.includes(n)) files[n] = garble.includes(n) ? new TextEncoder().encode(junk + "<<<&&&" + junk) : entries[n];
      try { await parseEpub(zipSync(files)); } catch (e) { if (!ok(e)) throw e; }
    }), { numRuns: 80 });
  }, 120000);
  it("not a zip at all", async () => {
    await expect(parseEpub(new TextEncoder().encode("hello"))).rejects.toThrow(BookError);
  });
});

describe("author names with a degree after the comma", () => {
  it("keep their order", async () => {
    const { cleanAuthor } = await import("../src/core/epub");
    expect(cleanAuthor("Walter Petrouchin, JD")).toBe("Walter Petrouchin, JD");
    expect(cleanAuthor("Jane Roe, PhD")).toBe("Jane Roe, PhD");
    expect(cleanAuthor("Tolstoy, Leo")).toBe("Leo Tolstoy");
    expect(cleanAuthor("Tolkien, J.R.R.")).toBe("J.R.R. Tolkien");
  });
});
