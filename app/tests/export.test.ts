import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { exportFiles, markdownFor, webAnnotations, chapterAt, exportAnnotatedEpub, exportCollectionZip, type ExportBook } from "../src/core/export";
import { parseEpubSync } from "../src/core/epub";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import type { Mark } from "../src/core/marks";

const book: ExportBook = { id: "b1", title: "Meditations", author: "Marcus Aurelius", sha256: "ab".repeat(32), toc: [{ title: "Book I", section: 0, block: 0 }, { title: "Book II", section: 1, block: 0 }] };
const at = (section: number, block: number, exact: string) => ({ section, block, offset: 0, exact, prefix: "", suffix: "" });
const mark = (id: string, o: Partial<Mark>): Mark => ({ id, book: "b1", conflicts: [], tags: [], tagOps: {}, made: 1e12, edited: 1e12, gone: false, ...o });

describe("export of every facet", () => {
  it("gives each book note properties and links each passage to its mental models, for note apps and agents", () => {
    const b: ExportBook = { ...book, title: 'Meditations: "Book I"', kind: "book", sourceUrl: "https://example.com/m" };
    const md = markdownFor(b, [mark("a", { at: at(0, 1, "ruled by reason"), color: "yellow" }), mark("c", { at: at(0, 2, "plain"), color: "yellow" })], {}, { a: ["Inversion", "Map [and] territory"] });
    expect(md.startsWith('---\ntitle: "Meditations: \\"Book I\\""\nauthor: "[[Marcus Aurelius]]"\nkind: book\nsource: "https://example.com/m"\ntags: [vicaria]\n---\n\n# Meditations')).toBe(true);
    expect(md).toContain("[[Inversion]] [[Map and territory]]");
    expect(md.match(/\[\[/g)?.length).toBe(3);
  });
  it("keeps loved, styles, sticky notes, cards, questions and lost marks in both formats", () => {
    const ms = [
      mark("s", { at: at(0, 1, "ruled by reason"), color: "yellow", style: "strike", loved: true, sticky: { side: "l", tint: "pink" }, note: "margin" }),
      mark("k", { at: at(1, 0, ""), card: { chapter: 1, text: "Book II in short" } }),
      mark("q", { at: at(0, 2, "the whole"), ask: { q: "What is the whole?", a: "Nature.", model: "deepseek-chat", cites: [] } }),
      mark("l", { lost: at(0, 9, "words no longer here"), color: "blue", note: "kept" }),
    ];
    const md = markdownFor(book, ms);
    expect(md).toContain("Chapter card: Book II in short");
    expect(md).toContain("Question: What is the whole?\n\nAnswer (deepseek-chat): Nature.");
    expect(md).toContain("## Not found in this edition\n\n> words no longer here\n\nkept");
    const items = webAnnotations([book], ms).first.items;
    const json = (id: string) => JSON.stringify(items.find(i => i.id.endsWith(id)));
    for (const v of ["strike", "loved", "sticky note", "margin"]) expect(json(":s")).toContain(`"${v}"`);
    expect(json(":k")).toContain('"purpose":"describing"');
    expect(json(":q")).toContain('"purpose":"questioning"'); expect(json(":q")).toContain('"generator":"deepseek-chat"');
    expect(json(":l")).toContain('"exact":"words no longer here"'); expect(json(":l")).not.toContain("FragmentSelector");
  });
});

describe("export", () => {
  const marks = [
    mark("a", { at: at(0, 2, "a benevolent disposition"), color: "green", tags: ["virtue ethics"], loved: true }),
    mark("b", { at: at(1, 1, "line one\nline two"), color: "pink", style: "underline", note: "Why?" }),
    mark("c", { at: at(1, 0, ""), bookmark: { name: "Start of Book II" } }),
    mark("d", { at: at(0, 1, "gone one"), color: "blue", gone: true }),
    mark("e", { note: "lost note" }),
    mark("f", { at: at(0, 3, "x"), note: "mine", conflicts: [{ op: "o", text: "theirs", t: 1 }] as never }),
  ];
  it("writes chapters, labels, styles, tags, loved, bookmarks, conflicts and unplaced notes", () => {
    const md = markdownFor(book, marks, { green: "Insight" });
    expect(md).toContain("# Meditations\n*Marcus Aurelius*");
    expect(md).toContain("## Bookmarks\n\n- Start of Book II");
    expect(md).toContain("## Places I loved\n\n- a benevolent disposition");
    expect(md).toContain("*Insight · loved · #virtue-ethics*");
    expect(md).toContain("> line one\n> line two\n\n*Question · underline*\n\nWhy?");
    expect(md).toContain("Other version of the note: theirs");
    expect(md).toContain("## Not found in this edition\n\n> lost note");
    expect(md).not.toContain("gone one");
    expect(md.indexOf("## Book I")).toBeLessThan(md.indexOf("## Book II"));
  });
  it("makes W3C Web Annotations", () => {
    const w = webAnnotations([book], marks);
    expect(w.total).toBe(5);
    const a = w.first.items.find(i => i.id.endsWith(":a"))!;
    expect(a).toMatchObject({ type: "Annotation", motivation: "highlighting", target: { source: `urn:sha256:${book.sha256}` } });
    expect(JSON.stringify(a)).toContain('"TextQuoteSelector"');
    expect(w.first.items.find(i => i.id.endsWith(":c"))!.motivation).toBe("bookmarking");
  });
  it("gives every book its own file name", () => {
    const b2 = { ...book, id: "b2" }, b3 = { ...book, id: "b3", title: 'a/b:c*?"<>|', author: "" };
    const f = exportFiles([book, b2, b3], [mark("x", { at: at(0, 0, "t"), color: "yellow" }), mark("y", { book: "b2", at: at(0, 0, "t"), color: "yellow" }), mark("z", { book: "b3", at: at(0, 0, "t"), color: "yellow" })]);
    expect(Object.keys(f).sort()).toEqual(["Meditations - Marcus Aurelius (b2).md", "Meditations - Marcus Aurelius.md", "a b c.md", "annotations.jsonld"].sort());
  });
  it("chapterAt picks the last heading at or before the place", () => {
    expect(chapterAt(book, 0, 5)).toBe("Book I"); expect(chapterAt(book, 1, 0)).toBe("Book II"); expect(chapterAt({ ...book, toc: [] }, 3, 3)).toBe("");
  });
  it("never throws and always keeps every visible note (fuzz)", () => {
    const arb = fc.record({ id: fc.string({ minLength: 1, maxLength: 6 }), exact: fc.string({ maxLength: 40 }), note: fc.option(fc.string({ maxLength: 60 }).filter(s => s.trim().length > 0), { nil: undefined }), placed: fc.boolean(), gone: fc.boolean(), section: fc.nat(3), block: fc.nat(9), tag: fc.option(fc.string({ maxLength: 8 }), { nil: undefined }) });
    fc.assert(fc.property(fc.array(arb, { maxLength: 30 }), xs => {
      const ms = xs.map((x, i) => mark(`${x.id}${i}`, { at: x.placed ? at(x.section, x.block, x.exact) : undefined, note: x.note, gone: x.gone, color: "yellow", tags: x.tag ? [x.tag] : [] }));
      const f = exportFiles([book], ms);
      const md = f["Meditations - Marcus Aurelius.md"] ?? "";
      for (const m of ms) if (!m.gone && m.note) expect(md).toContain(m.note.split(/\r\n?|\n/)[0]);
      const w = JSON.parse(f["annotations.jsonld"]);
      expect(w.total).toBe(ms.filter(m => !m.gone).length);
    }), { numRuns: 300 });
  });
});

describe("annotated EPUB and collection export", () => {
  const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
  const css = strToU8("p{color:#111}");
  const chapter = strToU8(`<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>One</title></head><body><h1>One</h1><p>The whole is more than the parts.</p><img src="img/a.png" alt="a"/></body></html>`);
  const make = () => zipSync({
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8(`<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`),
    "OEBPS/content.opf": strToU8(`<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">x</dc:identifier><dc:title>Meditations</dc:title><dc:creator>Marcus Aurelius</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="css" href="s.css" media-type="text/css"/><item id="img" href="img/a.png" media-type="image/png"/></manifest><spine><itemref idref="c1"/></spine></package>`),
    "OEBPS/nav.xhtml": strToU8(`<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="c1.xhtml">One</a></li></ol></nav></body></html>`),
    "OEBPS/c1.xhtml": chapter, "OEBPS/s.css": css, "OEBPS/img/a.png": png,
  });
  const marks = [mark("h1", { at: at(0, 1, "The whole is more than the parts."), color: "yellow", note: "my margin note" }), mark("h2", { at: at(0, 0, "One"), color: "green", gone: true, note: "deleted note" })];

  it("re-imports cleanly with the original chapters and images intact and every note kept", () => {
    const out = exportAnnotatedEpub(make(), marks, { title: "Meditations", author: "Marcus Aurelius" });
    const z = unzipSync(out);
    expect(z["OEBPS/c1.xhtml"]).toEqual(chapter);
    expect(z["OEBPS/s.css"]).toEqual(css);
    expect(z["OEBPS/img/a.png"]).toEqual(png);
    const app = strFromU8(z["OEBPS/vicaria-notes.xhtml"]);
    expect(app).toContain("Vicaria Notes &amp; Highlights");
    expect(app).toContain("The whole is more than the parts.");
    expect(app).toContain("my margin note");
    expect(app).not.toContain("deleted note");
    expect(strFromU8(z["OEBPS/nav.xhtml"])).toContain("vicaria-notes.xhtml");
    const p = parseEpubSync(out, "aa11bb22cc33dd44", 1);
    expect(p.doc.sections.length).toBe(2);
    const text = p.doc.sections.flatMap(s => s.blocks).join("\n");
    expect(text).toContain("The whole is more than the parts.");
    expect(text).toContain("my margin note");
    expect(Object.keys(p.images)).toContain("OEBPS/img/a.png");
  });

  it("stores a book on two shelves once and keeps shelf membership in the manifest", () => {
    const books = [{ id: "b1", title: "Meditations", bytes: make(), marks }, { id: "b2", title: "Letters", bytes: make(), marks: [] }];
    const zip = unzipSync(exportCollectionZip(books, [{ name: "Stoics", bookIds: ["b1", "b2"] }, { name: "Favorites", bookIds: ["b1"] }]));
    expect(Object.keys(zip).filter(k => k.endsWith(".epub")).sort()).toEqual(["books/Letters.epub", "books/Meditations.epub"]);
    const man = JSON.parse(strFromU8(zip["manifest.json"]));
    expect(man.shelves.map((s: { name: string; bookIds: string[] }) => [s.name, s.bookIds])).toEqual([["Stoics", ["b1", "b2"]], ["Favorites", ["b1"]]]);
    expect(man.shelves[1].files).toEqual(["books/Meditations.epub"]);
    expect(strFromU8(zip["annotations.md"])).toContain("my margin note");
  });
});
