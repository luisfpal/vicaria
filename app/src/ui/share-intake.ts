// Universal intake for images & plain phrases shared to Vicaria (OS Share Sheet, PWA Web Share Target,
// or drag-and-drop from anywhere in the app). Always routes into Places > Clips so photos and snippets
// never pollute the Library or Books shelf.
import "../core/i18n-more";
import { t } from "../core/i18n";
import { allOps } from "../core/ops";
import { foldThoughts } from "../wiser/data";
import { importClipImages, saveTextClip } from "../wiser/clips";
import { dismiss, go, toast } from "./state";
import { isClipImageFile } from "./intake";

// Places, on its Clips side, also when it is the page already open
export function showClips() { sessionStorage.setItem("vic:places:mode", "clips"); dispatchEvent(new Event("vicaria-clips")); go("/places"); }

const SHARE_DB = "vic-share-queue";

export function mimeForIncomingName(name: string): string {
  const low = name.toLowerCase();
  if (low.endsWith(".pdf")) return "application/pdf";
  if (low.endsWith(".epub")) return "application/epub+zip";
  if (low.endsWith(".png")) return "image/png";
  if (low.endsWith(".webp")) return "image/webp";
  if (low.endsWith(".gif")) return "image/gif";
  if (low.endsWith(".avif")) return "image/avif";
  if (low.endsWith(".heic")) return "image/heic";
  if (low.endsWith(".heif")) return "image/heif";
  if (low.endsWith(".bmp")) return "image/bmp";
  if (low.endsWith(".jpg") || low.endsWith(".jpeg")) return "image/jpeg";
  return "application/octet-stream";
}

export async function importSharedClips(files: File[], opts?: { from?: string; navigate?: boolean }): Promise<number> {
  const imgs = files.filter(isClipImageFile);
  if (!imgs.length) return 0;
  const tid = toast(t("clips.importing", { done: 0, total: imgs.length }), { sticky: true });
  try {
    const existing = foldThoughts(await allOps());
    const res = await importClipImages(imgs, {
      from: opts?.from,
      existing,
    });
    dismiss(tid);
    if (res.added.length > 0 && res.skipped > 0) {
      toast(t("clips.importedWithDupes", { n: res.added.length, dup: res.skipped }));
    } else if (res.added.length > 0) {
      toast(t("clips.imported", { n: res.added.length }));
    } else if (res.skipped > 0) {
      toast(t("clips.allDuplicates", { n: res.skipped }));
    } else {
      toast(t("clips.importFailed"));
    }
    if (opts?.navigate !== false) {
      showClips();
    }
    return res.added.length;
  } catch {
    dismiss(tid);
    toast(t("clips.importFailed"));
    return 0;
  }
}

export async function saveSharedPhraseClip(text: string, opts?: { from?: string; navigate?: boolean }): Promise<boolean> {
  const clean = text.trim();
  if (!clean) return false;
  try {
    await saveTextClip({ text: clean, from: opts?.from });
    toast(t("clips.saved"));
    if (opts?.navigate !== false) showClips();
    return true;
  } catch {
    toast(t("reader.saveFailed"));
    return false;
  }
}

interface QueuedShare {
  id: number;
  t: number;
  title?: string;
  text?: string;
  url?: string;
  files?: File[];
}

function openShareDb(): Promise<IDBDatabase> {
  return new Promise((ok, bad) => {
    const req = indexedDB.open(SHARE_DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("items")) {
        req.result.createObjectStore("items", { keyPath: "id", autoIncrement: true });
      }
    };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => bad(req.error);
  });
}

async function drainShareQueue(): Promise<QueuedShare[]> {
  if (typeof indexedDB === "undefined") return [];
  const db = await openShareDb();
  try {
    return await new Promise<QueuedShare[]>((ok, bad) => {
      const tx = db.transaction("items", "readwrite");
      const store = tx.objectStore("items");
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result || []) as QueuedShare[];
        store.clear();
        ok(items);
      };
      req.onerror = () => bad(req.error);
    });
  } finally {
    db.close();
  }
}

// Drain payloads placed by the Service Worker's Web Share Target POST handler (sw.template.js).
export async function pickupPwaShareQueue(): Promise<void> {
  try {
    const items = await drainShareQueue();
    if (!items.length) return;
    const allImages: File[] = [];
    const phrases: { text: string; from?: string }[] = [];
    for (const item of items) {
      const imgs = (item.files || []).filter(isClipImageFile);
      if (imgs.length) {
        allImages.push(...imgs);
      } else {
        const raw = [item.title, item.text, item.url].filter(Boolean).join("\n").trim();
        if (raw) phrases.push({ text: raw, from: item.url || undefined });
      }
    }
    if (allImages.length) {
      await importSharedClips(allImages, { navigate: true });
    }
    for (const p of phrases) {
      await saveSharedPhraseClip(p.text, { from: p.from, navigate: !allImages.length });
    }
  } catch { /* ignore */ }
}
