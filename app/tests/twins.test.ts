// A book already in the library is not added twice when the reader brings another copy of it (another edition, the
// same book from another shop): same title and author, different file. The same file is simply the same book.
import "fake-indexeddb/auto";
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { unzipSync, zipSync, strToU8 } from "fflate";
import { importBytes, importUnlessTwin, listBooks, twinKey } from "../src/core/library";
import { buildArticleEpub } from "../src/core/article";

const file = (p: string) => new Uint8Array(readFileSync(new URL(p, import.meta.url)));
// the same book in a different file: repacked with one more entry, so its bytes (and id) differ
const repacked = (b: Uint8Array) => { const { mimetype, ...rest } = unzipSync(b); return zipSync({ mimetype: [mimetype, { level: 0 }], ...rest, "extra.txt": strToU8("another shop") } as never); };
describe("twins", () => {
  it("matches title and author, ignoring case, accents and punctuation; never without an author", () => {
    expect(twinKey({ title: "Meditations", author: "Marcus Aurelius" })).toBe(twinKey({ title: "meditations.", author: "MARCUS  AURELIUS" }));
    expect(twinKey({ title: "Cien años", author: "García Márquez" })).toBe(twinKey({ title: "Cien anos", author: "Garcia Marquez" }));
    expect(twinKey({ title: "Untitled", author: "" })).toBe("");
  });
  it("another copy of a book here is a twin and adds nothing; the same file is the same book", async () => {
    const a = await importBytes(file("../public/classics/meditations.epub"));
    const before = (await listBooks()).length;
    const again = await importUnlessTwin(file("../public/classics/meditations.epub"));
    expect(again).toMatchObject({ twin: false, book: { id: a.id } });
    const other = await importUnlessTwin(repacked(file("../public/classics/meditations.epub")));
    expect(other.twin).toBe(true);
    expect(other.book.id).toBe(a.id); // the twin answer names the book already here
    expect((await listBooks()).length).toBe(before);
    const different = await importUnlessTwin(file("../../tests/corpus/pg132.epub"));
    expect(different.twin).toBe(false);
    expect((await listBooks()).length).toBe(before + 1);
  });
  it("a thread on X takes the place of a copy that has only its first post, and is a twin of one that has less", async () => {
    const post = (words: number) => buildArticleEpub({ title: "How I use the engine", author: "Ada", lang: "en", sourceUrl: "https://x.com/ada/status/1", bodyHtml: `<p>${"word ".repeat(words)}</p>`, wordCount: words, kind: "post", platform: "X" });
    const cut = (await importUnlessTwin(post(40))).book, whole = await importUnlessTwin(post(400));
    expect(whole).toMatchObject({ twin: false, old: { id: cut.id } }); expect(whole.book.id).not.toBe(cut.id);
    const { supersede } = await import("../src/core/same-source"); await supersede(whole.old!, whole.book);
    expect(await importUnlessTwin(post(300))).toMatchObject({ twin: true, book: { id: whole.book.id } });
  });
});
