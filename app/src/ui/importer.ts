import { books, setLibrary, toast, go } from "./state";
import { listBooks, type LibraryBook } from "../core/read";
import { busy } from "../core/busy";
import { t } from "../core/i18n";

export async function importFiles(files: File[], open = files.length === 1, anyway = false, fromLink = false) {
  const done = busy("import");
  try { return await importAll(files, open, anyway, fromLink); } finally { done(); }
}
// Many files at once say how far along they are ("Adding 62 of 100"); an empty file and a file that is not a book
// say so in plain words; a book already here (same title and author) is not added twice, and one closing message
// names them with "Add anyway" (another edition is a real reason to keep both).
async function importAll(files: File[], open: boolean, anyway = false, fromLink = false) {
  let last: LibraryBook | null = null;
  const { dismiss } = await import("./state");
  const isBook = (f: File) => /\.(epub|pdf)$/i.test(f.name) || f.type === "application/epub+zip" || f.type === "application/pdf";
  const no = files.filter(f => !isBook(f)).map(f => t("importer.notBook", { name: f.name })); // what could not be added: one message at the end
  const list = files.filter(isBook), twins: [File, LibraryBook][] = [];
  for (const [i, f] of list.entries()) {
    const name = f.name.replace(/\.(epub|pdf)$/i, "");
    if (!f.size) { no.push(t("importer.empty", { name })); continue; }
    const id = toast(list.length > 1 ? t("importer.addingCount", { n: i + 1, total: list.length, name }) : t("importer.adding", { name }), { sticky: true });
    try {
      const buf = await f.arrayBuffer();
      if (anyway) last = await books.call("importFile", [buf, f.name], [buf]);
      else { const r = await books.call("importNew", [buf, f.name], [buf]); if (r.twin) twins.push([f, r.book]); else last = r.book; }
      if (last && (i % 5 === 4 || i === list.length - 1)) { setLibrary(await listBooks()); persist(); }
    } catch (e) { no.push(t("importer.couldNotAdd", { name: f.name, error: (e as Error).message })); }
    finally { dismiss(id); }
  }
  if (last) { setLibrary(await listBooks()); persist(); }
  if (no.length) toast(no.join("\n"), { ms: 6000 + 2000 * no.length });
  if (twins.length && !fromLink) toast(twins.length === 1 ? t("importer.twin", { title: twins[0][1].title }) : t("importer.twins", { n: twins.length }),
    { ms: 10000, action: { label: t("importer.addAnyway"), run: () => { void importFiles(twins.map(x => x[0]), twins.length === 1, true); } } });
  if (last && open) go(`/book/${last.id}`);
  else if (!last && open && twins.length === 1) go(`/book/${twins[0][1].id}`);
  return last;
}

let asked = false;
export async function persist() {
  if (asked || !navigator.storage?.persist) return; asked = true;
  try { await navigator.storage.persist(); } catch { /* not granted */ }
}
