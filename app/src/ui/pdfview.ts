// Draws the pages of a PDF section as they come near the screen. PDF.js is loaded only here, so it costs nothing
// until a PDF is opened. The invisible text over each page is stretched to the width of the printed words, so a
// selection covers what the reader sees.
import type { PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { readOriginal } from "../core/originals";
import { PdfData } from "../core/pdf-data";
import "../core/i18n-reader";
import { t } from "../core/i18n";
import { layPhotos } from "./pdfphotos";
import { showColumn, zoomPages } from "./pdfzoom";
import { dismiss, prefs, setPrefs, toast } from "./state";
export { pdfTextHtml } from "./pdftext";

const docs = new Map<string, Promise<PDFDocumentProxy>>();
async function open(sha: string): Promise<PDFDocumentProxy> {
  let d = docs.get(sha);
  if (!d) {
    d = (async () => {
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      const blob = await readOriginal(sha); if (!blob) throw new Error("The original PDF is not on this device.");
      return pdfjs.getDocument({
        data: new Uint8Array(await blob.arrayBuffer()),
        enableXfa: false,
        disableAutoFetch: true,
        disableStream: true,
        verbosity: 0,
        BinaryDataFactory: PdfData,
      }).promise;
    })();
    d.catch(() => docs.delete(sha));
    docs.set(sha, d);
  }
  return d;
}

// Type sizes are in page units, so the stretch is the same at any width: measured once (all reads, then all writes)
function fitText(root: HTMLElement) {
  const spans = [...root.querySelectorAll<HTMLElement>(".pl span[data-w]")];
  for (const s of spans) s.style.transform = "";
  const ws = spans.map(s => [s.getBoundingClientRect().width, +s.dataset.w! / 100 * (s.closest<HTMLElement>(".pdfpage")?.clientWidth || 0)]);
  spans.forEach((s, i) => { const [have, want] = ws[i]; if (have > 0 && want > 0) s.style.transform = `scaleX(${(want / have).toFixed(4)})`; });
}

// told once, on a phone: a page in small print can be read closer, or as text
let told = 0;
function smallPrint(root: HTMLElement) {
  const sizes = [...root.querySelectorAll<HTMLElement>('.pdfpage:first-of-type .pl span')].map(s => parseFloat(s.style.fontSize)).sort((a, b) => a - b);
  const px = (sizes[sizes.length >> 1] ?? 99) / 100 * (root.querySelector(".pdfpage")?.clientWidth ?? 0);
  if (px > 10 || prefs.get().pdf || !matchMedia("(pointer: coarse)").matches || localStorage.getItem("vic:smallprint")) return;
  localStorage.setItem("vic:smallprint", "1");
  told = toast(t("reader.smallPrint"), { ms: 12000, action: { label: t("reader.readAsText"), run: () => setPrefs({ pdf: "text" }) } });
}

// `at`: the place being opened
export function attachPdf(root: HTMLElement, sha: string, at?: number): () => void {
  const stop = new AbortController(), pages = [...root.querySelectorAll<HTMLElement>(".pdfpage")];
  const drawn = new Map<HTMLElement, number>(); // page -> width it was drawn at
  const tasks = new Set<{ cancel(): void }>(), pictures = new Map<HTMLElement, ArrayLike<number> | undefined>(); // where each page has its pictures
  const theme = new MutationObserver(() => { for (const p of drawn.keys()) layPhotos(p, pictures.get(p)); });
  theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  const draw = async (pg: HTMLElement) => {
    const w = pg.clientWidth, h = pg.clientHeight; if (!w || drawn.get(pg) === w) return;
    drawn.set(pg, w);
    const wanted = () => !stop.signal.aborted && drawn.get(pg) === w;
    try {
      const doc = await open(sha); if (!wanted()) return;
      const page = await doc.getPage(+pg.dataset.page! + 1); if (!wanted()) return;
      // sharp on a dense screen, within what a phone can hold (Safari draws nothing over 16.7 million pixels)
      const dpr = Math.min(devicePixelRatio || 1, 2, Math.sqrt(12e6 / (w * h))), vp = page.getViewport({ scale: w * dpr / page.getViewport({ scale: 1 }).width });
      const c = document.createElement("canvas"); c.setAttribute("aria-hidden", "true");
      c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      // drawn by the processor, as PDF.js's own viewer does: on Android the graphics chip gave two pages one memory, and page 3 was
      // painted over page 2 of a paper
      const task = page.render({ canvas: c, canvasContext: c.getContext("2d", { willReadFrequently: true })!, viewport: vp, recordImages: true }); tasks.add(task);
      await task.promise.finally(() => tasks.delete(task));
      if (wanted()) { pg.querySelector("canvas")!.replaceWith(c); pg.classList.add("drawn"); pg.classList.remove("failed"); pictures.set(pg, page.imageCoordinates ?? undefined); layPhotos(pg, pictures.get(pg)); }
    } catch (e) { if ((e as Error)?.name !== "RenderingCancelledException") { drawn.delete(pg); pg.classList.add("failed"); } }
  };
  // a page far from the screen lets go of its picture: at a large size each takes tens of megabytes
  const drop = (pg: HTMLElement) => { if (drawn.delete(pg)) { pg.classList.remove("drawn"); layPhotos(pg); pg.querySelector("canvas")!.replaceWith(document.createElement("canvas")); } };
  const watch = (px: number, f: (pg: HTMLElement, near: boolean) => void) => {
    const io = new IntersectionObserver(es => { for (const e of es) f(e.target as HTMLElement, e.isIntersecting); }, { rootMargin: `${px}px 0px` });
    for (const p of pages) io.observe(p); return io;
  };
  const seen = [watch(1200, (p, near) => { if (near) void draw(p); }), watch(3600, (p, near) => { if (!near) drop(p); })];
  // fonts can arrive after the first layout, so fit again once they are in
  fitText(root); document.fonts?.ready.then(() => stop.signal.aborted || fitText(root));
  // pages at a new width (the window, the text size, two fingers) are drawn again once it has settled; wider than the
  // screen, a finger moves over them ("wide": it does not turn to the next part)
  let timer = 0;
  const ro = new ResizeObserver(() => {
    if (root.classList.toggle("wide", root.scrollWidth > root.clientWidth)) dismiss(told);
    clearTimeout(timer);
    timer = window.setTimeout(() => { for (const p of [...drawn.keys()]) void draw(p); }, 120);
  });
  for (const p of pages) ro.observe(p);
  zoomPages(root, stop.signal); showColumn(root, root.querySelector(`[data-b="${at}"]`)); smallPrint(root);
  return () => { stop.abort(); theme.disconnect(); clearTimeout(timer); ro.disconnect(); for (const io of seen) io.disconnect(); for (const x of tasks) x.cancel(); root.classList.remove("wide"); };
}
