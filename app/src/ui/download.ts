// A free book fetched from its address (Discover): through the native app where the site does not allow a browser.
import { listBooks } from "../core/read";
import { whileBusy } from "../core/busy";
import { t } from "../core/i18n";
import { persist } from "./importer";
import { books, dismiss, go, setLibrary, toast } from "./state";

async function importUrl(url: string, name: string, open = true) {
  const id = toast(t("importer.adding", { name }), { sticky: true });
  try {
    const b = await whileBusy("import", () => books.call("importUrl", [url]));
    setLibrary(await listBooks()); persist();
    if (open) go(`/book/${b.id}`);
    return b;
  } finally { dismiss(id); }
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
  } finally { dismiss(id); }
}
