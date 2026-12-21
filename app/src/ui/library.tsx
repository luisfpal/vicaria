import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { library, lastOpened, progress, use, go, fold, mark, BASE, books, setLibrary, toast } from "./state";
import { Cover } from "./covers";
import { shown } from "../core/progress";
import { prefetchBook } from "./bookcache";
import { dayOf } from "../wiser/budget";
import type { FunctionComponent } from "preact";
import { importFiles } from "./importer";
import type { LibraryBook } from "../core/read";
import { t } from "../core/i18n";
import { howMany, kindCounts, kindName, kindNames, kindOf } from "../core/kinds";
import type { ContentKind } from "../core/types";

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
// a document of the op log (core/docs.ts), loaded when first needed so the first script stays small
const saveShelves = (s: ShelfState, prev: ShelfState) => import("../core/docs").then(m => m.saveDoc("shelves", s, prev));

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

type TypeFilter = "all" | ContentKind;

// the keys a title or an author is sorted by, and the letter it files under in the rail
const titleKey = (b: LibraryBook) => fold(b.title).replace(/^(the|a|an) /, "");
const authorKey = (b: LibraryBook) => fold(b.author.split(" ").pop() || "");
const letterOf = (k: string) => { const c = (k[0] || "").toUpperCase(); return c >= "A" && c <= "Z" ? c : "#"; };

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
  // past 60 books the covers fill a phone thirty times over (37,345 px at 400): the library becomes rows of a small
  // cover, title, author and progress, unless the reader chose otherwise on this device
  const [view, setView] = useState(() => { try { return localStorage.getItem("vic:libview") || ""; } catch { return ""; } });
  const rowsOn = view ? view === "rows" : bs.length > 60;
  const flipView = () => { const v = rowsOn ? "covers" : "rows"; setView(v); try { localStorage.setItem("vic:libview", v); } catch { /* lasts until the page closes */ } };
  const file = useRef<HTMLInputElement>(null);

  const updateShelves = (next: ShelfState) => { setShelves(next); saveShelves(next, shelves).catch(() => toast(t("reader.saveFailed"))); };
  // shelves changed on another device, synced while the library is open
  useEffect(() => { let off: (() => void) | undefined, live = true; void import("../core/docs").then(m => { if (live) off = m.onDoc(k => { if (k === "shelves") setShelves(loadShelves()); }); }).catch(console.warn); return () => { live = false; off?.(); }; }, []);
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
    setLibrary(await books.call("trash", [b.id]));
    toast(t("settings.removed", { title: b.title }), {
      action: { label: t("settings.undo"), run: async () => { const r = await books.call("restoreBook", [b.id]); setLibrary(r.books); } },
      ms: 8000,
    });
  };

  const list = useMemo(() => {
    const f = fold(q.trim());
    let xs = activeShelf ? bs.filter(b => (shelves.map[b.id] || []).includes(activeShelf)) : bs.slice();
    if (typeFilter !== "all" && xs.some(b => kindOf(b) === typeFilter)) xs = xs.filter(b => kindOf(b) === typeFilter); // a kind whose last item was removed shows all
    if (f) xs = xs.filter(b => fold(b.title + " " + b.author).includes(f));
    const key = { recent: (b: typeof bs[0]) => -(opened[b.id] || b.addedAt), title: titleKey, author: authorKey, added: (b: typeof bs[0]) => -b.addedAt }[sort];
    return xs.sort((a, b) => { const x = key(a), y = key(b); return x < y ? -1 : x > y ? 1 : 0; });
  }, [bs, q, sort, opened, activeShelf, shelves, typeFilter]);
  // sorted by title or author, a rail of the letters present jumps to the first book under each
  const rail = useMemo(() => {
    if ((sort !== "title" && sort !== "author") || list.length < 40) return null;
    const m = new Map<string, string>();
    for (const b of list) { const L = letterOf((sort === "title" ? titleKey : authorKey)(b)); if (!m.has(L)) m.set(L, b.id); }
    return m.size >= 3 ? m : null; // one or two letters jump nowhere useful
  }, [list, sort]);
  const kinds = useMemo(() => kindCounts(bs), [bs]), mixed = kinds.length > 1;
  useEffect(() => { mark("vic:library"); }, []);

  // the first stories are loaded only for a library with no books (it starts from a snapshot, so a reader with
  // books never fetches them): the first screen's script stays under its 40 KB budget
  const [Start, setStart] = useState<typeof import("./start-here").StartHere | null>(null);
  const none = bs.length === 0;
  useEffect(() => { if (none && !Start) import("./start-here").then(m => setStart(() => m.StartHere)).catch(() => {}); }, [none]);
  // the book the reader is in (opened last, started, not finished): one tap back to their place
  const resume = useMemo(() => {
    let best: LibraryBook | null = null, at = 0;
    for (const b of bs) { const f = shown(prog[b.id]), o = opened[b.id] || 0; if (f > 0 && f < 0.98 && o > at) { at = o; best = b; } }
    return best;
  }, [bs, opened, prog]);
  return (
    <section class="page library">
      {resume && !q && (
        <a class="resume" href={`${BASE}/book/${resume.id}`} onPointerDown={() => prefetchBook(resume.id, resume.start)} onClick={e => { e.preventDefault(); prefetchBook(resume.id, resume.start); go(`/book/${resume.id}`); }}>
          <Cover id={resume.id} cover={resume.cover} title={resume.title} author={resume.author} />
          <span class="rtext">
            <span class="small muted">{t("library.continue")}</span>
            <b>{resume.title}</b>
            <span class="small muted">{resume.author}{resume.author ? " · " : ""}{Math.round(shown(prog[resume.id]) * 100)}%</span>
            <span class="prog" aria-hidden="true"><i style={{ width: `${shown(prog[resume.id]) * 100}%` }} /></span>
          </span>
          <span class="btn">{t("library.continueBtn")}</span>
        </a>
      )}
      {/* today's thought under what the reader is reading, never between the filters and the books; not while searching */}
      {Card && bs.length > 0 && !q && <Card />}
      {bs.length > 0 && <nav class="lib-quick" aria-label={t("library.quickNav")}>
        <a class="qnav" href={BASE + "/wiser/thoughts"} onClick={e => { e.preventDefault(); go("/wiser/thoughts"); }}>
          <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true"><path d="M9 2.2a5 5 0 0 0-3 9v1.8h6v-1.8a5 5 0 0 0-3-9zM6.8 15h4.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
          <span>{t("library.navThoughts")}</span>
        </a>
        <a class="qnav" href={BASE + "/wiser/lessons"} onClick={e => { e.preventDefault(); go("/wiser/lessons"); }}>
          <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 4.5h5a2 2 0 0 1 2 2v8a1.5 1.5 0 0 0-1.5-1.5H3V4.5zm12 0h-5a2 2 0 0 0-2 2v8a1.5 1.5 0 0 1 1.5-1.5H15V4.5z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" /></svg>
          <span>{t("library.navLessons")}</span>
        </a>
        <a class="qnav" href={BASE + "/ideas?tab=chat"} onClick={e => { e.preventDefault(); go("/ideas?tab=chat"); }}>
          <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true"><path d="M3.2 4.2h11.6a1.4 1.4 0 0 1 1.4 1.4v6.6a1.4 1.4 0 0 1-1.4 1.4H7.2l-3.6 2.6v-2.6h-.4a1.4 1.4 0 0 1-1.4-1.4V5.6a1.4 1.4 0 0 1 1.4-1.4z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" /></svg>
          <span>{t("library.navAsk")}</span>
        </a>
      </nav>}
      <div class="lib-tools">
        {bs.length > 4 && <input type="search" placeholder={t("library.search", { what: howMany(bs) })} aria-label={t("library.searchLabel")} value={q} onInput={e => setQ((e.target as HTMLInputElement).value)} />}
        {bs.length > 1 && <select aria-label={t("library.sort")} value={sort} onChange={e => { const v = (e.target as HTMLSelectElement).value as typeof sort; setSort(v); localStorage.setItem("vic:sort", v); }}>
          <option value="recent">{t("library.sortRecent")}</option><option value="title">{t("library.sortTitle")}</option><option value="author">{t("library.sortAuthor")}</option><option value="added">{t("library.sortAdded")}</option>
        </select>}
        {bs.length > 8 && <button type="button" class="btn ghost" aria-pressed={rowsOn} aria-label={t(rowsOn ? "library.showCovers" : "library.showRows")} title={t(rowsOn ? "library.showCovers" : "library.showRows")} onClick={flipView}>{rowsOn ? "▦" : "☰"}</button>}
        {bs.length > 0 && <button class="btn" onClick={() => file.current?.click()}>{t("library.add")}</button>}
        <input ref={file} type="file" accept=".epub,application/epub+zip,.pdf,application/pdf" multiple hidden onChange={e => { const fs = [...((e.target as HTMLInputElement).files || [])]; if (fs.length) importFiles(fs); (e.target as HTMLInputElement).value = ""; }} />
      </div>
      {bs.length > 0 && (
        // one row of filters: everything, each kind (when the library mixes them), then the reader's shelves
        <div class="row shelf-bar" role="group" aria-label={t("library.shelves")}>
          <button type="button" class={`chip small ${!activeShelf && typeFilter === "all" ? "on" : ""}`} onClick={() => { setActiveShelf(""); setTypeFilter("all"); }}>{t("library.allBooks")} ({bs.length})</button>
          {mixed && kinds.map(([k, n]) => (
            <button key={k} type="button" class={`chip small ${typeFilter === k ? "on" : ""}`} aria-pressed={typeFilter === k} onClick={() => setTypeFilter(typeFilter === k ? "all" : k)}>{kindNames(k)} ({n})</button>
          ))}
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
      {!bs.length ? (
        Start ? <Start onAddOwn={() => file.current?.click()} /> : null
      ) : (
        <div class={`shelf${rowsOn ? " rows" : ""}${rail && !q ? " railed" : ""}`} data-count={list.length}>
          {rail && !q && <nav class="rail" aria-label={t("library.jump")}>{[...rail].map(([L, id]) => <button key={L} type="button" onClick={() => document.getElementById("b-" + id)?.scrollIntoView({ block: "start" })}>{L}</button>)}</nav>}
          {list.map(b => (
            <div class="book-card-wrap" key={b.id} id={"b-" + b.id}>
              <a class="book-card" href={`${BASE}/book/${b.id}`} onPointerEnter={() => prefetchBook(b.id, b.start)} onPointerDown={() => prefetchBook(b.id, b.start)} onFocus={() => prefetchBook(b.id, b.start)} onClick={e => { e.preventDefault(); prefetchBook(b.id, b.start); go(`/book/${b.id}`); }}>
                <Cover id={b.id} cover={b.cover} title={b.title} author={b.author} />
                <span class="t">{b.title}</span>
                <span class="a">
                  {kindOf(b) !== "book" && <span class="kind-badge">{kindName(kindOf(b))}</span>}
                  {b.author}
                  {kindOf(b) !== "book" && kindOf(b) !== "pdf" && (b.words ?? 0) > 0 && <span class="mins">{"\u00a0·\u00a0"}{t("library.minutes", { n: Math.max(1, Math.round((b.words ?? 0) / 230)) })}</span>}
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
