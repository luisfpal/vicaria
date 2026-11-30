// Defense-in-depth safety guards for untrusted EPUB, PDF, and backup files.
// Runs in workers and Node tests (zero DOM dependency).
import { unzipSync, strFromU8, strToU8 } from "fflate";

export const MAX_BOOK_BYTES = 150 * 1024 * 1024;       // 150 MB compressed book / PDF
export const MAX_ZIP_ENTRIES = 4000;                   // max files inside an EPUB / backup archive
export const MAX_ZIP_ENTRY_BYTES = 50 * 1024 * 1024;   // 50 MB max single inflated entry
export const MAX_ZIP_TOTAL_BYTES = 250 * 1024 * 1024;  // 250 MB max total inflated bytes
export const MAX_ZIP_RATIO = 120;                      // reject >120x ratio on entries > 5 MB
const RATIO_CHECK_MIN_BYTES = 5 * 1024 * 1024;

export function isZipMagic(b: Uint8Array): boolean {
  return b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05) && (b[3] === 0x04 || b[3] === 0x06);
}

export function isPdfMagic(b: Uint8Array): boolean {
  return b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d; // %PDF-
}

export interface SafeUnzipLimits {
  maxArchiveBytes?: number;
  maxEntries?: number;
  maxEntryBytes?: number;
  maxTotalBytes?: number;
  maxRatio?: number;
}

// Safely inflate a ZIP archive while defending against zip bombs, excessive entry counts,
// and forged central-directory headers.
export function safeUnzip(bytes: Uint8Array, limits: SafeUnzipLimits = {}): Record<string, Uint8Array> {
  const maxArchive = limits.maxArchiveBytes ?? MAX_BOOK_BYTES;
  const maxEntries = limits.maxEntries ?? MAX_ZIP_ENTRIES;
  const maxEntry = limits.maxEntryBytes ?? MAX_ZIP_ENTRY_BYTES;
  const maxTotal = limits.maxTotalBytes ?? MAX_ZIP_TOTAL_BYTES;
  const maxRatio = limits.maxRatio ?? MAX_ZIP_RATIO;

  if (bytes.byteLength > maxArchive) {
    throw new Error("This file is too large to open safely.");
  }
  if (!isZipMagic(bytes)) {
    throw new Error("This file is not a valid ZIP archive.");
  }

  let entries = 0;
  let declaredTotal = 0;
  let rejected: string | null = null;

  const files = unzipSync(bytes, {
    filter(file) {
      if (rejected) return false;
      entries++;
      if (entries > maxEntries) {
        rejected = "This archive contains too many files to open safely.";
        return false;
      }
      if (file.originalSize > maxEntry) {
        rejected = "A file inside this archive is too large to unpack safely.";
        return false;
      }
      declaredTotal += file.originalSize;
      if (declaredTotal > maxTotal) {
        rejected = "This archive expands to more data than allowed (possible zip bomb).";
        return false;
      }
      const compressed = Math.max(file.size, 1);
      if (file.originalSize >= RATIO_CHECK_MIN_BYTES && file.originalSize / compressed > maxRatio) {
        rejected = "This archive has an unsafe compression ratio (possible zip bomb).";
        return false;
      }
      return true;
    },
  });

  if (rejected) throw new Error(rejected);

  // Post-inflation verification in case zip headers lied about originalSize.
  let actualTotal = 0;
  for (const data of Object.values(files)) {
    if (data.byteLength > maxEntry) {
      throw new Error("A file inside this archive is too large to unpack safely.");
    }
    actualTotal += data.byteLength;
    if (actualTotal > maxTotal) {
      throw new Error("This archive expands to more data than allowed (possible zip bomb).");
    }
  }
  return files;
}

// Strip active scripting, foreignObject HTML, event handlers, and remote URLs from untrusted SVG images.
export function sanitizeSvgText(svg: string): string {
  let out = svg;
  // Remove active or embedded elements completely
  out = out.replace(/<(script|foreignObject|iframe|object|embed|applet|meta|base|link)\b[\s\S]*?<\/\1\s*>/gi, "");
  out = out.replace(/<(script|foreignObject|iframe|object|embed|applet|meta|base|link)\b[^>]*\/?>/gi, "");
  // Remove on* event handler attributes (quoted or unquoted)
  out = out.replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  // Block javascript:, vbscript:, data:text/html, and external http(s):// / // references
  out = out.replace(/\b((?:xlink:)?href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (_m, attr, dq, sq) => {
    const val = (dq ?? sq ?? "").trim();
    if (/^(#|data:image\/(?:png|jpeg|jpg|gif|webp);base64,)/i.test(val)) return `${attr}="${val}"`;
    return "";
  });
  // Strip remote CSS url(...) and @import inside inline <style> blocks
  out = out.replace(/@import\b[^;]+;?/gi, "");
  out = out.replace(/url\(\s*['"]?\s*(?:https?:|\/\/|javascript:|vbscript:|data:text\/)[^)]*\)/gi, "none");
  return out;
}

export function sanitizeSvgBytes(bytes: Uint8Array): Uint8Array {
  return strToU8(sanitizeSvgText(strFromU8(bytes)));
}

// Inspect raw PDF bytes for active-content tokens (diagnostics / security tests).
// Note: PDF.js in Vicaria runs with isEvalSupported: false and without JS scripting enabled,
// so these tokens never execute; this detector makes security assertions verifiable.
const PDF_ACTIVE_RE = /\/(JavaScript|JS|Launch|RichMedia|SubmitForm|ImportData|GoToR)\b/g;
export function scanPdfActiveTokens(bytes: Uint8Array): string[] {
  const found = new Set<string>();
  // Scan in ASCII chunks without blowing up memory on large PDFs
  const step = 1024 * 1024;
  for (let off = 0; off < bytes.byteLength; off += step) {
    const end = Math.min(bytes.byteLength, off + step + 32);
    const chunk = new TextDecoder("latin1").decode(bytes.subarray(off, end));
    PDF_ACTIVE_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = PDF_ACTIVE_RE.exec(chunk))) found.add(m[1]);
  }
  return [...found];
}
