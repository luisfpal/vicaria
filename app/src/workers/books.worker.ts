// Heavy work off the page: import, re-import, search inside a book, backup and restore.
import { around } from "../core/snippet";
import { serve, progress } from "./rpc";
import { sameSource, supersede, mergeSameSource } from "../core/same-source";
import { importBytes, importUnlessTwin, fullerCopy, toFront, listBooks, reparseIfStale, section, head, readOriginal } from "../core/library";
import { allOps, mergeOps, anchorsMap, resolver, clean, compact } from "../core/ops";
import { foldMarks } from "../core/marks";
import { fold, placesOf } from "../core/find";
import { bookStats } from "../core/ideas";
import { buildVocab } from "../core/tags";
import { sourceOf } from "../wiser/source";
import { shelfStates, shelfPlan, trashBook, restoreBook, deleteForever, trashList, purgeTrash, recordAdded } from "../core/shelf";
import { exportFiles, type ExportBook, type Labels, type ModelLinks } from "../core/export";
import { migrate } from "../core/migrate";
import { legacyStamp, readLegacy, migrateLegacy, relocateStale, reanchorAll, type LegacyReport } from "../core/legacy";
import { get, put } from "../core/idb";
import { zipSync, strToU8 } from "fflate";
import { writeBackup, readBackup } from "../core/backup";
import { searchLibrary, forget, type Ask, type Item } from "../ai/library-search";
import { passages } from "../core/read";
import { PARSER_VERSION, type Op } from "../core/types";
import type { LibraryBook } from "../core/read";

// One import at a time: two saves of the same link landing together must not both see it missing.
let queue: Promise<unknown> = Promise.resolve();
const one = <T,>(f: () => Promise<T>): Promise<T> => { const r = queue.then(f, f); queue = r.catch(() => {}); return r; };

// A fresh copy of a link already here takes the old copy's place (same-source.ts), so there is only ever one.
// asked: by the reader. What a paired device sent is no decision: said again here, it undid a removal made meanwhile
async function added(bytes: Uint8Array, name?: string, asked = true) {
  const before = await listBooks();
  const b = await importBytes(bytes, { name }); await recordAdded(b, !asked || before.some(x => x.id === b.id));
  const now = resolver(await allOps()).bookOf({ v: { book: b.id } });
  for (const other of sameSource(b, before)) { if (other.id !== now) await supersede(other, b); else { await supersede(b, other); return other; } } // an old copy, from a device that still has it
  return b;
}

const waiting = new Map<string, NonNullable<Awaited<ReturnType<typeof fullerCopy>>>>();


// The page calls these by name through workers/rpc.ts; their types (BooksApi) check every call at build time.
const api = {
  async init() { await migrate(); return true; },
  // Moves the 0.x library on this device, if there is one and it changed since the last move. The 0.x database is
  // only read. Returns null when there was nothing to do.
  async legacy() {
    await migrate();
    const stamp = await legacyStamp(); if (stamp == null) return null;
    if ((await get<number>("kv", "legacyStamp")) === stamp) return null;
    const first = !(await get("kv", "legacy"));
    const files = await readLegacy(); if (!files) return null;
    const report = await migrateLegacy(files, b => importBytes(b), p => progress({ step: "legacy", ...p }));
    await put("kv", stamp, "legacyStamp");
    return { first, report };
  },
  // Marks across the library for the Places page: bookmarks, loved places and notes, newest first.
  async marksAcross() {
    const ops = await allOps();
    const ms = foldMarks(ops, undefined, resolver(ops, await anchorsMap())).filter(m => !m.gone && m.at && (m.bookmark || m.loved || m.note || m.tags.length > 0));
    const titles = new Map((await listBooks()).map(b => [b.id, b.title]));
    return ms.filter(m => titles.has(m.book)).map(m => ({ id: m.id, book: m.book, title: titles.get(m.book)!, at: { section: m.at!.section, block: m.at!.block }, exact: (m.at!.exact || "").slice(0, 300), note: (m.note || "").slice(0, 600), name: m.bookmark?.name, color: m.color, loved: !!m.loved, bookmark: !!m.bookmark, tags: m.tags, edited: m.edited }))
      .sort((a, b) => b.edited - a.edited);
  },
  // Every tag on a live mark in the library with how many marks carry it, most used first.
  async tagCounts() {
    const ops = await allOps();
    return buildVocab(foldMarks(ops, undefined, resolver(ops, await anchorsMap())).filter(m => !m.gone).map(m => m.tags));
  },
  // Marks and tags per book for the Ideas page.
  async ideas() {
    const ops = await allOps();
    return bookStats(foldMarks(ops, undefined, resolver(ops, await anchorsMap())));
  },
  // What Wiser may draw from: highlights, notes, tags and clusters, clipped (src/wiser/source.ts).
  async wiserSource() {
    const ops = await allOps();
    return sourceOf(foldMarks(ops, undefined, resolver(ops, await anchorsMap())), await listBooks());
  },
  // the passages of the whole library that answer a question (ai/library-search.ts)
  async searchLibrary(items: Item[], ask: Ask) { return searchLibrary(items, ask, passages, async (id, s) => (await section(id, s))?.blocks); },
  async compact() { return compact(); },
  async trash(id: string) { forget(id); const b = await get<LibraryBook>("books", id); if (b) await trashBook(b); return listBooks(); },
  async restoreBook(id: string) { const b = await restoreBook(id, importBytes); return { book: b, books: await listBooks() }; },
  async deleteForever(id: string) { await deleteForever(id); return trashList(); },
  async trashList() { await purgeTrash(); return trashList(); },
  // after changes arrived from another device: find 0.x quotes and re-read anchors, then match the newest remove and restore
  // of every book
  async afterSync() {
    await reanchorAll(); await relocateStale();
    const ops = await allOps(), r = resolver(ops);
    const here = new Set((await listBooks()).map(b => b.id)), trashed = new Set((await trashList()).map(t => t.id));
    const plan = shelfPlan(shelfStates(ops, r), here, trashed, id => r.bookOf({ v: { book: id } })!);
    for (const id of plan.remove) { const b = await get<LibraryBook>("books", id); if (b) await trashBook(b, false); }
    for (const id of plan.restore) await restoreBook(id, importBytes, false);
    return listBooks();
  },
  async legacyReport() { return (await get<LegacyReport>("kv", "legacy")) || null; },
  async importFile(bytes: ArrayBuffer, name?: string) { await migrate(); return one(() => added(new Uint8Array(bytes), name)); },
  async arrived(bytes: ArrayBuffer) { await migrate(); return one(() => added(new Uint8Array(bytes), undefined, false)); },
  // a file chosen by the reader: a book whose title and author are already here comes back as a twin, not added.
  // about: the page saved earlier about this very paper or book, which is no copy of it: the file takes its place
  async importNew(bytes: ArrayBuffer, name?: string, about?: string) {
    await migrate();
    return one(async () => {
      const before = new Set((await listBooks()).map(b => b.id));
      if (about) {
        const book = await added(new Uint8Array(bytes), name), page = await get<LibraryBook>("books", about);
        if (page) await supersede(page, book);
        return { book, twin: false, here: before.has(book.id) };
      }
      const r = await importUnlessTwin(new Uint8Array(bytes), { name }), here = before.has(r.book.id);
      if (!r.twin) await recordAdded(r.book, here);
      if (r.old) await supersede(r.old, r.book);
      return { ...r, here, book: here || r.twin ? await toFront(r.book.id) ?? r.book : r.book };
    });
  },
  async toFront(id: string) { return one(() => toFront(id)); },
  // an item of an older version, read again when it was opened (ui/reread.ts): is there more of it now? Then it waits here
  // until the reader has let go of the old copy
  async fuller(bytes: ArrayBuffer, id: string, asked?: boolean) {
    const take = await fullerCopy(new Uint8Array(bytes), id, asked); if (take) waiting.set(id, take);
    return !!take;
  },
  async takePlace(id: string) {
    const take = waiting.get(id); waiting.delete(id);
    return one(async () => {
      const r = await take?.(); if (!r) return null;
      await recordAdded(r.book, false); await supersede(r.old, r.book); return r.book;
    });
  },
  async importUrl(url: string) {
    await migrate();
    const r = await fetch(url);
    if (!r.ok) throw new Error(`download failed (${r.status})`);
    const buf = new Uint8Array(await r.arrayBuffer());
    return one(() => added(buf));
  },
  // items an older version read are read again. here: where the reader is in each, as this device remembers it; what comes back
  // is where those words stand now
  async refresh(here: Record<string, { section: number; block: number }> = {}) {
    await one(mergeSameSource).catch(e => console.warn("merging copies of one link", e)); // saved twice before the rule
    const now: typeof here = {};
    let reread = false, ops: Op[] | undefined;
    for (const b of await listBooks()) {
      if (b.v >= PARSER_VERSION) continue;
      const { placeIn, carryPlace, placeNow, wordsAt } = await import("../core/keep-place");
      const place = await placeIn(ops ??= await allOps(), b.id), spot = here[b.id] && await wordsAt(b.id, here[b.id]);
      if (await reparseIfStale(b) === b) continue;
      reread = true; if (place) await carryPlace(place);
      const at = spot && await placeNow(spot); if (at) now[b.id] = at;
    }
    if (reread) await relocateStale(); // marks made against the old reading of these books
    // quotes from 0.x not yet placed: a placing that was cut short (the app closed, a page reload) resumes here,
    // since nothing else would start it again until another change arrives. Not awaited: the shelf need not wait,
    // and an open book redraws when the anchors land.
    void reanchorAll().catch(() => {});
    return now;
  },
  async search(bookId: string, q: string, limit = 5000) {
    const h = await head(bookId); if (!h) return [];
    const needle = fold(q.trim()); if (needle.length < 2) return [];
    const hits: { section: number; block: number; nth: number; offset: number; before: string; match: string; after: string; title: string }[] = [];
    for (const info of h.sectionInfo) {
      const s = await section(bookId, info.idx); if (!s) continue;
      // the chapter a paragraph stands in: a file of a book may hold many of them
      const under = (b: number) => h.toc.filter(t => t.section < info.idx || t.section === info.idx && (t.block <= b || h.meta.format === "pdf")).pop()?.title || info.title;
      s.blocks.forEach((t, b) => {
        let nth = 0, title = ""; for (const { at: i, end } of placesOf(t, needle)) {
          if (hits.length >= limit) break;
          hits.push({ section: info.idx, block: b, nth: nth++, offset: i, ...around(t, i, end - i), match: t.slice(i, end), title: title ||= under(b) });
        }
      });
      if (hits.length >= limit) break;
    }
    return hits;
  },
  async backup() {
    // only ops that would be accepted back
    const ops = (await allOps()).map(o => clean(o)).filter((o): o is Op => !!o);
    return writeBackup(await listBooks(), readOriginal, ops, (done, total) => progress({ step: "backup", done, total }));
  },
  async restore(file: Blob) {
    await migrate();
    const r = await readBackup(file, { book: (b, name) => importBytes(b, { name }), ops: async ops => (await mergeOps(ops)).length }, (done, total) => progress({ step: "restore", done, total }));
    await relocateStale();
    await compact();
    return r;
  },
  async markdown(labels: Labels = {}, models: ModelLinks = {}) {
    const ops = await allOps();
    const marks = foldMarks(ops, undefined, resolver(ops, await anchorsMap()));
    const list: ExportBook[] = [];
    for (const b of await listBooks()) list.push({ id: b.id, title: b.title, author: b.author, sha256: b.sha256, toc: (await head(b.id))?.toc ?? [], kind: b.kind, sourceUrl: b.sourceUrl });
    const files = Object.fromEntries(Object.entries(exportFiles(list, marks, labels, models)).map(([k, v]) => [k, strToU8(v)]));
    return new Blob([zipSync(files, { level: 1 }) as BlobPart], { type: "application/zip" });
  },
};
serve(api);
export type BooksApi = typeof api;
