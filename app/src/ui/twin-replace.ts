import { t } from "../core/i18n";
import { listBooks, type LibraryBook } from "../core/read";
import { books, go, setLibrary, toast } from "./state";
import { importFiles, persist } from "./importer";

// A link saved again (a post, an article, a video): what the page holds, or how Vicaria reads it, may have changed,
// so the fresh copy can take the old one's place, with its highlights, notes and conversations; the old copy goes to the
// trash, where it can be restored (the books worker does the move, same-source.ts).
// The fresh copy can be one already fetched, or fetched only if the reader asks for it (a shared link we already have).
export function offerReplace(f: File | (() => Promise<File | null>), old: LibraryBook) {
  toast(t("importer.twin", { title: old.title }), { ms: 12000, action: { label: t("importer.replace"), run: () => { void (async () => {
    const file = typeof f === "function" ? await f() : f;
    if (!file) return;
    const fresh = await importFiles([file], false, true);
    if (!fresh) return;
    setLibrary(await listBooks()); void persist();
    go(`/book/${fresh.id}`);
  })(); } } });
}
