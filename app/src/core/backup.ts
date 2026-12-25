// A backup is one ZIP: manifest.json (first since this version, last in older backups), each book's original file
// as books/<sha256>.epub (stored as is: EPUB and PDF are compressed already; PDFs keep the .epub name, as version 1
// did), and ops.jsonl, one op per line. Both directions stream, so a library of any size backs up and restores
// while memory holds one book at a time. Reading trusts nothing: each entry is capped as it inflates, entries that
// are not part of a backup are skipped without inflating, and the number of entries is capped.
import { Unzip, UnzipInflate, deflateSync, strToU8, strFromU8 } from "fflate";
import { MAX_BOOK_BYTES, isZipMagic } from "./book-safety";
import type { Op } from "./types";

export const BACKUP_LIMITS = { entries: 20_000, book: MAX_BOOK_BYTES, ops: 512 * 1024 * 1024, manifest: 4 * 1024 * 1024 };
export interface BackupBook { id: string; sha256: string; title: string; author: string }
const NOT_A_BACKUP = "This is not a Vicaria backup file.";
// written parts become a Blob every 32 MB, which lets the browser keep them out of the page's memory
const SPILL = 32 * 1024 * 1024;

export async function writeBackup(books: BackupBook[], read: (sha256: string) => Promise<Blob | null | undefined>, ops: Op[], onBook?: (done: number, total: number) => void): Promise<Blob> {
  const z = new ZipWriter();
  z.add("manifest.json", strToU8(JSON.stringify({ format: "vicaria-backup", version: 1, created: new Date().toISOString(), books: books.map(b => ({ id: b.id, sha256: b.sha256, title: b.title, author: b.author })) }, null, 1)), true);
  let n = 0;
  for (const b of books) {
    const file = await read(b.sha256);
    if (file) z.add(`books/${b.sha256}.epub`, new Uint8Array(await file.arrayBuffer()), false);
    onBook?.(++n, books.length);
  }
  z.add("ops.jsonl", strToU8(ops.map(o => JSON.stringify(o)).join("\n")), true);
  return z.end();
}

// A ZIP written entry by entry with each entry's CRC and sizes in its local header. A reader that streams (ours)
// finds the end of a stored entry from that size; without it (a data descriptor after the data, as streaming
// writers use) it has to look for the next header, and a book is itself a ZIP full of headers. Past 4 GB the
// central directory gets ZIP64 records, so other tools open large backups too. Entries stay under 4 GB each.
const CRC_TABLE = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
export function crc32(d: Uint8Array): number { let c = -1; for (let i = 0; i < d.length; i++) c = CRC_TABLE[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
class ZipWriter {
  private blob = new Blob([]); private parts: Uint8Array<ArrayBuffer>[] = []; private held = 0; private at = 0;
  private dir: { name: Uint8Array; crc: number; csize: number; size: number; method: number; offset: number }[] = [];
  private push(b: Uint8Array<ArrayBuffer>) {
    this.parts.push(b); this.held += b.length; this.at += b.length;
    if (this.held >= SPILL) { this.blob = new Blob([this.blob, ...this.parts]); this.parts = []; this.held = 0; }
  }
  add(name: string, data: Uint8Array, compress: boolean) {
    const n = strToU8(name), body = compress ? deflateSync(data, { level: 6 }) : data, e = { name: n, crc: crc32(data), csize: body.length, size: data.length, method: compress ? 8 : 0, offset: this.at };
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(8, e.method, true);
    h.setUint32(10, 0x00210000, true); // 1980-01-01, a fixed date: the same library gives the same bytes
    h.setUint32(14, e.crc, true); h.setUint32(18, e.csize, true); h.setUint32(22, e.size, true); h.setUint16(26, n.length, true);
    this.push(new Uint8Array(h.buffer)); this.push(n as Uint8Array<ArrayBuffer>); this.push(body as Uint8Array<ArrayBuffer>);
    this.dir.push(e);
  }
  end(): Blob {
    const start = this.at, big = start > 0xfffffffe;
    for (const e of this.dir) {
      const far = e.offset > 0xfffffffe, h = new DataView(new ArrayBuffer(46 + (far ? 12 : 0)));
      h.setUint32(0, 0x02014b50, true); h.setUint16(4, far ? 45 : 20, true); h.setUint16(6, far ? 45 : 20, true); h.setUint16(8, 0x800, true); h.setUint16(10, e.method, true);
      h.setUint32(12, 0x00210000, true); h.setUint32(16, e.crc, true); h.setUint32(20, e.csize, true); h.setUint32(24, e.size, true);
      h.setUint16(28, e.name.length, true); h.setUint16(30, far ? 12 : 0, true); h.setUint32(42, far ? 0xffffffff : e.offset, true);
      this.push(new Uint8Array(h.buffer.slice(0, 46))); this.push(e.name as Uint8Array<ArrayBuffer>);
      if (far) { const x = new DataView(new ArrayBuffer(12)); x.setUint16(0, 1, true); x.setUint16(2, 8, true); x.setBigUint64(4, BigInt(e.offset), true); this.push(new Uint8Array(x.buffer)); }
    }
    const size = this.at - start, count = this.dir.length;
    if (big || count > 0xfffe) {
      const z64 = this.at, r = new DataView(new ArrayBuffer(56 + 20));
      r.setUint32(0, 0x06064b50, true); r.setBigUint64(4, 44n, true); r.setUint16(12, 45, true); r.setUint16(14, 45, true);
      r.setBigUint64(24, BigInt(count), true); r.setBigUint64(32, BigInt(count), true); r.setBigUint64(40, BigInt(size), true); r.setBigUint64(48, BigInt(start), true);
      r.setUint32(56, 0x07064b50, true); r.setBigUint64(64, BigInt(z64), true); r.setUint32(72, 1, true);
      this.push(new Uint8Array(r.buffer));
    }
    const eocd = new DataView(new ArrayBuffer(22));
    eocd.setUint32(0, 0x06054b50, true); eocd.setUint16(8, Math.min(count, 0xffff), true); eocd.setUint16(10, Math.min(count, 0xffff), true);
    eocd.setUint32(12, Math.min(size, 0xffffffff), true); eocd.setUint32(16, big ? 0xffffffff : start, true);
    this.push(new Uint8Array(eocd.buffer));
    return new Blob([this.blob, ...this.parts], { type: "application/zip" });
  }
}

// The number of books, from the archive's end record (entries minus the manifest and the op log), so progress has a
// total before the manifest is read; older backups put the manifest last.
async function bookCount(file: Blob): Promise<number> {
  if (file.size < 22) return 0;
  const end = new DataView(await file.slice(file.size - 22).arrayBuffer());
  return end.getUint32(0, true) === 0x06054b50 ? Math.max(0, end.getUint16(10, true) - 2) : 0;
}

export async function readBackup(file: Blob, on: { book: (bytes: Uint8Array, name?: string) => Promise<unknown>; ops: (ops: Op[]) => Promise<number> }, onBook?: (done: number, total: number) => void, limits = BACKUP_LIMITS): Promise<{ books: number; ops: number }> {
  if (!isZipMagic(new Uint8Array(await file.slice(0, 4).arrayBuffer()))) throw new Error(NOT_A_BACKUP);
  const ready: { name: string; bytes: Uint8Array }[] = [];
  let failed: Error | null = null, entries = 0, manifest = false, opsText = "", total = await bookCount(file), books = 0;
  const names = new Map<string, string>(); // a PDF may have its title from its file's name alone
  const cap = (name: string) => name === "manifest.json" ? limits.manifest : name === "ops.jsonl" ? limits.ops : /^books\/[^/]+\.epub$/.test(name) ? limits.book : 0;
  const uz = new Unzip(); uz.register(UnzipInflate);
  uz.onfile = f => {
    if (failed) return;
    if (++entries > limits.entries) { failed = new Error("This backup contains too many files to open safely."); return; }
    const max = cap(f.name); if (!max) return; // not started: skipped without inflating
    const chunks: Uint8Array[] = []; let size = 0;
    f.ondata = (err, d, final) => {
      if (failed) return;
      if (err) { failed = err; return; }
      size += d.length;
      if (size > max) { failed = new Error("A file inside this backup is too large to restore safely."); f.terminate(); return; }
      chunks.push(d);
      if (final) { const all = new Uint8Array(size); let p = 0; for (const c of chunks) { all.set(c, p); p += c.length; } ready.push({ name: f.name, bytes: all }); }
    };
    f.start();
  };
  const reader = file.stream().getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      uz.push(value ?? new Uint8Array(0), done);
      if (failed) throw failed;
      // each finished entry is handled before the next chunk is read: one book in memory at a time
      for (let e = ready.shift(); e; e = ready.shift()) {
        if (e.name === "manifest.json") {
          const m = JSON.parse(strFromU8(e.bytes)) as { format?: string; books?: Partial<BackupBook>[] };
          if (m?.format !== "vicaria-backup") throw new Error(NOT_A_BACKUP);
          manifest = true; if (Array.isArray(m.books)) { total = Math.max(total, m.books.length); for (const b of m.books) if (b?.sha256 && typeof b.title === "string") names.set(`books/${b.sha256}.epub`, b.title); }
        } else if (e.name === "ops.jsonl") opsText = strFromU8(e.bytes);
        else { await on.book(e.bytes, names.get(e.name)); onBook?.(++books, Math.max(total, books)); }
      }
      if (done) break;
    }
  } finally { reader.releaseLock(); }
  if (!manifest) throw new Error(NOT_A_BACKUP);
  const ops = opsText ? await on.ops(opsText.split("\n").filter(Boolean).map(l => JSON.parse(l) as Op)) : 0;
  return { books, ops };
}
