// What PDF.js asks for by name, beside its own code, when a file calls for it: the decoders of scanned pages (JPEG 2000,
// JBIG2), the standard fonts a PDF may name without carrying them, and the character maps of Chinese, Japanese and
// Korean files. The build puts them in assets/pdfjs (vite.config.ts). Nobody had told it where they are, and every page
// of a scanned book was white.
import { BASE } from "./path";

const ROOT = import.meta.env.DEV ? "/node_modules/pdfjs-dist" : `${BASE}/assets/pdfjs`;
const FOLDER = { cMapUrl: "cmaps", standardFontDataUrl: "standard_fonts", wasmUrl: "wasm" };
export class PdfData {
  async fetch({ kind, filename }: { kind: keyof typeof FOLDER; filename: string }): Promise<Uint8Array> {
    if (filename.startsWith("Liberation")) throw new Error("not shipped"); // under the GPL: the system's own sans serif stands in
    const r = await fetch(`${ROOT}/${FOLDER[kind]}/${filename}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return new Uint8Array(await r.arrayBuffer()); // PDF.js would call r.bytes(), which a phone of last year does not have
  }
}
