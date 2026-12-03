import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { library, lastOpened, progress, use, go, fold, mark, BASE, books, setLibrary, toast } from "./state";
import { Cover } from "./covers";
import { shown } from "../core/progress";
import { prefetchBook } from "./bookcache";
import { SetupCard } from "./setupcard";
import { dayOf } from "../wiser/budget";
import type { FunctionComponent } from "preact";
import { importFiles } from "./importer";
import type { LibraryBook } from "../core/read";
import { t } from "../core/i18n";

// Today's thought: due once a day, on the first open. The card is its own file, fetched only then (and never when the
// reader turned it off), so the library's first paint does not wait for it.
const thoughtDue = () => { try { return localStorage.getItem("vic:wiser:seen") !== dayOf() && localStorage.getItem("vic:wiser:off") !== "1"; } catch { return false; } };

interface ShelfState { names: string[]; map: Record<string, string[]> }
const SHELVES_KEY = "vic:shelves:v1";
function loadShelves(): ShelfState {
  try {
    const raw = JSON.parse(localStorage.getItem(SHELVES_KEY) || "null");
    if (raw && Array.isArray(raw.names) && raw.map && typeof raw.map === "object") return raw;
  } catch { /* ignore */ }
  return { names: [], map: {} };
}
function saveShelves(s: ShelfState) {
  try { localStorage.setItem(SHELVES_KEY, JSON.stringify(s)); } catch { /* ignore */ }
}

async function exportAnnotatedBook(b: LibraryBook) {
  try {
    const [{ head, section }, { bookOps, anchorsMap, resolver }, { foldMarks }, { annotatedHtmlFor }] = await Promise.all([
      import("../core/read"),
      import("../core/ops"),
      import("../core/marks"),
      import("../core/export"),
    ]);
    const h = await head(b.id);
    if (!h) throw new Error("Book data unavailable.");
    const sections = [];
    for (const si of h.sectionInfo) {
      const s = await section(b.id, si.idx);
      if (s) sections.push({ idx: s.idx, title: s.title, blocks: s.blocks });
    }
    const [ops, anchors] = await Promise.all([bookOps(b.id), anchorsMap()]);
    const marks = foldMarks(ops, b.id, resolver(ops, anchors));
    const html = annotatedHtmlFor(
      { id: b.id, title: b.title, author: b.author, sha256: b.sha256, toc: h.toc },
      sections,
      marks,
    );
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${b.title.replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) || "book"}-annotated.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast(t("library.exportedAnnotated"));
  } catch (e) {
    toast((e as Error).message || t("library.exportFailed"));
  }
}

type TypeFilter = "all" | "book" | "pdf" | "article";
const kindOf = (b: LibraryBook) => b.kind ?? (b.format === "pdf" ? "pdf" : "book");
const typeOf = (b: LibraryBook): Exclude<TypeFilter, "all"> => { const k = kindOf(b); return k === "book" ? "book" : k === "pdf" ? "pdf" : "article"; };
const KIND_LABEL: Record<string, string> = { pdf: "PDF", article: "Article", video: "Video", podcast: "Podcast", post: "Post" };
const TYPE_LABEL: Record<Exclude<TypeFilter, "all">, string> = { book: "Books", article: "Articles", pdf: "PDFs" };

export function Library() {
  const [Card, setCard] = useState<FunctionComponent | null>(null);
  useEffect(() => {
    if (!thoughtDue()) return;
    // an idle callback can wait without limit while the page stays busy (imports, sync, covers): cap the wait, so the
    // day's card always comes within a moment of opening
    const ric = (window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
    const idle = (f: () => void) => ric ? ric(f, { timeout: 1500 }) : setTimeout(f, 300);
    idle(() => { if (thoughtDue()) import("./wiser-card").then(m => setCard(() => m.DailyCard)).catch(() => {}); });
  }, []);
  const bs = use(library);
  const opened = use(lastOpened), prog = use(progress);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"recent" | "title" | "author" | "added">((localStorage.getItem("vic:sort") as never) || "recent");
  const [shelves, setShelves] = useState<ShelfState>(loadShelves);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [activeShelf, setActiveShelf] = useState<string>("");
  const [addingShelf, setAddingShelf] = useState(false);
  const [newShelf, setNewShelf] = useState("");
  const [menuBook, setMenuBook] = useState<LibraryBook | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const updateShelves = (next: ShelfState) => { setShelves(next); saveShelves(next); };
  const addShelf = () => {
    const n = newShelf.trim().slice(0, 36);
    if (!n || shelves.names.includes(n)) { setNewShelf(""); setAddingShelf(false); return; }
    updateShelves({ ...shelves, names: [...shelves.names, n] });
    setNewShelf(""); setAddingShelf(false);
  };
  const toggleBookShelf = (bookId: string, name: string) => {
    const cur = shelves.map[bookId] || [];
    const next = cur.includes(name) ? cur.filter(x => x !== name) : [...cur, name];
    updateShelves({ ...shelves, map: { ...shelves.map, [bookId]: next } });
  };
  const removeBook = async (b: LibraryBook) => {
    setMenuBook(null);
    setLibrary(await books.call<LibraryBook[]>("trash", [b.id]));
    toast(t("settings.removed", { title: b.title }), {
      action: { label: t("settings.undo"), run: async () => { const r = await books.call<{ books: LibraryBook[] }>("restoreBook", [b.id]); setLibrary(r.books); } },
      ms: 8000,
    });
  };

  const list = useMemo(() => {
    const f = fold(q.trim());
    let xs = activeShelf ? bs.filter(b => (shelves.map[b.id] || []).includes(activeShelf)) : bs.slice();
    if (typeFilter !== "all") xs = xs.filter(b => typeOf(b) === typeFilter);
    if (f) xs = xs.filter(b => fold(b.title + " " + b.author).includes(f));
    const key = { recent: (b: typeof bs[0]) => -(opened[b.id] || b.addedAt), title: (b: typeof bs[0]) => fold(b.title).replace(/^(the|a|an) /, ""), author: (b: typeof bs[0]) => fold(b.author.split(" ").pop() || ""), added: (b: typeof bs[0]) => -b.addedAt }[sort];
    return xs.sort((a, b) => { const x = key(a), y = key(b); return x < y ? -1 : x > y ? 1 : 0; });
  }, [bs, q, sort, opened, activeShelf, shelves, typeFilter]);
  const typeCount = useMemo(() => { const c = { book: 0, article: 0, pdf: 0 }; for (const b of bs) c[typeOf(b)]++; return c; }, [bs]);
  const mixed = (Object.values(typeCount).filter(n => n > 0).length) > 1;
  useEffect(() => { mark("vic:library"); }, []);

  return (
    <section class="page library">
      <nav class="lib-quick" aria-label={t("library.quickNav")}>
        <a class="qnav" href={BASE + "/wiser/thoughts"} onClick={e => { e.preventDefault(); go("/wiser/thoughts"); }}>
          <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true"><path d="M9 2.2a5 5 0 0 0-3 9v1.8h6v-1.8a5 5 0 0 0-3-9zM6.8 15h4.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
          <span>{t("library.navThoughts")}</span>
        </a>
        <a class="qnav" href={BASE + "/wiser/lessons"} onClick={e => { e.preventDefault(); go("/wiser/lessons"); }}>
          <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 4.5h5a2 2 0 0 1 2 2v8a1.5 1.5 0 0 0-1.5-1.5H3V4.5zm12 0h-5a2 2 0 0 0-2 2v8a1.5 1.5 0 0 1 1.5-1.5H15V4.5z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" /></svg>
          <span>{t("library.navLessons")}</span>
        </a>
        <a class="qnav" href={BASE + "/discover"} onClick={e => { e.preventDefault(); go("/discover"); }}>
          <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5" /><path d="M11.6 6.4l-1.5 4.1-4.1 1.5 1.5-4.1z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" /></svg>
          <span>{t("library.discover")}</span>
        </a>
      </nav>
      <div class="lib-tools">
        {bs.length > 4 && <input type="search" placeholder={mixed ? `Search ${bs.length} items` : t("library.search", { n: bs.length })} aria-label={t("library.searchLabel")} value={q} onInput={e => setQ((e.target as HTMLInputElement).value)} />}
        {bs.length > 1 && <select aria-label={t("library.sort")} value={sort} onChange={e => { const v = (e.target as HTMLSelectElement).value as typeof sort; setSort(v); localStorage.setItem("vic:sort", v); }}>
          <option value="recent">{t("library.sortRecent")}</option><option value="title">{t("library.sortTitle")}</option><option value="author">{t("library.sortAuthor")}</option><option value="added">{t("library.sortAdded")}</option>
        </select>}
        <button class="btn" onClick={() => file.current?.click()}>{t("library.add")}</button>
        <input ref={file} type="file" accept=".epub,application/epub+zip,.pdf,application/pdf" multiple hidden onChange={e => { const fs = [...((e.target as HTMLInputElement).files || [])]; if (fs.length) importFiles(fs); (e.target as HTMLInputElement).value = ""; }} />
      </div>
      {bs.length > 0 && (
        <div class="row shelf-bar" role="group" aria-label={t("library.shelves")}>
          <button type="button" class={`chip small ${!activeShelf ? "on" : ""}`} onClick={() => setActiveShelf("")}>{t("library.allBooks")} ({bs.length})</button>
          {shelves.names.map(name => (
            <button key={name} type="button" class={`chip small ${activeShelf === name ? "on" : ""}`} onClick={() => setActiveShelf(activeShelf === name ? "" : name)}>
              {name} ({bs.filter(b => (shelves.map[b.id] || []).includes(name)).length})
            </button>
          ))}
          {addingShelf ? (
            <form class="row" onSubmit={e => { e.preventDefault(); addShelf(); }}>
              <input class="tagin" value={newShelf} maxLength={36} placeholder={t("library.shelfName")} aria-label={t("library.shelfName")} onInput={e => setNewShelf((e.target as HTMLInputElement).value)} autoFocus />
              <button type="submit" class="btn ghost small">{t("discover.add")}</button>
              <button type="button" class="link small" onClick={() => setAddingShelf(false)}>×</button>
            </form>
          ) : (
            <button type="button" class="link small" onClick={() => setAddingShelf(true)}>+ {t("library.newShelf")}</button>
          )}
        </div>
      )}
      {mixed && (
        <div class="row shelf-bar" role="group" aria-label="Filter by type">
          <button type="button" class={`chip small ${typeFilter === "all" ? "on" : ""}`} aria-pressed={typeFilter === "all"} onClick={() => setTypeFilter("all")}>All</button>
          {(["book", "article", "pdf"] as const).filter(k => typeCount[k] > 0).map(k => (
            <button key={k} type="button" class={`chip small ${typeFilter === k ? "on" : ""}`} aria-pressed={typeFilter === k} onClick={() => setTypeFilter(typeFilter === k ? "all" : k)}>{TYPE_LABEL[k]} ({typeCount[k]})</button>
          ))}
        </div>
      )}
      <SetupCard />
      {Card && <Card />}
      {!bs.length ? (
        <div class="empty-lib">
          <h2>{t("library.emptyTitle")}</h2>
          <p class="muted">{t("library.emptyBody")}</p>
          <div class="row">
            <button class="btn" onClick={() => file.current?.click()}>{t("library.add")}</button>
            <button class="btn ghost" onClick={() => go("/discover")}>{t("library.browseDiscover")}</button>
          </div>
        </div>
      ) : (
        <div class="shelf" data-count={list.length}>
          {list.map(b => (
            <div class="book-card-wrap" key={b.id}>
              <a class="book-card" href={`${BASE}/book/${b.id}`} onPointerEnter={() => prefetchBook(b.id, b.start)} onPointerDown={() => prefetchBook(b.id, b.start)} onFocus={() => prefetchBook(b.id, b.start)} onClick={e => { e.preventDefault(); prefetchBook(b.id, b.start); go(`/book/${b.id}`); }}>
                <Cover id={b.id} cover={b.cover} title={b.title} author={b.author} />
                <span class="t">{b.title}</span>
                <span class="a">
                  {kindOf(b) !== "book" && <span class="kind-badge" style="display:inline-block;margin-right:5px;padding:0 5px;border-radius:4px;font-size:10px;font-weight:600;line-height:1.5;vertical-align:1px;background:var(--surface);color:var(--ink);border:1px solid var(--line)">{KIND_LABEL[kindOf(b)] || kindOf(b)}</span>}
                  {b.author}
                </span>
                {shown(prog[b.id]) > 0 && <span class="prog" role="img" aria-label={t("library.progress", { n: Math.round(shown(prog[b.id]) * 100) })}><i style={{ width: `${shown(prog[b.id]) * 100}%` }} /></span>}
              </a>
              <button type="button" class="card-more" aria-label={t("library.bookActions", { title: b.title })} onClick={e => { e.stopPropagation(); setMenuBook(b); }}>⋯</button>
            </div>
          ))}
        </div>
      )}
      {menuBook && (
        <div class="lookup-sheet" role="dialog" aria-label={menuBook.title}>
          <div class="row" style="justify-content:space-between">
            <b>{menuBook.title}</b>
            <button type="button" class="icon" aria-label={t("reader.close")} onClick={() => setMenuBook(null)}>×</button>
          </div>
          <p class="muted small" style="margin:0">{menuBook.author} · {menuBook.size < 1024 * 1024 ? `${Math.max(1, Math.round(menuBook.size / 1024))} KB` : `${(menuBook.size / 1024 / 1024).toFixed(1)} MB`}</p>
          {shelves.names.length > 0 && (
            <div class="row">
              <span class="muted small">{t("library.shelves")}:</span>
              {shelves.names.map(name => {
                const on = (shelves.map[menuBook.id] || []).includes(name);
                return <button key={name} type="button" class={`chip small ${on ? "on" : ""}`} onClick={() => toggleBookShelf(menuBook.id, name)}>{on ? "✓ " : ""}{name}</button>;
              })}
            </div>
          )}
          <div class="row" style="margin-top:6px">
            <button type="button" class="btn ghost small" onClick={() => { const b = menuBook; setMenuBook(null); void exportAnnotatedBook(b); }}>{t("library.exportAnnotated")}</button>
            <button type="button" class="link danger" onClick={() => void removeBook(menuBook)}>{t("settings.remove")}</button>
          </div>
        </div>
      )}
      {!list.length && q && <p class="muted">{t("library.noMatch", { q })}</p>}
    </section>
  );
}
