// One item's menu in the library: the shelves it stands on, a copy with its highlights in it, and remove.
import type { LibraryBook } from "../core/read";
import type { Shelves } from "../core/shelves";
import "../core/i18n-more";
import { t } from "../core/i18n";
import { books, setLibrary, toast } from "./state";
import { ICON } from "./icons";
import { Row, Sheet } from "./sheet";

async function exportAnnotated(b: LibraryBook) {
  try {
    const [{ head, section }, { bookOps, anchorsMap, resolver }, { foldMarks }, { annotatedHtmlFor }] = await Promise.all([
      import("../core/read"), import("../core/ops"), import("../core/marks"), import("../core/export"),
    ]);
    const h = await head(b.id); if (!h) throw new Error("Book data unavailable.");
    const sections = (await Promise.all(h.sectionInfo.map(s => section(b.id, s.idx)))).filter(s => !!s).map(s => ({ idx: s.idx, title: s.title, blocks: s.blocks }));
    const [ops, anchors] = await Promise.all([bookOps(b.id), anchorsMap()]);
    const html = annotatedHtmlFor({ id: b.id, title: b.title, author: b.author, sha256: b.sha256, toc: h.toc }, sections, foldMarks(ops, b.id, resolver(ops, anchors)));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    a.download = `${b.title.replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) || "book"}-annotated.html`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast(t("library.exportedAnnotated"));
  } catch (e) { toast((e as Error).message || t("library.exportFailed")); }
}
async function remove(b: LibraryBook) {
  setLibrary(await books.call("trash", [b.id]));
  toast(t("settings.removed", { title: b.title }), { ms: 8000, action: { label: t("settings.undo"), run: () => void books.call("restoreBook", [b.id]).then(r => setLibrary(r.books)) } });
}
const AGAIN = "M19 12a7 7 0 1 1-2.2-5.1M19 4v4.2h-4.2";
const size = (n: number) => n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`;

export function ItemMenu(p: { b: LibraryBook; from: HTMLElement; shelves: Shelves; onShelf(name: string): void; onNew(): void; onClose(): void }) {
  const on = p.shelves.map[p.b.id] || [];
  return (
    <Sheet title={p.b.title} from={p.from} onClose={p.onClose}>{close => <>
      <p class="sh-note">{[p.b.author, size(p.b.size)].filter(Boolean).join(" · ")}</p>
      {p.shelves.names.map(name => <Row key={name} icon={ICON.shelf} label={name} on={on.includes(name)} onClick={() => p.onShelf(name)} />)}
      <Row icon={ICON.add} label={t("library.newShelf")} onClick={() => close(p.onNew)} />
      {p.b.sourceUrl && /^(article|post)$/.test(p.b.kind ?? "") && <Row icon={AGAIN} label={t("library.fetchAgain")} onClick={() => close(() => void import("./reread").then(m => m.fetchAgain(p.b)).catch(console.warn))} />}
      <Row icon={ICON.out} label={t("library.exportAnnotated")} onClick={() => close(() => void exportAnnotated(p.b))} />
      <Row icon={ICON.trash} danger label={t("settings.remove")} onClick={() => close(() => void remove(p.b))} />
    </>}</Sheet>
  );
}
