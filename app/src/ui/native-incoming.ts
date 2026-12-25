import { go, toast } from "./state";
import { importFiles } from "./importer";
import { t } from "../core/i18n";
import { importSharedClips, mimeForIncomingName, saveSharedPhraseClip, showClips } from "./share-intake";
import { isClipImageFile } from "./intake";

interface AndroidIncomingBridge {
  listFiles(): string;
  fileSize(name: string): number;
  readChunkBase64(name: string, offset: number, length: number): string;
  consumeFile(name: string): void;
  // links and phrases stay with the phone until the page says it has written them down
  urls(): string;
  gotUrls(json: string): void;
  clips(): string;
  gotClips(json: string): void;
  popErrors(): string;
  wanted(): string; // what is to be shown: a link whose "Open" was tapped on the share card, "*" for a file; asked once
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

// an episode's own web page is the episode (podcast-source.ts pageEpisode)
const fetchFeed = async (u: string) => (await import("./podcast-import")).fetchFeed(u);

// A link to a file is the file, and so is a page that stands for one (file-link.ts); every other page is an article.
async function fileOrPage(url: string, bytes: (u: string) => Promise<ArrayBuffer>, page: () => Promise<File>): Promise<File> {
  const [{ fileLink }, { ArticleError }] = await Promise.all([import("../core/file-link"), import("../core/article")]);
  const file = async (u: string) => {
    const buf = await bytes(u), head = String.fromCharCode(...new Uint8Array(buf.slice(0, 5)));
    const ext = head === "%PDF-" ? "pdf" : head.startsWith("PK") ? "epub" : "";
    const name = new URL(u).pathname.split("/").pop()!.replace(/\.(pdf|epub|epub3\.images)$/i, "").replace(/(%[0-9a-f]{2})+/gi, " ") || "file";
    return ext ? new File([buf], `${name}.${ext}`, { type: ext === "pdf" ? "application/pdf" : "application/epub+zip" }) : null;
  };
  const at = fileLink(url);
  // with no file at the address (404), the page is what there is; a browser refused by the site needs another device, and
  // a connection that broke is tried again: the page about a paper must not take the paper's place
  const f = at && await file(at).catch(e => { if (!/^HTTP 4/.test(String((e as Error)?.message ?? e))) throw e; return null; });
  if (f) return f;
  try { return await page(); } catch (e) {
    const f = e instanceof ArticleError && e.problem === "file" ? await file(url) : null;
    if (f) return f; throw e;
  }
}

// What the web app cannot read by itself, a paired phone or computer saves; with none, the reader is told what to do
class NotHere extends Error { final = true; }
async function fetchOnWeb(url: string): Promise<File | null> {
  const [{ fetchArticleEpub, youtubeIdFromUrl, isMediaUrl, ArticleError }, { webFetchText }, { sendErrand }, { neverAnItem }] = await Promise.all([import("../core/article"), import("../core/web-fetch"), import("./errands"), import("../core/file-link")]);
  const epub = (r: { bytes: Uint8Array; filename: string }) => new File([r.bytes as BlobPart], r.filename, { type: "application/epub+zip" });
  if (youtubeIdFromUrl(url)) { const r = await (await import("./video-import")).fetchVideoEpub(url); if (r.watchOnly) void sendErrand(url); return epub(r); }
  try {
    if (isMediaUrl(url)) return epub(await (await import("./podcast-import")).fetchPodcastEpub(url));
    return await fileOrPage(url, async u => { const r = await fetch(u); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); },
      async () => epub(await fetchArticleEpub(url, webFetchText, { fetchBytes: async u => (await import("./smaller")).webPicture(u), fetchFeed, describeImages: (imgs, ctx, l) => import("./read-slides").then(m => m.readSlidesWithProgress(imgs, ctx, l)) })));
  } catch (e) {
    if (navigator.onLine === false || e instanceof ArticleError && neverAnItem(url)) throw e; // kept, and tried again with a connection; or no device could save it
    console.warn("link", url, e);
    if (await sendErrand(url)) return null;
    throw new NotHere(t("errands.pairFirst"));
  }
}

// The item a link stands for, fetched with the app's own network. Null: a paired device saves it. Quiet: nobody asked for it
// just now, so no words are read out of its pictures, which costs money
export async function fetchShared(url: string, quiet = false): Promise<File | null> {
  if (!("__TAURI_INTERNALS__" in window)) return fetchOnWeb(url);
  const [{ fetchArticleEpub, youtubeIdFromUrl, isMediaUrl }, { invoke }] = await Promise.all([import("../core/article"), import("@tauri-apps/api/core")]);
  const epub = (r: { bytes: Uint8Array; filename: string }) => new File([r.bytes as BlobPart], r.filename, { type: "application/epub+zip" });
  if (youtubeIdFromUrl(url)) return epub(await (await import("./video-import")).fetchVideoEpub(url));
  if (isMediaUrl(url)) return epub(await (await import("./podcast-import")).fetchPodcastEpub(url));
  const bytes = (u: string) => invoke<ArrayBuffer>("native_fetch_bytes", { url: u });
  return fileOrPage(url, bytes, async () => epub(await fetchArticleEpub(url, u => invoke<string>("native_fetch_text", { url: u }), {
    fetchBytes: u => bytes(u).then(async b => (await import("./smaller")).smaller(new Uint8Array(b)), () => null), fetchFeed,
    ...(quiet ? {} : { describeImages: (imgs: Parameters<typeof import("./read-slides").readSlidesWithProgress>[0], ctx: string, l: string) => import("./read-slides").then(m => m.readSlidesWithProgress(imgs, ctx, l)) }),
  })));
}

// Pick up EPUB/PDF files and shared URLs handed to Vicaria via OS "Open with Vicaria" or Android Share.
// A file is taken from the phone's folder only after it was added, so nothing is lost when the app is closed meanwhile;
// one that stopped the app twice is given up.
let checking = false, more = false;
const triedKey = (name: string) => `vic:incoming:${name}`;
function giveUp(name: string): boolean {
  const n = Number(localStorage.getItem(triedKey(name)) || 0);
  if (n >= 2) return true;
  localStorage.setItem(triedKey(name), String(n + 1));
  return false;
}
export async function pickupNativeIncoming() {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
  if (checking) { more = true; return; }
  checking = true;
  try { do { more = false; await pickup(); } while (more); }
  catch (e) { console.warn("incoming", e); }
  finally { checking = false; }
}
// a file the reader opened, or whose "Open" was tapped, is shown; one only shared goes to the library in silence, and is
// remembered in case "Open" is tapped after it got there
let showFile = false, lastAt: (() => void) | null = null;
async function pickup() {
  const bridge = (window as unknown as { VicariaIncoming?: AndroidIncomingBridge }).VicariaIncoming;
  const files: File[] = [], taken: string[] = [];
  if (bridge) {
    const no = JSON.parse(bridge.popErrors() || "[]") as string[];
    const inbox = await import("./inbox");
    const urls = bridge.urls();
    if (urls !== "[]") { await inbox.receive(JSON.parse(urls) as string[], { quiet: true }); bridge.gotUrls(urls); }
    else inbox.again(); // opened again: what was left goes on
    const wanted = bridge.wanted(), clip = wanted === "clips";
    if (wanted === "*") showFile = true; else if (wanted && !clip) await inbox.show(wanted);
    const clips = bridge.clips();
    if (clips !== "[]") {
      for (const txt of JSON.parse(clips) as string[]) await saveSharedPhraseClip(txt, { navigate: false });
      bridge.gotClips(clips);
    }
    if (clip) showClips();
    for (const name of JSON.parse(bridge.listFiles() || "[]") as string[]) {
      if (giveUp(name)) { no.push(t("importer.couldNotAdd", { name, error: "" }).replace(/[:\s]+$/, ".")); bridge.consumeFile(name); localStorage.removeItem(triedKey(name)); continue; }
      const f = readAndroidIncomingFile(bridge, name);
      taken.push(name);
      if (f) files.push(f);
    }
    if (no.length) toast(no.join("\n"), { ms: 8000 });
  }
  const { invoke } = await import("@tauri-apps/api/core");
  const names = await invoke<string[]>("native_list_incoming").catch(() => [] as string[]);
  for (const name of names) {
    if (taken.includes(name)) continue;
    try {
      const buf = await invoke<ArrayBuffer>("native_read_incoming", { name });
      files.push(new File([buf], name, { type: mimeForIncomingName(name) }));
    } catch { /* skip unreadable */ }
  }
  const imageFiles = files.filter(isClipImageFile);
  const bookFiles = files.filter(f => !isClipImageFile(f));
  const show = showFile || !bridge;
  if (files.length) showFile = false;
  if (imageFiles.length) { await importSharedClips(imageFiles, { navigate: show && !bookFiles.length }); lastAt = showClips; }
  if (bookFiles.length) { const b = await importFiles(bookFiles, show); lastAt = () => go(b ? `/book/${b.id}` : "/"); }
  if (showFile && lastAt) { showFile = false; lastAt(); }
  for (const name of taken) { bridge!.consumeFile(name); localStorage.removeItem(triedKey(name)); }
  if (bridge) (await import("./inbox")).rested();
}
