import { toast } from "./state";
import { importFiles } from "./importer";
import { t } from "../core/i18n";

interface AndroidIncomingBridge {
  listFiles(): string;
  fileSize(name: string): number;
  readChunkBase64(name: string, offset: number, length: number): string;
  consumeFile(name: string): void;
  popUrls(): string;
  popErrors(): string;
}

function readAndroidIncomingFile(bridge: AndroidIncomingBridge, name: string): File | null {
  const size = bridge.fileSize(name);
  if (!size || size <= 0) return null;
  const CHUNK = 512 * 1024;
  const parts: Uint8Array[] = [];
  for (let off = 0; off < size; off += CHUNK) {
    const b64 = bridge.readChunkBase64(name, off, CHUNK);
    if (!b64) break;
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    parts.push(arr);
  }
  if (!parts.length) return null;
  const mime = /\.pdf$/i.test(name) ? "application/pdf" : "application/epub+zip";
  return new File(parts as BlobPart[], name, { type: mime });
}

async function importSharedUrl(url: string) {
  const id = toast(t("importer.adding", { name: url.replace(/^https?:\/\//, "").slice(0, 40) }), { sticky: true });
  try {
    const [{ fetchArticleEpub }, { invoke }] = await Promise.all([import("../core/article"), import("@tauri-apps/api/core")]);
    const { YOUTUBE_CLIENT } = await import("../core/article");
    const { bytes, filename } = await fetchArticleEpub(url, u => invoke<string>("native_fetch_text", { url: u }), {
      player: id => invoke<string>("native_youtube_player", { videoId: id, clientVersion: YOUTUBE_CLIENT }),
      describeImages: (imgs, ctx) => import("../ai/ties").then(m => m.transcribeSlides(imgs, ctx)),
    });
    const f = new File([bytes as BlobPart], filename, { type: "application/epub+zip" });
    await importFiles([f], true);
  } catch (e) {
    const { articleProblem } = await import("./article-problem");
    toast(articleProblem(e), { ms: 7000 });
  } finally {
    const { dismiss } = await import("./state");
    dismiss(id);
  }
}

// Pick up EPUB/PDF files and shared URLs handed to Vicaria via OS "Open with Vicaria" or Android Share.
let checkingIncoming = false;
export async function pickupNativeIncoming() {
  if (checkingIncoming || typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
  checkingIncoming = true;
  try {
    const bridge = (window as unknown as { VicariaIncoming?: AndroidIncomingBridge }).VicariaIncoming;
    const files: File[] = [];
    const seen = new Set<string>();
    if (bridge) {
      try {
        const errs = JSON.parse(bridge.popErrors() || "[]") as string[];
        for (const msg of errs) toast(msg, { ms: 7000 });
      } catch { /* ignore */ }
      try {
        const names = JSON.parse(bridge.listFiles() || "[]") as string[];
        for (const name of names) {
          const f = readAndroidIncomingFile(bridge, name);
          bridge.consumeFile(name);
          if (f) { files.push(f); seen.add(name); }
        }
      } catch { /* ignore */ }
      try {
        const urls = JSON.parse(bridge.popUrls() || "[]") as string[];
        for (const url of urls) void importSharedUrl(url);
      } catch { /* ignore */ }
    }
    const { invoke } = await import("@tauri-apps/api/core");
    const names = await invoke<string[]>("native_list_incoming").catch(() => [] as string[]);
    for (const name of names) {
      if (seen.has(name)) continue;
      try {
        const buf = await invoke<ArrayBuffer>("native_read_incoming", { name });
        const mime = /\.pdf$/i.test(name) ? "application/pdf" : "application/epub+zip";
        files.push(new File([buf], name, { type: mime }));
      } catch { /* skip unreadable */ }
    }
    if (files.length) await importFiles(files, true);
  } catch { /* ignore */ }
  finally { checkingIncoming = false; }
}
