// Importing and reading books from storage. Import runs in a worker; reads are cheap and incremental:
// opening a book loads its head (meta, toc, notes) and one section, never the whole book.
import { PARSER_VERSION, type BookDoc, type Section } from "./types";
import { get, put, tx, bookRange } from "./idb";
import { parseEpub, sha256 } from "./epub";
const isPdf = (b: Uint8Array) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46; // %PDF
import { saveOriginal, readOriginal } from "./originals";

import { sameSource } from "./same-source";
import { sourceKey } from "./source-key";
import { type Head, type LibraryBook, listBooks, head, section } from "./read";
export * from "./read";

type ImportOpts = { addedAt?: number; name?: string };
const parse = async (bytes: Uint8Array, opts: ImportOpts) => isPdf(bytes)
  ? (await import("./pdf")).parsePdf(bytes, await sha256(bytes), opts.addedAt ?? Date.now(), opts.name)
  : parseEpub(bytes, opts.addedAt ?? Date.now());
export async function importBytes(bytes: Uint8Array, opts: ImportOpts = {}): Promise<LibraryBook> { return commit(bytes, await parse(bytes, opts)); }
// A file whose title and author match a book already here (another edition, the same book from another shop) is
// not added again: the reader is told, and can add it anyway. The same file is the same book (same id), never a
// twin. Without an author nothing is matched (scanned PDFs are often all "Untitled").
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export const twinKey = (b: { title: string; author: string }) => { const t = plain(b.title), a = plain(b.author); return t && a ? `${t}|${a}` : ""; };
export async function importUnlessTwin(bytes: Uint8Array, opts: ImportOpts = {}): Promise<{ book: LibraryBook; twin: boolean; old?: LibraryBook }> {
  const p = await parse(bytes, opts), key = twinKey(p.doc.meta), books = await listBooks();
  // a saved link is the same item when its source is: a post saved twice, a video shared from another app
  const same = sameSource(p.doc.meta, books)[0];
  if (same && await better(p.doc, same)) return { book: await commit(bytes, p), twin: false, old: same };
  const twin = same ?? books.find(b => b.id !== p.doc.meta.id && key && twinKey(b) === key);
  return twin ? { book: twin, twin: true } : { book: await commit(bytes, p), twin: false };
}
// The page of an item that an older version saved, read again: a fuller copy, or the paper or the book that the page was about,
// takes its place and its date in the library. It is read first and put there when the reader is not looking: the function
// that comes back does that
export async function fullerCopy(bytes: Uint8Array, id: string, asked = false): Promise<(() => Promise<{ book: LibraryBook; old: LibraryBook } | null>) | null> {
  const old = await get<LibraryBook>("books", id); if (!old) return null;
  const p = await parse(bytes, { addedAt: old.addedAt }), { meta } = p.doc;
  // a thread's address is its first post's, whichever of them was shared
  // asked for by hand, it is taken as it is now; only an article of which the site sends less than half is not
  if (meta.id !== id && asked && (meta.kind === "post" || p.doc.stats.words > old.words / 2)) return place(bytes, p, id);
  if (meta.id === id || !(isPdf(bytes) || !meta.sourceUrl || await better(p.doc, old, meta.kind === "post" || sourceKey(meta.sourceUrl) === sourceKey(old.sourceUrl)))) return null;
  return place(bytes, p, id);
}
const place = (bytes: Uint8Array, p: Awaited<ReturnType<typeof parse>>, id: string) => async () => { const now = await get<LibraryBook>("books", id); return now ? { book: await commit(bytes, p), old: now } : null; }; // removed meanwhile: it stays removed
// A link shared again: does the page as it is now take the place of our copy? One that reads
// differently and lost nothing does: a thread that went on, a post that was saved without its pictures or its line breaks
// (up to 1.3.1). Not when the site answers with half of it, or without its pictures.
async function better(fresh: BookDoc, old: LibraryBook, same = sourceKey(fresh.meta.sourceUrl) === sourceKey(old.sourceUrl)): Promise<boolean> {
  const { words, images } = fresh.stats;
  if (fresh.meta.id === old.id || !same) return false;
  if (!/^(article|post)$/.test(fresh.meta.kind ?? "")) return false;
  if (words < old.words * 0.95 || images < ((await head(old.id))?.stats.images ?? 0)) return false;
  const was = await Promise.all(fresh.sections.map(s => section(old.id, s.idx))), text = (xs: (Section | undefined)[]) => xs.map(s => s?.html ?? "").join("").replace(/\s+/g, "");
  return text(fresh.sections) !== text(was);
}
// Asked for again, it is wanted now: it stands first in the library, as what is new does
export async function toFront(id: string): Promise<LibraryBook | undefined> {
  const b = await get<LibraryBook>("books", id); if (!b) return;
  const book = { ...b, addedAt: Date.now() }; await put("books", book); return book;
}
async function commit(bytes: Uint8Array, { doc, images }: Awaited<ReturnType<typeof parse>>): Promise<LibraryBook> {
  const existing = await get<LibraryBook>("books", doc.meta.id);
  const storage = await saveOriginal(doc.meta.sha256, bytes);
  const book: LibraryBook = { ...doc.meta, addedAt: existing?.addedAt ?? doc.meta.addedAt, v: PARSER_VERSION, words: doc.stats.words, sections: doc.sections.length, storage };
  await store(doc, images, book);
  return book;
}

async function store(doc: BookDoc, images: Record<string, Uint8Array>, book: LibraryBook) {
  const id = doc.meta.id;
  const { sections, passages, ...rest } = doc;
  const head: Head = { ...rest, meta: { ...rest.meta, addedAt: book.addedAt }, sectionInfo: sections.map(s => ({ idx: s.idx, title: s.title, kind: s.kind, linear: s.linear, blocks: s.blocks.length, fixed: s.fixed })) };
  await tx(["books", "heads", "sections", "passages", "images"], t => {
    t.objectStore("sections").delete(bookRange(id));
    t.objectStore("images").delete(bookRange(id));
    t.objectStore("heads").put(head);
    for (const s of sections) t.objectStore("sections").put(s, [id, s.idx]);
    t.objectStore("passages").put(passages, id);
    for (const [p, b] of Object.entries(images)) t.objectStore("images").put(new Blob([b as BlobPart], { type: doc.images[p] || "application/octet-stream" }), [id, p]);
    t.objectStore("books").put(book);
  });
}

export async function reparseIfStale(book: LibraryBook): Promise<LibraryBook> {
  if (book.v >= PARSER_VERSION) return book;
  const blob = await readOriginal(book.sha256);
  if (!blob) return book;
  return importBytes(new Uint8Array(await blob.arrayBuffer()), { addedAt: book.addedAt, name: book.title }); // a PDF may have its name from its file alone
}


export { removeBook } from "./library-remove";
export { readOriginal };
