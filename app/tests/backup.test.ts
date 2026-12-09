// A backup of any size restores: written and read as streams, one book in memory at a time, with every entry capped
// as it inflates. Older backups (manifest last, written in one piece) still restore.
import { describe, it, expect } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { writeBackup, readBackup, BACKUP_LIMITS } from "../src/core/backup";
import type { Op } from "../src/core/types";
import { readFileSync } from "node:fs";
// a real EPUB is itself a ZIP: its own headers inside a stored entry must not end that entry early
const EPUB = new Uint8Array(readFileSync(new URL("../public/classics/meditations.epub", import.meta.url)));

const op = (n: number): Op => ({ id: `dtest.${n}`, dev: "dtest", t: 1000 + n, k: "doc", v: { key: "shelves", id: `b${n}`, val: ["Stoics"] } });
const fake = (n: number, size: number) => ({ id: `b${n}`, sha256: `s${n}`, title: `T${n}`, author: "A", bytes: new Uint8Array(size).map((_, i) => (i * 31 + n) & 255) });
async function restore(file: Blob, limits = BACKUP_LIMITS) {
  const got: Uint8Array[] = [], ops: Op[] = [], seen: [number, number][] = [];
  const r = await readBackup(file, { book: async b => { got.push(b); }, ops: async o => { ops.push(...o); return o.length; } }, (d, t) => seen.push([d, t]), limits);
  return { r, got, ops, seen };
}

describe("backup", () => {
  it("round trip, with a book larger than the old 50 MB entry limit", async () => {
    const books = [fake(1, 1000), fake(2, 60 * 1024 * 1024), { ...fake(3, 0), bytes: EPUB }];
    const blob = await writeBackup(books, async sha => new Blob([books.find(b => b.sha256 === sha)!.bytes]), [op(1), op(2)]);
    const { r, got, ops, seen } = await restore(blob);
    expect(r).toEqual({ books: 3, ops: 2 });
    expect(got.map(b => b.length)).toEqual([1000, 60 * 1024 * 1024, EPUB.length]);
    expect(Buffer.from(got[2]).equals(Buffer.from(EPUB))).toBe(true);
    expect(got[1][12345]).toBe(books[1].bytes[12345]);
    expect(ops.map(o => o.id)).toEqual(["dtest.1", "dtest.2"]);
    expect(seen.at(-1)).toEqual([3, 3]);
    expect(seen[0]).toEqual([1, 3]); // the total is known from the first book
  });
  it("an older backup, written in one piece with the manifest last, restores", async () => {
    const old = zipSync({
      "books/s1.epub": [new Uint8Array(4000).fill(7), { level: 0 }],
      "ops.jsonl": strToU8([op(1), op(2)].map(o => JSON.stringify(o)).join("\n")),
      "manifest.json": strToU8(JSON.stringify({ format: "vicaria-backup", version: 1, books: [{ id: "b1" }] })),
    } as never);
    const { r, got, seen } = await restore(new Blob([old]));
    expect(r).toEqual({ books: 1, ops: 2 });
    expect(got[0].length).toBe(4000);
    expect(seen).toEqual([[1, 1]]);
  });
  it("refuses an entry that inflates past its cap, and too many entries", async () => {
    const books = [fake(1, 5000)];
    const blob = await writeBackup(books, async () => new Blob([books[0].bytes]), []);
    await expect(restore(blob, { ...BACKUP_LIMITS, book: 4000 })).rejects.toThrow(/too large to restore safely/);
    await expect(restore(blob, { ...BACKUP_LIMITS, entries: 2 })).rejects.toThrow(/too many files/);
  });
  it("an EPUB, or any file that is not a backup, is refused and nothing is imported", async () => {
    const epub = zipSync({ mimetype: strToU8("application/epub+zip"), "META-INF/container.xml": strToU8("<container/>") });
    const a = restore(new Blob([epub])); await expect(a).rejects.toThrow(/not a Vicaria backup/);
    await expect(restore(new Blob([strToU8("just some text")]))).rejects.toThrow(/not a Vicaria backup/);
    const wrong = zipSync({ "manifest.json": strToU8(JSON.stringify({ format: "something-else" })), "books/x.epub": new Uint8Array(10) });
    const got: Uint8Array[] = [];
    await expect(readBackup(new Blob([wrong]), { book: async b => { got.push(b); }, ops: async () => 0 })).rejects.toThrow(/not a Vicaria backup/);
    expect(got).toEqual([]);
  });
});
