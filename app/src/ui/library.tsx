import type { Shelves } from "../core/shelves";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { library, lastOpened, lengths, progress, use, go, fold, mark, BASE, toast } from "./state";
import { Cover } from "./covers";
import { Icon, ICON } from "./icons";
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

const SHELVES_KEY = "vic:shelves:v1";
function loadShelves(): Shelves {
  try {
    const raw = JSON.parse(localStorage.getItem(SHELVES_KEY) || "null");
    if (raw && Array.isArray(raw.names) && raw.map && typeof raw.map === "object") return raw;
  } catch { /* ignore */ }
  return { names: [], map: {} };
}
// a document of the op log (core/docs.ts), loaded when first needed so the first script stays small
let shownShelf = ""; // the shelf on screen, still there when the reader comes back from a book
const saveShelves = (s: Shelves, prev: Shelves) => import("../core/docs").then(m => m.saveDoc("shelves", s, prev));

type TypeFilter = "all" | ContentKind;

// the keys a title or an author is sorted by, and the letter it files under in the rail
const titleKey = (b: LibraryBook) => fold(b.title).replace(/^(the|a|an) /, "");
const authorKey = (b: LibraryBook) => fold(b.author.split(" ").pop() || "");
const letterOf = (k: string) => { const c = (k[0] || "").toUpperCase(); return c >= "A" && c <= "Z" ? c : "#"; };

// how long it plays. Words get no time: people read at different speeds
function minutes(b: LibraryBook, lens: Record<string, number>): number {
  const k = kindOf(b), sec = k === "video" || k === "podcast" ? lens[b.id] ?? b.audioSec ?? 0 : 0;
  return sec > 0 ? Math.max(1, Math.round(sec / 60)) : 0;
}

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
  const opened = use(lastOpened), prog = use(progress), lens = use(lengths);
  const [q, setQ] = useState(""), [finding, setFinding] = useState(false);
  const [sort, setSort] = useState<"recent" | "title" | "author" | "added">((localStorage.getItem("vic:sort") as never) || "recent");
  const [shelves, setShelves] = useState<Shelves>(loadShelves);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [picked, setActiveShelf] = useState(shownShelf);
  const activeShelf = shownShelf = shelves.names.includes(picked) ? picked : ""; // taken away on another device: everything
  const [Tools, setTools] = useState<typeof import("./shelf-tools") | null>(null);
  const [shelving, setShelving] = useState<{ name: string | null; first?: string; from: HTMLElement | null } | null>(null);
  useEffect(() => { if ((activeShelf || shelving) && !Tools) import("./shelf-tools").then(m => setTools(m)).catch(console.warn); }, [activeShelf, shelving]);
  const [menu, setMenu] = useState<{ b: LibraryBook; from: HTMLElement } | null>(null), [Menu, setMenuCode] = useState<typeof import("./library-menu").ItemMenu | null>(null);
  // past 60 books the covers fill a phone thirty times over (37,345 px at 400): the library becomes rows of a small
  // cover, title, author and progress, unless the reader chose otherwise on this device
  const [view, setView] = useState(() => { try { return localStorage.getItem("vic:libview") || ""; } catch { return ""; } });
  const rowsOn = view ? view === "rows" : bs.length > 60;
  const flipView = () => { const v = rowsOn ? "covers" : "rows"; setView(v); try { localStorage.setItem("vic:libview", v); } catch { /* lasts until the page closes */ } };
  const file = useRef<HTMLInputElement>(null);
  const [Add, setAdd] = useState<{ View: typeof import("./add-sheet").AddSheet; from: HTMLElement } | null>(null);
  const add = (e: Event) => { const from = e.currentTarget as HTMLElement; import("./add-sheet").then(m => setAdd({ View: m.AddSheet, from })).catch(() => file.current?.click()); };

  // from what the shelves are now, never from what they were when a sheet or an undo button was drawn
  const updateShelves = (change: (now: Shelves) => Shelves) => { const now = loadShelves(), next = change(now); setShelves(next); saveShelves(next, now).catch(() => toast(t("reader.saveFailed"))); };
  // shelves changed on another device, synced while the library is open
  useEffect(() => { let off: (() => void) | undefined, live = true; void import("../core/docs").then(m => { if (live) off = m.onDoc(k => { if (k === "shelves") setShelves(loadShelves()); }); }).catch(console.warn); return () => { live = false; off?.(); }; }, []);
  const toggleBookShelf = (id: string, name: string) => updateShelves(s => {
    const cur = s.map[id] || [];
    return { ...s, map: { ...s.map, [id]: cur.includes(name) ? cur.filter(x => x !== name) : [...cur, name] } };
  });
  const list = useMemo(() => {
    const f = fold(q.trim());
    let xs = activeShelf ? bs.filter(b => (shelves.map[b.id] || []).includes(activeShelf)) : bs.slice();
    if (typeFilter !== "all" && xs.some(b => kindOf(b) === typeFilter)) xs = xs.filter(b => kindOf(b) === typeFilter); // a kind whose last item was removed shows all
    if (f) xs = xs.filter(b => fold(b.title + " " + b.author).includes(f));
    const key = { recent: (b: typeof bs[0]) => -Math.max(opened[b.id] ?? 0, b.addedAt), title: titleKey, author: authorKey, added: (b: typeof bs[0]) => -b.addedAt }[sort];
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
      <div class={`lib-tools${q || finding ? " open" : ""}`}>
        {bs.length > 4 && <label class="find"><Icon d={ICON.search} /><input type="search" placeholder={t("library.search", { what: howMany(bs) })} aria-label={t("library.searchLabel")} value={q} onFocus={() => setFinding(true)} onBlur={() => setFinding(false)} onInput={e => setQ((e.target as HTMLInputElement).value)} /></label>}
        {bs.length > 0 && <button type="button" class="btn" aria-label={t("library.add")} onClick={add}><Icon d={ICON.add} /><span>{t("library.add")}</span></button>}
        <input ref={file} type="file" accept=".epub,application/epub+zip,.pdf,application/pdf" multiple hidden onChange={e => { const fs = [...((e.target as HTMLInputElement).files || [])]; if (fs.length) importFiles(fs); (e.target as HTMLInputElement).value = ""; }} />
        {Add && <Add.View from={Add.from} files={() => file.current?.click()} done={() => setAdd(null)} />}
      </div>
      {resume && !q && (
        <a class="resume" href={`${BASE}/book/${resume.id}`} onPointerDown={() => prefetchBook(resume.id, resume.start)} onClick={e => { e.preventDefault(); prefetchBook(resume.id, resume.start); go(`/book/${resume.id}`); }}>
          <Cover id={resume.id} cover={resume.cover} title={resume.title} author={resume.author} />
          <span class="rtext">
            <b>{resume.title}</b>
            <span class="small muted">{resume.author}{resume.author ? " · " : ""}{Math.round(shown(prog[resume.id]) * 100)}%</span>
            <span class="prog" aria-hidden="true"><i style={{ width: `${shown(prog[resume.id]) * 100}%` }} /></span>
          </span>
          <span class="btn">{t("library.continueBtn")}</span>
        </a>
      )}
      {/* today's thought under what the reader is reading, never between the filters and the books; not while searching */}
      {Card && bs.length > 0 && !q && <Card />}
      {bs.length > 0 && (
        // one row of filters: everything, each kind (when the library mixes them), then the reader's shelves
        <div class="shelf-bar">
        <div class="strip" role="group" aria-label={t("library.shelves")}>
          <button type="button" class={`chip small ${!activeShelf && typeFilter === "all" ? "on" : ""}`} onClick={() => { setActiveShelf(""); setTypeFilter("all"); }}>{t("library.allBooks")} ({bs.length})</button>
          {mixed && kinds.map(([k, n]) => (
            <button key={k} type="button" class={`chip small ${typeFilter === k ? "on" : ""}`} aria-pressed={typeFilter === k} onClick={() => setTypeFilter(typeFilter === k ? "all" : k)}>{kindNames(k)} ({n})</button>
          ))}
          {shelves.names.map(name => (
            <button key={name} type="button" class={`chip small ${activeShelf === name ? "on" : ""}`} onClick={() => setActiveShelf(activeShelf === name ? "" : name)}>
              {name} ({bs.filter(b => (shelves.map[b.id] || []).includes(name)).length})
            </button>
          ))}
          <button type="button" class="link small" onClick={e => setShelving({ name: null, from: e.currentTarget as HTMLElement })}>+ {t("library.newShelf")}</button>
        </div>
        {bs.length > 1 && <label class="icon sortby" title={t("library.sort")}><Icon d={ICON.sort} /><select aria-label={t("library.sort")} value={sort} onChange={e => { const v = (e.target as HTMLSelectElement).value as typeof sort; setSort(v); localStorage.setItem("vic:sort", v); }}>
          <option value="recent">{t("library.sortRecent")}</option><option value="title">{t("library.sortTitle")}</option><option value="author">{t("library.sortAuthor")}</option><option value="added">{t("library.sortAdded")}</option>
        </select></label>}
        {bs.length > 8 && <button type="button" class="icon" aria-label={t(rowsOn ? "library.showCovers" : "library.showRows")} title={t(rowsOn ? "library.showCovers" : "library.showRows")} onClick={flipView}><Icon d={rowsOn ? ICON.covers : ICON.rows} /></button>}
        </div>
      )}
      {Tools && activeShelf && bs.length > 0 && <Tools.ShelfBar name={activeShelf} n={bs.filter(b => shelves.map[b.id]?.includes(activeShelf)).length} shelves={shelves} save={updateShelves} edit={from => setShelving({ name: activeShelf, from })} />}
      {Tools && shelving && <Tools.ShelfSheet {...shelving} shelves={shelves} save={updateShelves} done={name => { setShelving(null); setActiveShelf(name); }} />}
      {!bs.length ? (
        Start ? <Start onAddOwn={add} /> : null
      ) : (
        <>
        {rail && !q && <nav class="rail" aria-label={t("library.jump")}>{[...rail].map(([L, id]) => <button key={L} type="button" onClick={() => document.getElementById("b-" + id)?.scrollIntoView({ block: "start" })}>{L}</button>)}</nav>}
        <div class={`shelf${rowsOn ? " rows" : ""}${rail && !q ? " railed" : ""}`} data-count={list.length}>
          {list.map(b => (
            <div class="book-card-wrap" key={b.id} id={"b-" + b.id}>
              <a class="book-card" href={`${BASE}/book/${b.id}`} onPointerEnter={() => prefetchBook(b.id, b.start)} onPointerDown={() => prefetchBook(b.id, b.start)} onFocus={() => prefetchBook(b.id, b.start)} onClick={e => { e.preventDefault(); prefetchBook(b.id, b.start); go(`/book/${b.id}`); }}>
                <Cover id={b.id} cover={b.cover} title={b.title} author={b.author} />
                <span class="t">{b.title}</span>
                {b.author && <span class="a">{b.author}</span>}
                {kindOf(b) !== "book" && <span class="k"><span class="kind-badge">{kindName(kindOf(b))}</span>{minutes(b, lens) > 0 && <span class="mins"> · {t("library.minutes", { n: minutes(b, lens) })}</span>}</span>}
                {shown(prog[b.id]) > 0 && <span class="prog" role="img" aria-label={t("library.progress", { n: Math.round(shown(prog[b.id]) * 100) })}><i style={{ width: `${shown(prog[b.id]) * 100}%` }} /></span>}
              </a>
              <button type="button" class="card-more" aria-label={t("library.bookActions", { title: b.title })} aria-haspopup="dialog" onClick={e => { setMenu({ b, from: e.currentTarget as HTMLElement }); if (!Menu) void import("./library-menu").then(m => setMenuCode(() => m.ItemMenu)).catch(console.warn); }}><Icon d={ICON.more} size={18} w={2.8} /></button>
            </div>
          ))}
        </div>
        </>
      )}
      {menu && Menu && <Menu b={menu.b} from={menu.from} shelves={shelves} onShelf={name => toggleBookShelf(menu.b.id, name)} onNew={() => setShelving({ name: null, first: menu.b.id, from: menu.from })} onClose={() => setMenu(null)} />}
      {!list.length && q && <p class="muted">{t("library.noMatch", { q })}</p>}
    </section>
  );
}
