import { books, setLibrary, toast, go, BASE, progressStore, setPrefs } from "./state";
import { listBooks, type LibraryBook } from "../core/read";
import { busy, whileBusy } from "../core/busy";
import { t } from "../core/i18n";

export async function importFiles(files: File[], open = files.length === 1, anyway = false) {
  const done = busy("import");
  try { return await importAll(files, open, anyway); } finally { done(); }
}
// Many files at once say how far along they are ("Adding 62 of 100"); an empty file and a file that is not a book
// say so in plain words; a book already here (same title and author) is not added twice, and one closing message
// names them with "Add anyway" (another edition is a real reason to keep both).
async function importAll(files: File[], open: boolean, anyway = false) {
  let last: LibraryBook | null = null;
  const { dismiss } = await import("./state");
  const isBook = (f: File) => /\.(epub|pdf)$/i.test(f.name) || f.type === "application/epub+zip" || f.type === "application/pdf";
  for (const f of files) if (!isBook(f)) toast(t("importer.notBook", { name: f.name }), { ms: 8000 });
  const list = files.filter(isBook), twins: [File, LibraryBook][] = [];
  for (const [i, f] of list.entries()) {
    const name = f.name.replace(/\.(epub|pdf)$/i, "");
    if (!f.size) { toast(t("importer.empty", { name }), { ms: 8000 }); continue; }
    const id = toast(list.length > 1 ? t("importer.addingCount", { n: i + 1, total: list.length, name }) : t("importer.adding", { name }), { sticky: true });
    try {
      const buf = await f.arrayBuffer();
      if (anyway) last = await books.call("importFile", [buf, f.name], [buf]);
      else { const r = await books.call("importNew", [buf, f.name], [buf]); if (r.twin) twins.push([f, r.book]); else last = r.book; }
      if (last && (i % 5 === 4 || i === list.length - 1)) { setLibrary(await listBooks()); persist(); }
    } catch (e) { toast(t("importer.couldNotAdd", { name: f.name, error: (e as Error).message }), { ms: 8000 }); }
    finally { dismiss(id); }
  }
  if (last) { setLibrary(await listBooks()); persist(); }
  if (twins.length) toast(twins.length === 1 ? t("importer.twin", { title: twins[0][1].title }) : t("importer.twins", { n: twins.length }),
    { ms: 10000, action: { label: t("importer.addAnyway"), run: () => { void importFiles(twins.map(x => x[0]), twins.length === 1, true); } } });
  if (last && open) go(`/book/${last.id}`);
  else if (!last && open && twins.length === 1) go(`/book/${twins[0][1].id}`);
  return last;
}

export async function importUrl(url: string, name: string, open = true) {
  const id = toast(t("importer.adding", { name }), { sticky: true });
  try {
    const b = await whileBusy("import", () => books.call("importUrl", [url]));
    setLibrary(await listBooks()); persist();
    if (open) go(`/book/${b.id}`);
    return b;
  } finally { const { dismiss } = await import("./state"); dismiss(id); }
}

// Direct HTTPS download through the native Tauri shell (bypasses browser CORS for Gutenberg / Internet Archive).
export async function importNativeUrl(url: string, filename: string, title: string, open = true) {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return importUrl(url, title, open);
  const id = toast(t("importer.adding", { name: title }), { sticky: true });
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const buf = await whileBusy("import", () => invoke<ArrayBuffer>("native_fetch_bytes", { url }));
    const b = await whileBusy("import", () => books.call("importFile", [buf, filename], [buf]));
    setLibrary(await listBooks()); persist();
    if (open) go(`/book/${b.id}`);
    return b;
  } finally { const { dismiss } = await import("./state"); dismiss(id); }
}

export async function pickupNativeIncoming() {
  const m = await import("./native-incoming");
  return m.pickupNativeIncoming();
}

// The 0.x app on this device: its books, highlights, positions and cards move over in the background the first
// time, and again whenever the 0.x app changed something (it keeps working side by side until it is retired).
export interface LegacyResult { first: boolean; report: { books: { id: string }[]; highlights: { total: number; placed: number }; reader: Record<string, unknown> | null } }
export async function moveLegacy(): Promise<LegacyResult | null> {
  try {
    const r = await whileBusy("legacy", () => books.call("legacy"));
    progressStore.set(null);
    if (!r) return null;
    setLibrary(await listBooks());
    if (r.report.books.length) localStorage.setItem("vic:classic", "done"); // their own library replaces the starter classic
    if (r.first) {
      const rp = r.report.reader;
      if (rp && !localStorage.getItem("vic:prefs")) {
        const theme = ["light", "sepia", "dark"].includes(String(rp.theme)) ? rp.theme as "light" | "sepia" | "dark" : undefined;
        const font = rp.font === "sans" ? "sans" as const : rp.font === "serif" ? "serif" as const : undefined;
        const size = typeof rp.size === "number" && rp.size >= 12 && rp.size <= 40 ? rp.size : undefined;
        setPrefs({ ...(theme && { theme }), ...(font && { font }), ...(size && { size }) });
      }
      const n = r.report.books.length, h = r.report.highlights;
      if (n) toast(t("importer.moved", { n, h: h.placed }) + (h.placed < h.total ? " " + t("importer.movedSome", { n: h.total - h.placed }) : ""));
    }
    return r;
  } catch (e) { progressStore.set(null); console.warn("moving the previous library failed:", e); return null; }
}

// A classic waits on the shelf the first time. It is imported in the background after the first frame.
export const CLASSIC = { id: "", title: "Meditations", author: "Marcus Aurelius", url: `${BASE}/classics/meditations.epub` };
let classic: Promise<LibraryBook | null> | null = null;
export function ensureClassic(): Promise<LibraryBook | null> {
  if (localStorage.getItem("vic:classic") === "done") return Promise.resolve(null);
  return classic ??= books.call("importUrl", [new URL(CLASSIC.url, location.href).href]).then(async b => {
    localStorage.setItem("vic:classic", "done"); localStorage.setItem("vic:classic-id", b.id);
    setLibrary(await listBooks()); return b;
  }).catch(e => { console.warn("the starter book did not import:", e); classic = null; return null; });
}

let asked = false;
export async function persist() {
  if (asked || !navigator.storage?.persist) return; asked = true;
  try { await navigator.storage.persist(); } catch { /* not granted */ }
}
