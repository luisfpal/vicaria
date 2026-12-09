// Original book files, stored once by SHA-256. OPFS when the browser has it, IndexedDB otherwise.
// When native CompressionStream("gzip") shrinks the file by at least 10% (common for PDFs and uncompressed EPUBs),
// bytes are stored with a 4-byte "VGZ1" header and transparently decompressed back to exact original bytes on read.
import { get, put, del } from "./idb";

const MAGIC = new Uint8Array([0x56, 0x47, 0x5a, 0x31]); // "VGZ1"
const MAX_DECOMPRESSED = 200 * 1024 * 1024;

function isVgz(b: Uint8Array): boolean {
  return b.length >= 4 && b[0] === MAGIC[0] && b[1] === MAGIC[1] && b[2] === MAGIC[2] && b[3] === MAGIC[3];
}

async function compressIfSmaller(bytes: Uint8Array): Promise<Uint8Array> {
  // EPUBs are already ZIP archives (PK\x03\x04); keep their exact bytes on disk so SHA checks and sync chunks stay zero-copy.
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (isZip || typeof CompressionStream === "undefined" || bytes.length < 4096) return bytes;
  try {
    // Stream via Blob.stream().pipeThrough(...) so large files never deadlock CompressionStream backpressure.
    const gz = new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
    // Only keep compressed form if it saves at least 10% after the 4-byte header.
    if (gz.length + 4 < bytes.length * 0.9) {
      const out = new Uint8Array(gz.length + 4);
      out.set(MAGIC, 0);
      out.set(gz, 4);
      return out;
    }
  } catch { /* fall back to raw */ }
  return bytes;
}

async function maybeDecompress(blob: Blob): Promise<Blob> {
  if (blob.size <= 4) return blob;
  const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  if (!isVgz(head)) return blob;
  if (typeof DecompressionStream === "undefined") return blob;
  const ds = new DecompressionStream("gzip");
  const reader = blob.slice(4).stream().pipeThrough(ds).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_DECOMPRESSED) throw new Error("Compressed book exceeds size limit.");
    chunks.push(value);
  }
  return new Blob(chunks as BlobPart[], { type: blob.type || "application/epub+zip" });
}

async function dir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (!navigator.storage?.getDirectory) return null;
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle("originals", { create: true });
  } catch { return null; }
}

// one write per file at a time: two writers of the same file would truncate under each other
const writing = new Map<string, Promise<unknown>>();
export function saveOriginal(sha: string, bytes: Uint8Array): Promise<"opfs" | "idb"> {
  const run = (writing.get(sha) ?? Promise.resolve()).catch(() => {}).then(() => writeOriginal(sha, bytes));
  writing.set(sha, run); run.finally(() => { if (writing.get(sha) === run) writing.delete(sha); }).catch(() => {});
  return run;
}
async function writeOriginal(sha: string, bytes: Uint8Array): Promise<"opfs" | "idb"> {
  const payload = await compressIfSmaller(bytes);
  const d = await dir();
  if (d) {
    // files are named by their SHA-256, so one of the right size is this file: never rewrite it (a rewrite truncates
    // first, and a reader or a peer fetching the book at that moment would get an empty or partial file)
    try {
      const existingSize = (await (await d.getFileHandle(`${sha}.epub`)).getFile()).size;
      if (existingSize === payload.length || existingSize === bytes.length) return "opfs";
    } catch { /* not there yet */ }
    try {
      const fh = await d.getFileHandle(`${sha}.epub`, { create: true });
      const h = fh as FileSystemFileHandle & { createSyncAccessHandle?: () => Promise<{ write(b: BufferSource, o?: { at: number }): number; truncate(n: number): void; flush(): void; close(): void }> };
      if (typeof h.createSyncAccessHandle === "function" && typeof (globalThis as { document?: unknown }).document === "undefined") {
        const a = await h.createSyncAccessHandle(); a.truncate(0); a.write(payload as BufferSource, { at: 0 }); a.flush(); a.close();
      } else {
        const w = await fh.createWritable(); await w.write(payload as BufferSource); await w.close();
      }
      return "opfs";
    } catch { /* fall through to IndexedDB */ }
  }
  await put("originals", new Blob([payload as BlobPart], { type: "application/epub+zip" }), sha);
  return "idb";
}

export async function readOriginal(sha: string): Promise<Blob | null> {
  const d = await dir();
  if (d) { try { const f = await (await d.getFileHandle(`${sha}.epub`)).getFile(); if (f.size) return await maybeDecompress(f); } catch { /* not in OPFS */ } }
  const b = (await get<Blob>("originals", sha)) || null;
  return b ? await maybeDecompress(b) : null;
}

export async function deleteOriginal(sha: string) {
  const d = await dir();
  if (d) { try { await d.removeEntry(`${sha}.epub`); } catch { /* absent */ } }
  await del("originals", sha);
}
