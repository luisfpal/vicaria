// Personal Captures (Clips): lightweight phrases, own thoughts, quotes, and images (including bulk gallery imports
// of hundreds of photos at once) stored without polluting the Library, Books shelf, or Knowledge Graph.
// - Metadata lives in the existing synced op log as "thought" ops (wiser/data.ts), so text clips sync & back up.
// - Compressed image blobs live in the existing IDB "images" store under isolated ["~clip", key] and ["~clip-thumb", key]
//   keys (zero DB migration needed, never collides with book SHA-256 IDs, never bloats the op log).
import { get, put, del } from "../core/idb";
import { addOps } from "../core/ops";
import { cleanTags } from "../core/tags";
import { putThought, type Thought } from "./data";
import { dayOf } from "./budget";

export const CLIP_FULL = "~clip";
export const CLIP_THUMB = "~clip-thumb";

const MAX_FULL_EDGE = 1400;
const MAX_THUMB_EDGE = 360;
const IMPORT_CONCURRENCY = 4;
const OP_BATCH = 16;

export interface ClipImportProgress {
  done: number;
  total: number;
  added: number;
  skipped: number;
  failed: number;
}

export interface ClipImportResult {
  added: Thought[];
  skipped: number;
  failed: number;
}

export interface ClipImageSaved {
  key: string;
  w: number;
  h: number;
  duplicate: boolean;
}

export async function sha256Hex16(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const hash = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
    const arr = new Uint8Array(hash);
    let out = "";
    for (let i = 0; i < 8; i++) out += arr[i].toString(16).padStart(2, "0");
    return out;
  }
  // Fallback FNV-1a 64-bit pair for restricted environments
  let h1 = 0x811c9dc5, h2 = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h1 = Math.imul(h1 ^ bytes[i], 0x01000193);
    h2 = Math.imul(h2 ^ bytes[bytes.length - 1 - i], 0x01000193);
  }
  return ((h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0")).slice(0, 16);
}

function scaledDims(w: number, h: number, maxEdge: number): { w: number; h: number } {
  if (w <= 0 || h <= 0) return { w: 1, h: 1 };
  const long = Math.max(w, h);
  if (long <= maxEdge) return { w, h };
  const ratio = maxEdge / long;
  return { w: Math.max(1, Math.round(w * ratio)), h: Math.max(1, Math.round(h * ratio)) };
}

async function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  const tryType = (mime: string) =>
    new Promise<Blob | null>(res => {
      try { canvas.toBlob(b => res(b), mime, quality); } catch { res(null); }
    });
  const webp = await tryType("image/webp");
  if (webp && webp.size > 0 && webp.type === "image/webp") return webp;
  const jpeg = await tryType("image/jpeg");
  if (jpeg && jpeg.size > 0) return jpeg;
  return tryType("image/png");
}

async function decodeImage(blob: Blob): Promise<{ src: CanvasImageSource; w: number; h: number; close: () => void } | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(blob);
      return { src: bmp, w: bmp.width, h: bmp.height, close: () => bmp.close() };
    } catch { /* fall through to HTMLImageElement */ }
  }
  if (typeof Image === "undefined" || typeof URL === "undefined" || !URL.createObjectURL) return null;
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => {
      const el = new Image();
      el.onload = () => ok(el);
      el.onerror = () => bad(new Error("decode failed"));
      el.src = url;
    });
    return { src: img, w: img.naturalWidth || img.width, h: img.naturalHeight || img.height, close: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

export async function compressClipImage(blob: Blob): Promise<{ full: Blob; thumb: Blob; w: number; h: number }> {
  if (typeof document === "undefined") {
    return { full: blob, thumb: blob, w: 0, h: 0 };
  }
  const decoded = await decodeImage(blob);
  if (!decoded) {
    return { full: blob, thumb: blob, w: 0, h: 0 };
  }
  try {
    const fullSize = scaledDims(decoded.w, decoded.h, MAX_FULL_EDGE);
    const thumbSize = scaledDims(decoded.w, decoded.h, MAX_THUMB_EDGE);

    const draw = (w: number, h: number) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(decoded.src, 0, 0, w, h);
      }
      return c;
    };

    const fullCanvas = draw(fullSize.w, fullSize.h);
    const thumbCanvas = draw(thumbSize.w, thumbSize.h);
    const fullBlob = (await canvasToBlob(fullCanvas, 0.80)) ?? blob;
    const thumbBlob = (await canvasToBlob(thumbCanvas, 0.72)) ?? fullBlob;
    // Keep whichever is smaller for full image if original was already tiny PNG/WebP
    const finalFull = fullBlob.size < blob.size || decoded.w > MAX_FULL_EDGE || decoded.h > MAX_FULL_EDGE ? fullBlob : blob;
    return { full: finalFull, thumb: thumbBlob, w: fullSize.w, h: fullSize.h };
  } finally {
    decoded.close();
  }
}

export async function saveClipImage(blob: Blob, knownKeys?: Set<string>): Promise<ClipImageSaved> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!bytes.byteLength) throw new Error("Empty image");
  const key = await sha256Hex16(bytes);
  if (knownKeys?.has(key)) {
    return { key, w: 0, h: 0, duplicate: true };
  }
  const { full, thumb, w, h } = await compressClipImage(blob);
  await Promise.all([
    put("images", full, [CLIP_FULL, key]),
    put("images", thumb, [CLIP_THUMB, key]),
  ]);
  knownKeys?.add(key);
  return { key, w, h, duplicate: false };
}

// Ref-counted LRU cache of object URLs so scrolling 1,000+ thumbnails keeps RAM flat and NEVER revokes
// a blob URL that is currently mounted on screen.
const MAX_URL_CACHE = 160;
interface UrlEntry {
  url: string;
  refs: number;
}
const urlCache = new Map<string, UrlEntry>();

function evictIdleUrls() {
  if (urlCache.size <= MAX_URL_CACHE) return;
  for (const [k, entry] of urlCache) {
    if (urlCache.size <= MAX_URL_CACHE) break;
    if (entry.refs <= 0) {
      urlCache.delete(k);
      try { URL.revokeObjectURL(entry.url); } catch { /* ignore */ }
    }
  }
}

export function peekClipImageUrl(imgKey: string, variant: "thumb" | "full" = "thumb"): string | null {
  return urlCache.get(`${variant}:${imgKey}`)?.url ?? null;
}

export async function acquireClipImageUrl(imgKey: string, variant: "thumb" | "full" = "thumb"): Promise<string | null> {
  const ck = `${variant}:${imgKey}`;
  const hit = urlCache.get(ck);
  if (hit) {
    hit.refs++;
    urlCache.delete(ck);
    urlCache.set(ck, hit);
    return hit.url;
  }
  const prefix = variant === "thumb" ? CLIP_THUMB : CLIP_FULL;
  let blob = await get<Blob>("images", [prefix, imgKey]).catch(() => undefined);
  if (!blob && variant === "thumb") {
    blob = await get<Blob>("images", [CLIP_FULL, imgKey]).catch(() => undefined);
  }
  if (!blob) return null;
  // Re-check cache after await in case another concurrent mount loaded the same key
  const again = urlCache.get(ck);
  if (again) {
    again.refs++;
    urlCache.delete(ck);
    urlCache.set(ck, again);
    return again.url;
  }
  const url = URL.createObjectURL(blob);
  urlCache.set(ck, { url, refs: 1 });
  evictIdleUrls();
  return url;
}

export function releaseClipImageUrl(imgKey: string, variant: "thumb" | "full" = "thumb"): void {
  const ck = `${variant}:${imgKey}`;
  const hit = urlCache.get(ck);
  if (!hit) return;
  hit.refs = Math.max(0, hit.refs - 1);
  evictIdleUrls();
}

export async function loadClipImageUrl(imgKey: string, variant: "thumb" | "full" = "thumb"): Promise<string | null> {
  const ck = `${variant}:${imgKey}`;
  const hit = urlCache.get(ck);
  if (hit) {
    urlCache.delete(ck);
    urlCache.set(ck, hit);
    return hit.url;
  }
  const prefix = variant === "thumb" ? CLIP_THUMB : CLIP_FULL;
  let blob = await get<Blob>("images", [prefix, imgKey]).catch(() => undefined);
  if (!blob && variant === "thumb") {
    blob = await get<Blob>("images", [CLIP_FULL, imgKey]).catch(() => undefined);
  }
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  urlCache.set(ck, { url, refs: 0 });
  evictIdleUrls();
  return url;
}

export async function readClipImageBlob(imgKey: string): Promise<Blob | null> {
  return (await get<Blob>("images", [CLIP_FULL, imgKey]).catch(() => undefined)) ?? null;
}

export async function deleteClipImageIfUnused(imgKey: string, remaining: Thought[]): Promise<void> {
  if (!imgKey || remaining.some(t => t.img === imgKey && !t.gone)) return;
  for (const variant of ["thumb", "full"] as const) {
    const ck = `${variant}:${imgKey}`;
    const entry = urlCache.get(ck);
    if (entry) {
      urlCache.delete(ck);
      try { URL.revokeObjectURL(entry.url); } catch { /* ignore */ }
    }
  }
  await Promise.all([
    del("images", [CLIP_FULL, imgKey]).catch(() => {}),
    del("images", [CLIP_THUMB, imgKey]).catch(() => {}),
  ]);
}

export function makeClipId(now = Date.now(), seq = 0): string {
  const rand = Math.floor(Math.random() * 1296).toString(36).padStart(2, "0");
  return `clip-${now.toString(36)}-${seq.toString(36)}${rand}`;
}

export async function saveTextClip(opts: {
  text: string;
  by?: string;
  from?: string;
  tags?: string[];
  image?: Blob | null;
  existingImgKeys?: Set<string>;
}): Promise<Thought> {
  const text = opts.text.trim().slice(0, 8000);
  const by = (opts.by || "").trim().slice(0, 120);
  const from = (opts.from || "").trim().slice(0, 300);
  const tags = cleanTags(opts.tags || []);
  let imgMeta: { img: string; imgW?: number; imgH?: number } | null = null;
  if (opts.image) {
    const saved = await saveClipImage(opts.image, opts.existingImgKeys);
    imgMeta = { img: saved.key, ...(saved.w ? { imgW: saved.w } : {}), ...(saved.h ? { imgH: saved.h } : {}) };
  }
  if (!text && !imgMeta) throw new Error("Empty clip");
  const now = Date.now();
  const clip: Thought = {
    id: makeClipId(now, 0),
    text,
    ...(by ? { by } : {}),
    ...(from ? { from } : {}),
    ...(tags.length ? { tags, domain: tags[0] } : {}),
    kind: imgMeta ? "image" : by ? "quote" : "note",
    ...(imgMeta ? { ...imgMeta, ocr: text ? "done" : "none" } : {}),
    src: "mine",
    day: dayOf(now),
    made: now,
  };
  await putThought(clip);
  return clip;
}

// Bulk gallery import: handles 1 to 500+ photos at once with SHA-256 deduplication, bounded concurrency,
// WebP/JPEG compression + thumbnails, and batched IDB op commits so the UI never freezes.
export async function importClipImages(
  files: FileList | File[],
  opts: {
    by?: string;
    from?: string;
    tags?: string[];
    existing: Thought[];
    onProgress?: (p: ClipImportProgress) => void;
    signal?: AbortSignal;
  },
): Promise<ClipImportResult> {
  const list = Array.from(files).filter(f => !f.type || f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|avif|heic|heif|bmp)$/i.test(f.name));
  const total = list.length;
  const knownKeys = new Set<string>(opts.existing.filter(t => !t.gone && t.img).map(t => t.img!));
  const by = (opts.by || "").trim().slice(0, 120);
  const from = (opts.from || "").trim().slice(0, 300);
  const tags = cleanTags(opts.tags || []);

  const added: Thought[] = [];
  let done = 0, skipped = 0, failed = 0;
  let pendingOps: Thought[] = [];

  const flushOps = async () => {
    if (!pendingOps.length) return;
    const batch = pendingOps;
    pendingOps = [];
    await addOps("thought", batch.map(c => ({ ...c })));
  };

  for (let i = 0; i < total; i += IMPORT_CONCURRENCY) {
    if (opts.signal?.aborted) break;
    const slice = list.slice(i, i + IMPORT_CONCURRENCY);
    const results = await Promise.all(
      slice.map(async (file, offset) => {
        try {
          const saved = await saveClipImage(file, knownKeys);
          if (saved.duplicate) return { status: "skipped" as const };
          const now = Date.now() + offset;
          const clip: Thought = {
            id: makeClipId(now, i + offset),
            text: "",
            ...(by ? { by } : {}),
            ...(from ? { from } : {}),
            ...(tags.length ? { tags, domain: tags[0] } : {}),
            kind: "image",
            img: saved.key,
            ...(saved.w ? { imgW: saved.w } : {}),
            ...(saved.h ? { imgH: saved.h } : {}),
            ocr: "none",
            src: "mine",
            day: dayOf(now),
            made: now,
          };
          return { status: "added" as const, clip };
        } catch {
          return { status: "failed" as const };
        }
      }),
    );

    for (const r of results) {
      done++;
      if (r.status === "added") {
        added.push(r.clip);
        pendingOps.push(r.clip);
      } else if (r.status === "skipped") {
        skipped++;
      } else {
        failed++;
      }
    }
    if (pendingOps.length >= OP_BATCH) {
      await flushOps();
    }
    opts.onProgress?.({ done, total, added: added.length, skipped, failed });
    // Yield to browser paint loop between batches
    await new Promise(r => setTimeout(r, 0));
  }

  await flushOps();
  return { added, skipped, failed };
}

export interface ExtractClipsResult {
  status: "ok" | "no-key" | "no-vision" | "empty";
  extracted: number;
  tagged: number;
  attempted: number;
}

// On-demand Vision AI text extraction + auto-tagging + author detection (and text-only AI auto-tagging
// for untagged phrases/captions so even non-vision providers like DeepSeek organize your Clips cleanly).
export async function extractClipImagesWithAi(
  clips: Thought[],
  lang: "en" | "es",
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
  existingTags: string[] = [],
): Promise<ExtractClipsResult> {
  const unreadImgs = clips.filter(c => c.img && !c.text.trim() && c.ocr !== "done");
  const untaggedTexts = clips.filter(c => c.text.trim().length >= 8 && !(c.tags && c.tags.length > 0) && !c.domain);
  if (!unreadImgs.length && !untaggedTexts.length) return { status: "empty", extracted: 0, tagged: 0, attempted: 0 };

  const [{ activeRoute }, { analyzeClipImages, autoTagTextClips }] = await Promise.all([
    import("../ai/providers"),
    import("../ai/ties"),
  ]);
  const r = activeRoute();
  if (!r) return { status: "no-key", extracted: 0, tagged: 0, attempted: 0 };
  if (unreadImgs.length && !untaggedTexts.length && !r.route.vision) {
    return { status: "no-vision", extracted: 0, tagged: 0, attempted: 0 };
  }

  const visionTargets = r.route.vision ? unreadImgs : [];
  const totalWork = visionTargets.length + untaggedTexts.length;
  if (!totalWork) return { status: "no-vision", extracted: 0, tagged: 0, attempted: 0 };

  const vocab = [...new Set(existingTags)];
  let done = 0, extracted = 0, tagged = 0;

  const IMG_BATCH = 4;
  for (let i = 0; i < visionTargets.length; i += IMG_BATCH) {
    if (signal?.aborted) break;
    const slice = visionTargets.slice(i, i + IMG_BATCH);
    const loaded: { clip: Thought; mime: string; bytes: Uint8Array }[] = [];
    for (const clip of slice) {
      const blob = await readClipImageBlob(clip.img!);
      if (!blob) continue;
      loaded.push({ clip, mime: blob.type || "image/jpeg", bytes: new Uint8Array(await blob.arrayBuffer()) });
    }
    if (loaded.length) {
      const analyses = await analyzeClipImages(
        loaded.map(x => ({ mime: x.mime, bytes: x.bytes })),
        vocab,
        lang,
        signal,
      );
      const updated: Thought[] = [];
      for (let k = 0; k < loaded.length; k++) {
        const a = analyses[k];
        if (!a) continue;
        const text = (a.text || "").trim().slice(0, 8000);
        const existingClipTags = loaded[k].clip.tags ?? (loaded[k].clip.domain ? [loaded[k].clip.domain] : []);
        const nextTags = cleanTags([...existingClipTags, ...(a.tags || [])]);
        const nextBy = loaded[k].clip.by || a.by || undefined;
        if (text || nextTags.length > existingClipTags.length) {
          if (text) extracted++;
          if (nextTags.length > existingClipTags.length) {
            tagged++;
            for (const tg of nextTags) if (!vocab.includes(tg)) vocab.push(tg);
          }
          updated.push({
            ...loaded[k].clip,
            ...(text ? { text, ocr: "done" as const } : {}),
            ...(nextBy ? { by: nextBy } : {}),
            ...(nextTags.length ? { tags: nextTags, domain: nextTags[0] } : {}),
          });
        }
      }
      if (updated.length) {
        await addOps("thought", updated.map(c => ({ ...c })));
      }
    }
    done += slice.length;
    onProgress?.(done, totalWork);
  }

  const TEXT_BATCH = 12;
  for (let i = 0; i < untaggedTexts.length; i += TEXT_BATCH) {
    if (signal?.aborted) break;
    const slice = untaggedTexts.slice(i, i + TEXT_BATCH);
    const tagMap = await autoTagTextClips(
      slice.map(c => ({ id: c.id, text: c.text, by: c.by })),
      vocab,
      lang,
      signal,
    );
    const updated: Thought[] = [];
    for (const c of slice) {
      const hit = tagMap.get(c.id);
      if (!hit) continue;
      const nextTags = cleanTags(hit.tags);
      const nextBy = c.by || hit.by || undefined;
      if (nextTags.length || (nextBy && !c.by)) {
        if (nextTags.length) {
          tagged++;
          for (const tg of nextTags) if (!vocab.includes(tg)) vocab.push(tg);
        }
        updated.push({
          ...c,
          ...(nextBy ? { by: nextBy } : {}),
          ...(nextTags.length ? { tags: nextTags, domain: nextTags[0] } : {}),
        });
      }
    }
    if (updated.length) {
      await addOps("thought", updated.map(c => ({ ...c })));
    }
    done += slice.length;
    onProgress?.(done, totalWork);
  }

  return { status: "ok", extracted, tagged, attempted: done };
}

// Atomic batch tag & batch delete helpers for multi-select organization across hundreds of clips.
export async function batchTagClips(targets: Thought[], rawTag: string): Promise<Thought[]> {
  const tag = cleanTags([rawTag])[0];
  if (!tag || !targets.length) return [];
  const updated: Thought[] = [];
  for (const c of targets) {
    const nextTags = cleanTags([...(c.tags ?? (c.domain ? [c.domain] : [])), tag]);
    updated.push({ ...c, tags: nextTags, domain: nextTags[0] });
  }
  await addOps("thought", updated.map(c => ({ ...c })));
  return updated;
}

export async function batchDeleteClips(targets: Thought[], allClips: Thought[]): Promise<void> {
  if (!targets.length) return;
  const goneIds = new Set(targets.map(t => t.id));
  await addOps("thought", targets.map(c => ({ ...c, gone: true })));
  const remaining = allClips.filter(c => !goneIds.has(c.id));
  const keys = [...new Set(targets.filter(c => c.img).map(c => c.img!))];
  await Promise.all(keys.map(k => deleteClipImageIfUnused(k, remaining)));
}

function extForMime(mime: string): string {
  const m = (mime || "").toLowerCase();
  if (m.includes("png")) return "png";
  if (m.includes("webp")) return "webp";
  if (m.includes("gif")) return "gif";
  if (m.includes("avif")) return "avif";
  return "jpg";
}

export function clipFileName(clip: Pick<Thought, "id" | "text" | "by">, mime: string): string {
  const baseRaw = [clip.by, clip.text].filter(Boolean).join(" ").trim();
  const slug = baseRaw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  const ext = extForMime(mime);
  return `${slug || clip.id.replace(/[^a-z0-9-]/gi, "")}.${ext}`;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }, 1500);
}

// Download or save a single image clip back to the user's device / gallery (uses native Share Sheet on
// touch devices when available so "Save Image" drops straight into Apple Photos / Android Gallery).
export async function downloadClipImage(
  clip: Thought,
  opts?: { preferShare?: boolean },
): Promise<"shared" | "downloaded" | "cancelled" | "missing"> {
  if (!clip.img) return "missing";
  const blob = await readClipImageBlob(clip.img);
  if (!blob) return "missing";
  const mime = blob.type || "image/jpeg";
  const filename = clipFileName(clip, mime);
  const isTouch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  if (opts?.preferShare !== false && isTouch && typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      const file = new File([blob], filename, { type: mime });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: clip.by || "Vicaria" });
        return "shared";
      }
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return "cancelled";
      // Fall through to direct download
    }
  }
  triggerBlobDownload(blob, filename);
  return "downloaded";
}

// Export selected clips (images + markdown notes index) as a single clean ZIP archive.
export async function exportClipsZip(targets: Thought[]): Promise<{ count: number; kind: "single" | "zip" | "empty" }> {
  if (!targets.length) return { count: 0, kind: "empty" };
  if (targets.length === 1 && targets[0].img) {
    const r = await downloadClipImage(targets[0]);
    return { count: r === "missing" || r === "cancelled" ? 0 : 1, kind: "single" };
  }
  const { zipSync, strToU8 } = await import("fflate");
  const files: Record<string, Uint8Array> = {};
  const mdLines: string[] = ["# Vicaria Clips", ""];
  const usedNames = new Set<string>();

  for (let i = 0; i < targets.length; i++) {
    const c = targets[i];
    let imgRef = "";
    if (c.img) {
      const blob = await readClipImageBlob(c.img);
      if (blob) {
        let name = clipFileName(c, blob.type || "image/jpeg");
        if (usedNames.has(name)) {
          const dot = name.lastIndexOf(".");
          name = `${name.slice(0, dot)}-${i + 1}${name.slice(dot)}`;
        }
        usedNames.add(name);
        files[`images/${name}`] = new Uint8Array(await blob.arrayBuffer());
        imgRef = `images/${name}`;
      }
    }
    const meta = [c.by, c.from, c.day].filter(Boolean).join(" · ");
    const tagLine = (c.tags?.length ? c.tags : c.domain ? [c.domain] : []).map(x => `#${x}`).join(" ");
    if (c.text.trim()) mdLines.push(`> ${c.text.trim().replace(/\n+/g, "\n> ")}`);
    if (imgRef) mdLines.push(`![clip](${imgRef})`);
    if (meta) mdLines.push(`- ${meta}`);
    if (tagLine) mdLines.push(`- ${tagLine}`);
    mdLines.push("");
  }
  files["clips.md"] = strToU8(mdLines.join("\n"));
  const zipped = zipSync(files, { level: 0 });
  const day = new Date().toISOString().slice(0, 10);
  triggerBlobDownload(new Blob([zipped as BlobPart], { type: "application/zip" }), `vicaria-clips-${day}.zip`);
  return { count: targets.length, kind: "zip" };
}
