// On-device text recognition for pictures full of text (X carousels, slides), with no account and no key.
// tesseract.js (WebAssembly) loads its engine and the language once from a CDN and keeps them cached.
// Each picture is turned to black ink on white first (Otsu threshold, inverted for light-on-dark slides), which
// lets the recogniser read text on coloured boxes it otherwise skips.
import { inkIsLight, joinAcrossSlides, otsu, slideText } from "../core/ocr-text";

type Worker = Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>>;

async function inked(bytes: Uint8Array, mime: string): Promise<Blob> {
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime || "image/jpeg" }));
  // about 1600 px on the long side: big enough for small print, small enough for an old phone
  const scale = Math.min(2, 1600 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h });
  const ctx = (canvas as HTMLCanvasElement).getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const img = ctx.getImageData(0, 0, w, h), d = img.data;
  const hist = new Uint32Array(256), lum = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) { const y = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0; lum[j] = y; hist[y]++; }
  const cut = otsu(hist), flip = inkIsLight(hist, cut);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) { const ink = flip ? lum[j] > cut : lum[j] <= cut; d[i] = d[i + 1] = d[i + 2] = ink ? 0 : 255; d[i + 3] = 255; }
  ctx.putImageData(img, 0, 0);
  return canvas instanceof OffscreenCanvas ? canvas.convertToBlob({ type: "image/png" }) : new Promise<Blob>((ok, no) => (canvas as HTMLCanvasElement).toBlob(b => (b ? ok(b) : no(new Error("canvas"))), "image/png"));
}

// The text of each picture in order ("" where nothing readable was found). Never throws: a picture that cannot be
// read stays a picture.
export async function readPictures(
  imgs: { mime: string; bytes: Uint8Array }[],
  lang: "en" | "es",
  onProgress?: (done: number, total: number) => void,
): Promise<string[]> {
  const out = imgs.map(() => "");
  if (!imgs.length) return out;
  let worker: Worker | null = null;
  try {
    const { createWorker, PSM } = await import("tesseract.js");
    worker = await createWorker(lang === "es" ? "spa" : "eng", 1);
    // full page layout: columns and boxes read one after another (the library's default reads one block, which
    // weaves two columns together line by line)
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
    for (const [i, im] of imgs.entries()) {
      try {
        const { data } = await worker.recognize(await inked(im.bytes, im.mime), {}, { blocks: true, text: true });
        const paras = (data.blocks || []).flatMap(b => b.paragraphs.map(p => ({ text: p.text, confidence: p.confidence })));
        out[i] = slideText(paras);
      } catch { /* this picture stays a picture */ }
      onProgress?.(i + 1, imgs.length);
    }
  } catch { /* engine could not load (offline): pictures stay pictures */ } finally {
    await worker?.terminate().catch(() => {});
  }
  return joinAcrossSlides(out);
}
