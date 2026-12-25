// What reaches the app from outside it: files dropped on it, files opened with it from the system, a share to the
// installed web app, and what the native shell was handed (a file, a link, a phrase, an errand from a paired device).
import { importFiles } from "./importer";
import { onOp } from "../core/ops";
import { listBooks } from "../core/read";
import type { Op } from "../core/types";
import { lastOpened, lengths, library, progress, route } from "./state";

export const isClipImageFile = (f: { name?: string; type?: string }) => !!f.type?.startsWith("image/") || /\.(png|jpe?g|webp|gif|avif|heic|heif|bmp)$/i.test(f.name || "");
function files(incoming: File[]) {
  const pics = incoming.filter(isClipImageFile), rest = incoming.filter(f => !isClipImageFile(f));
  if (pics.length) void import("./share-intake").then(m => m.importSharedClips(pics, { navigate: !rest.length })).catch(console.warn);
  if (rest.length) void importFiles(rest);
}

// A copy that gives way to a fresh one (saved again, its transcript written) hands on what this device knew of it: when it
// was opened, how far it was read and how long it lasts. An episode lost its bar and its Continue with its transcript.
export function handOn(o: Op) {
  if (o.k !== "alias") return;
  const old = String(o.v.old), now = String(o.v.book);
  for (const [store, key] of [[lastOpened, "vic:opened"], [progress, "vic:progress"], [lengths, "vic:len"]] as const) {
    const { [old]: was, ...rest } = store.get(); if (was === undefined) continue;
    const next = { ...rest, [now]: rest[now] ?? was }; store.set(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* storage full: the bar is a courtesy */ }
  }
}

export function takeIn() {
  onOp(handOn);
  if ("__TAURI_INTERNALS__" in window) {
    const opened = (to: string) => { const id = /\/book\/([0-9a-f]{16})/.exec(to)?.[1]; if (id && localStorage.getItem("vic:reread")?.includes(id)) void import("./reread").then(m => m.reread(id)).catch(console.warn); };
    // what an older version saved without its pictures is read again when it is opened (what was saved before 1.3.0 does not say
    // what kind of thing it is)
    const old = localStorage.getItem("vic:reread") !== null ? Promise.resolve() : listBooks().then(all => localStorage.setItem("vic:reread", JSON.stringify(all.filter(b => b.sourceUrl && /^(article|post|undefined)$/.test(`${b.kind}`)).map(b => b.id))));
    void old.then(() => { route.sub(opened); opened(route.get()); }).catch(console.warn);
  }
  document.addEventListener("dragover", e => e.preventDefault());
  document.addEventListener("drop", e => { e.preventDefault(); if (e.dataTransfer?.files.length) files([...e.dataTransfer.files]); });
  const lq = (window as unknown as { launchQueue?: { setConsumer(f: (p: { files: FileSystemFileHandle[] }) => void): void } }).launchQueue;
  lq?.setConsumer(async p => { if (p.files?.length) files(await Promise.all(p.files.map(f => f.getFile()))); });
  if (/[?&]shared=1\b/.test(location.search)) {
    const clean = location.pathname + location.search.replace(/([?&])shared=1(&|$)/, (_, a, b) => (b ? a : "")).replace(/[?&]$/, "");
    history.replaceState(null, "", clean + location.hash);
    void import("./share-intake").then(m => m.pickupPwaShareQueue()).catch(console.warn);
  }
  if (!("__TAURI_INTERNALS__" in window)) {
    // links the page was closed on, when the library is already on screen
    setTimeout(() => void import("./inbox").then(i => { i.again(); addEventListener("online", i.again); }).catch(console.warn), 2500);
    return;
  }
  const native = () => void import("./native-incoming").then(m => m.pickupNativeIncoming()).catch(console.warn);
  (window as unknown as { __vicIncomingReady?: () => void }).__vicIncomingReady = native;
  addEventListener("focus", native); native();
  // links a paired iPad or iPhone asked this app to save (errands.ts)
  void Promise.all([import("./errands"), import("./inbox")]).then(([e, i]) => { e.followErrands(url => i.receive([url], { quiet: true, asked: true })); i.again(); addEventListener("online", i.again); }).catch(console.warn);
  import("@tauri-apps/api/event").then(m => m.listen("native-incoming-file", native)).catch(() => {});
}
