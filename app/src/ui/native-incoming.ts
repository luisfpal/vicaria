import { toast } from "./state";
import { importFiles } from "./importer";
import { t } from "../core/i18n";
import { importSharedClips, isClipImageFile, mimeForIncomingName, saveSharedPhraseClip } from "./share-intake";

interface AndroidIncomingBridge {
  listFiles(): string;
  fileSize(name: string): number;
  readChunkBase64(name: string, offset: number, length: number): string;
  consumeFile(name: string): void;
  popUrls(): string;
  popClips?(): string;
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
  return new File(parts as BlobPart[], name, { type: mimeForIncomingName(name) });
}

async function importSharedUrl(url: string) {
  const id = toast(t("importer.adding", { name: url.replace(/^https?:\/\//, "").slice(0, 40) }), { sticky: true });
  try {
    const [{ fetchArticleEpub, YOUTUBE_CLIENT }, { invoke }, ytAi] = await Promise.all([
      import("../core/article"),
      import("@tauri-apps/api/core"),
      import("../ai/youtube"),
    ]);
    const fetchBytes = async (u: string) => {
      try { return new Uint8Array(await invoke<ArrayBuffer>("native_fetch_bytes", { url: u })); } catch { return null; }
    };
    const { bytes, filename } = await fetchArticleEpub(url, u => invoke<string>("native_fetch_text", { url: u }), {
      allowWatchOnly: true,
      player: id => invoke<string>("native_youtube_player", { videoId: id, clientVersion: YOUTUBE_CLIENT }),
      ...(ytAi.canWatchYouTubeWithGemini() ? { transcribeVideo: (id, meta) => ytAi.transcribeYouTubeWithGemini(id, meta) } : {}),
      fetchBytes,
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
      try {
        const texts = JSON.parse(bridge.popClips?.() || "[]") as string[];
        for (const txt of texts) void saveSharedPhraseClip(txt, { navigate: true });
      } catch { /* ignore */ }
    }
    const { invoke } = await import("@tauri-apps/api/core");
    const names = await invoke<string[]>("native_list_incoming").catch(() => [] as string[]);
    for (const name of names) {
      if (seen.has(name)) continue;
      try {
        const buf = await invoke<ArrayBuffer>("native_read_incoming", { name });
        files.push(new File([buf], name, { type: mimeForIncomingName(name) }));
      } catch { /* skip unreadable */ }
    }
    const imageFiles = files.filter(isClipImageFile);
    const bookFiles = files.filter(f => !isClipImageFile(f));
    if (imageFiles.length) await importSharedClips(imageFiles, { navigate: !bookFiles.length });
    if (bookFiles.length) await importFiles(bookFiles, true);
  } catch { /* ignore */ }
  finally { checkingIncoming = false; }
}
