// Ideas: every book in one place, as a searchable list (only the rows on screen exist) or as a graph of books, the
// reader's tags and the typed links they keep (full screen, AI suggestions shown as suggested until kept).
import "../core/i18n-more";
import { howMany, kindCounts, kindName, kindNames, kindOf } from "../core/kinds";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { books, go, library, toast, use, BASE, mark } from "./state";
import {
  ideaBooks, search, rows, offsets, visibleRange, latticeGraphOf,
  loadSemanticLinks, saveSemanticLinks,
  NO_TOPIC, ROW_BOOK, ROW_HEAD,
  type BookStat, type GroupBy, type IdeaBook, type LatticeData, type SemanticLink, type SemanticRelation,
} from "../core/ideas";
import type { GraphHandle } from "./graph";
import { t, lang } from "../core/i18n";
import { onDoc, readDoc, saveDoc } from "../core/docs";
import {
  YOURS, allDisciplines, allModels, asTies, disciplineName, ownDisciplineId, ownDisciplines, ownId, ownModels,
  setOwnDisciplines, setOwnModels, tieKey, treeOf,
  type OwnDisciplines, type OwnModels, type Passage, type Tie, type Ties,
} from "../core/tree";

type View = "tree" | "list" | "graph";
const dark = () => document.documentElement.dataset.theme === "dark";
const groupName = (h: string) => h === NO_TOPIC ? t("ideas.noTopic") : h;

const REL_LABELS = {
  supports: "ideas.relSupports",
  contrasts: "ideas.relContrasts",
  applies: "ideas.relApplies",
  analogous: "ideas.relAnalogous",
  derived: "ideas.relDerived",
} as const satisfies Record<SemanticRelation, string>;


export function Ideas() {
  const lib = use(library);
  const [stats, setStats] = useState<Record<string, BookStat> | null>(null);
  const [view, setView] = useState<View>((sessionStorage.getItem("vic:ideas") as View) || "tree");
  const [by, setBy] = useState<GroupBy>((localStorage.getItem("vic:ideasby") as GroupBy) || "topic");
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [q, setQ] = useState("");
  useEffect(() => { books.call("ideas").then(s => { setStats(s); mark("vic:ideas"); }).catch(() => setStats({})); }, [lib.length]);
  useEffect(() => sessionStorage.setItem("vic:ideas", view), [view]);
  useEffect(() => localStorage.setItem("vic:ideasby", by), [by]);
  const all = useMemo(() => ideaBooks(lib, stats ?? {}), [lib, stats]);
  const kinds = useMemo(() => kindCounts(all), [all]);
  // one kind: "Search 45 books, authors and tags"; mixed: "Search 40 books and 5 articles" (the longer phrase leaves
  // no room for the rest on a phone)
  const placeholder = kinds.length > 1 ? t("library.search", { what: howMany(all) }) : t("ideas.search", { what: howMany(all) });
  const filteredByKind = useMemo(() => kindFilter === "all" ? all : all.filter(b => b.kind === kindFilter), [all, kindFilter]);
  const found = useMemo(() => search(filteredByKind, q), [filteredByKind, q]);
  // The Graph always shows every resource together, so a type filter can never strip it down to one lonely node.
  const foundAll = useMemo(() => search(all, q), [all, q]);

  return (
    <section class="page ideas">
      <h1>{t("ideas.title")}</h1>
      <div class="lib-tools">
        <input type="search" placeholder={view === "tree" ? t("tree.search") : placeholder} aria-label={view === "tree" ? t("tree.search") : t("ideas.searchLabel")} value={q} onInput={e => setQ((e.target as HTMLInputElement).value)} />
        {view === "list" && <select aria-label={t("ideas.groupBy")} value={by} onChange={e => setBy((e.target as HTMLSelectElement).value as GroupBy)}>
          <option value="topic">{t("ideas.byTopic")}</option><option value="author">{t("ideas.byAuthor")}</option><option value="title">{t("ideas.byTitle")}</option>
        </select>}
        <div class="seg" role="tablist">
          {(["tree", "list", "graph"] as View[]).map(v => <button key={v} role="tab" aria-selected={view === v} class={`chip ${view === v ? "on" : ""}`} onClick={() => setView(v)}>{v === "tree" ? t("tree.tab") : v === "list" ? t("ideas.list") : t("ideas.graph")}</button>)}
        </div>
      </div>
      {view === "list" && kinds.length > 1 && (
        <div class="row" style="margin:6px 0 10px;gap:6px;flex-wrap:wrap">
          <button type="button" class={`chip small ${kindFilter === "all" ? "on" : ""}`} aria-pressed={kindFilter === "all"} onClick={() => setKindFilter("all")}>{t("library.allBooks")} ({all.length})</button>
          {kinds.map(([k, n]) => (
            <button key={k} type="button" class={`chip small ${kindFilter === k ? "on" : ""}`} aria-pressed={kindFilter === k} onClick={() => setKindFilter(k)}>
              {kindNames(k)} ({n})
            </button>
          ))}
        </div>
      )}
      {!all.length && <p class="muted">{t("ideas.empty")}</p>}
      {all.length > 0 && view === "tree" && <TreeView q={q} />}
      {all.length > 0 && stats && view !== "tree" && (view === "list" ? <VList bs={found} by={by} /> : <GraphView all={all} found={foundAll} q={q} onQuery={setQ} placeholder={placeholder} />)}
      {q && view !== "tree" && !found.length && <p class="muted">{t("ideas.noMatch", { q })}</p>}
    </section>
  );
}

// The tree: disciplines with how many of the reader's passages sit under them, then the models, then the passages
// themselves from every book. Only what the reader has tied (or the AI suggested) appears; the empty tree shows the
// trunk so the reader sees what can grow.
const L = lang === "es" ? "es" : "en";
function TreeView({ q }: { q: string }) {
  const lib = use(library), kinds = useMemo(() => new Map(lib.map(b => [b.id, kindOf(b)])), [lib]);
  const kindAt = (id: string) => kinds.get(id) ?? "book";
  const [ties, setTies] = useState<Ties>(() => {
    setOwnDisciplines(readDoc("mydisciplines"));
    setOwnModels(readDoc("mymodels"));
    return asTies(readDoc("ties"));
  });
  const [myModels, setMyModels] = useState<OwnModels>(() => ownModels());
  const [myDiscs, setMyDiscs] = useState<OwnDisciplines>(() => ownDisciplines());
  const [addMode, setAddMode] = useState<null | "model" | "disc">(null);
  const [newName, setNewName] = useState("");
  const [newLine, setNewLine] = useState("");
  const [newDisc, setNewDisc] = useState("math");
  // ties, custom disciplines and custom models changed on another device: rebuild from all three
  useEffect(() => onDoc(k => {
    if (k === "mydisciplines") { setOwnDisciplines(readDoc("mydisciplines")); setMyDiscs({ ...ownDisciplines() }); }
    if (k === "mymodels") { setOwnModels(readDoc("mymodels")); setMyModels({ ...ownModels() }); }
    if (k === "ties" || k === "mymodels" || k === "mydisciplines") setTies(asTies(readDoc("ties")));
  }), []);
  const [ps, setPs] = useState<Passage[] | null>(null);
  useEffect(() => { books.call("wiserSource").then(s => setPs(s.items)).catch(() => setPs([])); }, []);
  const [open, setOpen] = useState<string | null>(null);
  const [ai, setAi] = useState<[number, number] | null>(null);
  const discs = useMemo(() => allDisciplines(L), [myDiscs]);
  const everyModel = useMemo(() => allModels(L), [myModels, myDiscs]);
  const tree = useMemo(() => {
    const all = ps ? treeOf(ties, ps, L) : [], f = q.trim().toLowerCase();
    if (!f) return all;
    const hit = (p: Passage) => `${p.text} ${p.note} ${p.title}`.toLowerCase().includes(f);
    return all.map(d => ({ ...d, models: d.models.filter(m => `${m.name} ${m.line}`.toLowerCase().includes(f) || m.kept.some(hit) || m.suggested.some(hit)) })).filter(d => d.models.length);
  }, [ties, ps, q, myModels, myDiscs]);
  const save = (next: Ties) => { const prev = ties; setTies(next); saveDoc("ties", next, prev).catch(() => toast(t("reader.saveFailed"))); };
  const set = (mark: string, model: string, v: Tie) => save({ ...ties, [tieKey(mark, model)]: v });
  const submitNew = (e: Event) => {
    e.preventDefault();
    const name = newName.trim().slice(0, 60);
    if (!name) return;
    if (addMode === "disc") {
      const id = ownDisciplineId(name), prev = myDiscs, next = { ...prev, [id]: { name } };
      setOwnDisciplines(next); setMyDiscs(next); setNewDisc(id);
      saveDoc("mydisciplines", next, prev).catch(() => toast(t("reader.saveFailed")));
    } else if (addMode === "model") {
      const id = ownId(name), prev = myModels, line = newLine.trim().slice(0, 160);
      const next = { ...prev, [id]: { name, ...(line ? { line } : {}), d: newDisc } };
      setOwnModels(next); setMyModels(next);
      saveDoc("mymodels", next, prev).catch(() => toast(t("reader.saveFailed")));
    }
    setNewName(""); setNewLine(""); setAddMode(null);
  };
  async function suggest() {
    const { activeRoute } = await import("../ai/providers"), r = activeRoute();
    if (!r) { toast(t("ideas.aiNeedKey")); return; }
    const x = await import("../ai/ties"), todo = x.untied(ps ?? [], ties);
    if (!todo.length) { toast(t("tree.nothingNew")); return; }
    setAi([0, todo.length]);
    try {
      const added = await x.suggestTies(r.route, r.key, todo, L, (n, of) => setAi([n, of]));
      // merged onto what is stored now (another device may have tied passages meanwhile), and saved as the difference
      const now = asTies(readDoc("ties")), next = { ...added, ...now };
      setTies(next); await saveDoc("ties", next, now).catch(() => toast(t("reader.saveFailed")));
      toast(t("tree.suggested", { n: Object.keys(added).length }));
    } catch (e) { toast(e instanceof Error && e.message ? e.message : t("ideas.aiFailed"), { ms: 6000 }); }
    finally { setAi(null); }
  }
  if (ps === null) return <p class="muted">{t("ideas.graphLaying")}</p>;
  const leaf = (p: Passage & { why?: string }, model: string, suggested: boolean) => (
    <div key={p.id} class={`leaf ${suggested ? "sug" : ""}`}>
      <blockquote>{p.text.length > 240 ? p.text.slice(0, 239) + "…" : p.text}</blockquote>
      <div class="row small">
        {kindAt(p.book) !== "book" && <span class="kind-badge">{kindName(kindAt(p.book))}</span>}
        <a href={`${BASE}/book/${p.book}`} onClick={e => { e.preventDefault(); go(p.at ? `/book/${p.book}?s=${p.at.s}&b=${p.at.b}` : `/book/${p.book}`); }}>{p.title}</a>
        {suggested && <><span class="badge-ai">{t("ideas.aiSuggested")}</span>{p.why && <span class="muted">{p.why}</span>}
          <button type="button" class="btn small" onClick={() => set(p.id, model, { s: "kept", by: "ai", why: p.why })}>{t("ideas.accept")}</button>
          <button type="button" class="chip small" onClick={() => set(p.id, model, { s: "rejected", by: "ai" })}>{t("ideas.dismiss")}</button></>}
      </div>
    </div>
  );
  const catalogDiscs = useMemo(() => {
    const list = [...discs];
    if (everyModel.some(m => m.d === YOURS)) list.push({ id: YOURS, name: disciplineName(YOURS, L) });
    return list;
  }, [discs, everyModel]);
  return (
    <div class="tree">
      <div class="row small" style="gap:8px;margin-bottom:10px;flex-wrap:wrap">
        <button type="button" class={`chip small ${addMode === "model" ? "on" : ""}`} onClick={() => setAddMode(addMode === "model" ? null : "model")}>{t("tree.addModel")}</button>
        <button type="button" class={`chip small ${addMode === "disc" ? "on" : ""}`} onClick={() => setAddMode(addMode === "disc" ? null : "disc")}>{t("tree.addDiscipline")}</button>
        {(ps?.length ?? 0) >= 3 && <button type="button" class="chip small" disabled={!!ai} onClick={() => void suggest()}>{ai ? t("tree.suggesting", { n: ai[0], of: ai[1] }) : t("tree.suggest")}</button>}
      </div>
      {addMode && (
        <form class="row small" style="gap:8px;margin-bottom:12px;flex-wrap:wrap" onSubmit={submitNew}>
          <input type="text" required placeholder={addMode === "disc" ? t("tree.disciplineName") : t("tree.modelName")} value={newName} onInput={e => setNewName((e.target as HTMLInputElement).value)} />
          {addMode === "model" && (
            <>
              <input type="text" placeholder={t("tree.modelLine")} value={newLine} onInput={e => setNewLine((e.target as HTMLInputElement).value)} />
              <select aria-label={t("tree.discipline")} value={newDisc} onChange={e => setNewDisc((e.target as HTMLSelectElement).value)}>
                {discs.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                <option value={YOURS}>{disciplineName(YOURS, L)}</option>
              </select>
            </>
          )}
          <button type="submit" class="btn small">{t("tree.add")}</button>
        </form>
      )}
      {!tree.length ? (
        <div class="tree-empty">
          <p class="muted">{t("tree.empty")}</p>
          {/* the trunk before any leaf: each discipline opens on its models and what each one means */}
          <p class="small"><b>{t("tree.catalog", { n: everyModel.length })}</b></p>
          {catalogDiscs.map(d => {
            const f = q.trim().toLowerCase();
            const ms = everyModel.filter(m => m.d === d.id).filter(m => !f || `${m.name} ${m.line} ${d.name}`.toLowerCase().includes(f));
            if (!ms.length && !d.custom) return null;
            return (
              <details key={d.id} class="tcat" open={!!f || !!d.custom}>
                <summary><b>{d.name}</b><span class="m">{ms.length}</span></summary>
                {ms.map(x => <p key={x.id} class="small tcatrow"><b>{x.name}</b> {x.line && <span class="muted">{x.line}</span>}</p>)}
              </details>
            );
          })}
        </div>
      ) : tree.map(d => (
        <details key={d.id} open={tree.length <= 2 || !!q}>
          <summary><b>{d.name}</b><span class="m">{d.count}</span></summary>
          {d.models.map(m => (
            <div key={m.id} class="tmodel">
              <button type="button" class="tmrow" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}>
                <span>{m.name}</span><span class="m">{m.kept.length}{m.suggested.length ? ` · ${t("tree.toReview", { n: m.suggested.length })}` : ""}</span>
              </button>
              {open === m.id && <div class="tmbody"><p class="muted small">{m.line}</p>{m.kept.map(p => leaf(p, m.id, false))}{m.suggested.map(p => leaf(p, m.id, true))}
                {new Set(m.kept.map(p => p.book)).size >= 2 && <Tensions model={m} />}</div>}
            </div>
          ))}
        </details>
      ))}
    </div>
  );
}

// Where the reader's passages under one model disagree: asked of the AI on request (its passages only, never titles
// alone), shown as pairs with what each side holds; "none disagree" is an answer too.
function Tensions({ model }: { model: { name: string; line: string; kept: Passage[] } }) {
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [pairs, setPairs] = useState<{ a: Passage; b: Passage; why: string }[]>([]);
  async function ask() {
    const { activeRoute } = await import("../ai/providers"), r = activeRoute();
    if (!r) { toast(t("ideas.aiNeedKey")); return; }
    setState("busy");
    try {
      const x = await import("../ai/ties"), byId = new Map(model.kept.map(p => [p.id, p]));
      const found = await x.findTensions(r.route, r.key, model, model.kept, L);
      setPairs(found.map(f => ({ a: byId.get(f.a)!, b: byId.get(f.b)!, why: f.why })));
      setState("done");
    } catch (e) { setState("idle"); toast(e instanceof Error && e.message ? e.message : t("ideas.aiFailed"), { ms: 6000 }); }
  }
  const quote = (p: Passage) => <blockquote>{p.text.length > 160 ? p.text.slice(0, 159) + "…" : p.text}<span class="muted small"> · {p.title}</span></blockquote>;
  if (state !== "done") return <p><button type="button" class="chip small" disabled={state === "busy"} onClick={() => void ask()}>{state === "busy" ? t("tree.comparing") : t("tree.disagree")}</button></p>;
  return (
    <div class="tensions">
      {pairs.length ? pairs.map((x, i) => <div key={i} class="tension">{quote(x.a)}{quote(x.b)}<p class="small"><b>{t("tree.tension")}</b> {x.why}</p></div>)
        : <p class="muted small">{t("tree.noTension")}</p>}
    </div>
  );
}

// A long list as a window: rows are placed by their offset, and only the ones crossing the screen are made.
function VList({ bs, by }: { bs: IdeaBook[]; by: GroupBy }) {
  const box = useRef<HTMLDivElement>(null);
  const rs = useMemo(() => rows(bs, by), [bs, by]);
  const { top, total } = useMemo(() => offsets(rs), [rs]);
  const [range, setRange] = useState<[number, number]>([0, 30]);
  useEffect(() => {
    let raf = 0;
    const calc = () => {
      raf = 0; const el = box.current; if (!el) return;
      const y = -el.getBoundingClientRect().top;
      const r = visibleRange(top, y, y + innerHeight);
      setRange(p => p[0] === r[0] && p[1] === r[1] ? p : r);
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(calc); };
    calc();
    addEventListener("scroll", on, { passive: true }); addEventListener("resize", on);
    return () => { removeEventListener("scroll", on); removeEventListener("resize", on); cancelAnimationFrame(raf); };
  }, [top]);
  return (
    <div class="vlist" ref={box} style={{ height: total + "px" }} data-rows={rs.length}>
      {rs.slice(range[0], range[1]).map((r, k) => {
        const i = range[0] + k, style = { top: top[i] + "px", height: ("head" in r ? ROW_HEAD : ROW_BOOK) + "px" };
        return "head" in r
          ? <div key={"h" + r.head} class="vrow head" style={style}>{groupName(r.head)}<span class="m">{r.n}</span></div>
          : <a key={r.book.id} class="vrow" style={style} href={`${BASE}/book/${r.book.id}`} onClick={e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(`/book/${r.book.id}`); }}>
              <span class="tx"><span class="t">{r.book.title}</span><span class="a">{r.book.kind !== "book" && <span class="kind-badge">{kindName(r.book.kind)}</span>}{r.book.author}{r.book.tags.length ? " · " + r.book.tags.slice(0, 3).join(", ") : ""}</span></span>
              {r.book.marks > 0 && <span class="m">{t("ideas.markCount", { n: r.book.marks })}</span>}
            </a>;
      })}
    </div>
  );
}

function GraphView({ all, found, q, onQuery, placeholder }: { all: IdeaBook[]; found: IdeaBook[]; q: string; onQuery: (v: string) => void; placeholder: string }) {
  const el = useRef<HTMLDivElement>(null);
  const h = useRef<GraphHandle | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [pick, setPick] = useState<string | null>(null);
  const [cl, setCl] = useState<number | null>(null);
  const [links, setLinks] = useState<SemanticLink[]>(() => loadSemanticLinks());
  const [aiBusy, setAiBusy] = useState(false);

  const savedLinks = useRef(links);
  useEffect(() => {
    const prev = savedLinks.current; savedLinks.current = links;
    if (prev !== links) saveSemanticLinks(links, prev).catch(() => toast(t("reader.saveFailed")));
  }, [links]);
  // links kept on another device, synced while this view is open
  useEffect(() => onDoc(k => { if (k === "links") { const l = loadSemanticLinks(); savedLinks.current = l; setLinks(l); } }), []);

  const latticeData: LatticeData = useMemo(() => latticeGraphOf(all, links), [all, links]);
  const byId = useMemo(() => new Map(all.map(b => [b.id, b])), [all]);
  const latticeById = useMemo(() => new Map(latticeData.nodes.map(n => [n.id, n])), [latticeData]);

  const sig = useMemo(
    () => `${all.map(b => `${b.id}:${b.marks}:${b.tags.join("|")}`).join(",")}:${links.map(l => `${l.id}:${l.status}`).join(",")}`,
    [all, links],
  );
  const cur = useRef({ latticeData });
  cur.current = { latticeData };

  useEffect(() => {
    let dead = false; setState("loading"); setPick(null); setCl(null);
    import("./graph").then(m => m.drawLatticeGraph(el.current!, cur.current.latticeData, { pick: setPick }, dark())).then(x => {
      if (dead) { x.destroy(); return; }
      h.current = x; el.current!.dataset.layoutMs = String(Math.round(x.ms.layout)); setState("ready"); mark("vic:graph");
    }).catch(e => { console.warn("graph", e); if (!dead) setState("failed"); });
    return () => { dead = true; h.current?.destroy(); h.current = null; };
  }, [sig]);

  // 0 resets the view. Ignored while typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tg = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || (tg && (tg.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName)))) return;
      if (e.key === "0") h.current?.resetView();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  // Resize WebGL canvas cleanly when toggling expanded full-screen mode, lock body scroll,
  // and let hardware/browser Back or Escape exit full-screen without leaving Ideas.
  const closeExpanded = () => {
    if (history.state?.vicGraphFs) history.back();
    else setExpanded(false);
  };
  useEffect(() => {
    const raf1 = requestAnimationFrame(() => h.current?.resize());
    const raf2 = window.setTimeout(() => h.current?.resize(), 120);
    const onResize = () => h.current?.resize();
    if (expanded) {
      document.body.style.overflow = "hidden";
      if (!history.state?.vicGraphFs) history.pushState({ ...(history.state || {}), vicGraphFs: true }, "", location.href);
      const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeExpanded(); };
      const onPop = () => setExpanded(false);
      addEventListener("keydown", onKey);
      addEventListener("popstate", onPop);
      addEventListener("resize", onResize);
      addEventListener("orientationchange", onResize);
      return () => {
        cancelAnimationFrame(raf1); clearTimeout(raf2);
        document.body.style.overflow = "";
        removeEventListener("keydown", onKey);
        removeEventListener("popstate", onPop);
        removeEventListener("resize", onResize);
        removeEventListener("orientationchange", onResize);
      };
    }
    return () => { cancelAnimationFrame(raf1); clearTimeout(raf2); };
  }, [expanded]);

  // Filter visible/bright nodes by search query and chosen cluster
  useEffect(() => {
    const handle = h.current;
    if (state !== "ready" || !handle) return;
    const ids = new Set<string>();
    const hasFilter = !!q.trim() || cl !== null;
    if (!hasFilter) { handle.show(null); return; }
    const foundIds = new Set(found.map(b => b.id));
    for (const node of latticeData.nodes) {
      if (cl !== null && node.cluster !== cl) continue;
      if (node.kind === "book") {
        if (foundIds.has(node.id)) ids.add(node.id);
      } else {
        const hit = !q.trim() || node.label.toLowerCase().includes(q.trim().toLowerCase()) || (node.books || []).some(id => foundIds.has(id));
        if (hit) {
          ids.add(node.id);
          for (const bid of node.books || []) if (foundIds.has(bid)) ids.add(bid);
        }
      }
    }
    handle.show(ids);
  }, [state, found, q, cl, latticeData]);

  async function suggestLinksWithAI() {
    if (aiBusy || all.length < 2) return;
    setAiBusy(true);
    try {
      const { activeRoute, stream } = await import("../ai/providers");
      const r = activeRoute();
      if (!r) { toast(t("ideas.aiNeedKey")); return; }
      const sample = all.slice(0, 24).map(b => ({ id: b.id, kind: b.kind, title: b.title, author: b.author, tags: b.tags.slice(0, 4) }));
      const sys = [
        "You build a cross-disciplinary Lattice of Mental Models from a reader's library.",
        "Propose 3 to 6 high-signal conceptual links between DIFFERENT items in the provided list. An item is what the reader read: a book, an article, a PDF, a video's or a podcast episode's transcript, or a post (its kind says which); each has an id, kind, title, author and the reader's tags.",
        "A good link names one specific idea both items share or fight over (a mechanism, a principle, a method), so the reader learns something by reading them together. Skip links that are only about the same broad subject or genre; fewer strong links beat many weak ones.",
        "Use only items from the list and only their exact ids. Do not claim what an item says unless it is widely known about it.",
        'Each link must use one relation from: "supports", "contrasts", "applies", "analogous", "derived".',
        "Give a concrete, plain 1-sentence reason naming the shared mental model. No em dashes.",
        'Return ONLY JSON: {"links":[{"from":"itemId","to":"itemId","relation":"supports","reason":"..."}]}',
      ].join("\n");
      const res = await stream(r.route, r.key, [
        { role: "system", content: sys },
        { role: "user", content: JSON.stringify(sample) },
      ], { maxTokens: 900, json: true });
      const m = res.text.match(/\{[\s\S]*\}/);
      if (!m) throw new Error("No JSON");
      const parsed = JSON.parse(m[0]) as { links?: { from?: string; to?: string; relation?: string; reason?: string }[] };
      const validIds = new Set(all.map(b => b.id));
      const byTitle = new Map(all.map(b => [b.title.trim().toLowerCase(), b.id]));
      const resolveId = (v?: string) => {
        if (!v) return null;
        if (validIds.has(v)) return v;
        return byTitle.get(v.trim().toLowerCase()) ?? null;
      };
      const validRels = new Set<SemanticRelation>(["supports", "contrasts", "applies", "analogous", "derived"]);
      const added: SemanticLink[] = [];
      for (const x of parsed.links || []) {
        const fromId = resolveId(x.from), toId = resolveId(x.to);
        if (!fromId || !toId || fromId === toId) continue;
        const rel = (validRels.has(x.relation as SemanticRelation) ? x.relation : "analogous") as SemanticRelation;
        const id = `${fromId}:${toId}:${rel}`;
        if (links.some(l => l.id === id) || added.some(l => l.id === id)) continue;
        added.push({ id, from: fromId, to: toId, relation: rel, reason: String(x.reason || "").trim(), source: "ai", status: "suggested" });
      }
      if (added.length) {
        setLinks(prev => [...added, ...prev]);
        toast(t("ideas.aiAdded", { n: added.length }));
      } else {
        toast(t("ideas.aiNone"));
      }
    } catch (e) {
      const msg = e instanceof Error && e.message ? e.message : t("ideas.aiFailed");
      toast(msg, { ms: 6000 });
    } finally {
      setAiBusy(false);
    }
  }

  const acceptLink = (id: string) => setLinks(prev => prev.map(l => l.id === id ? { ...l, status: "accepted" } : l));
  const removeLink = (id: string) => setLinks(prev => prev.filter(l => l.id !== id));

  const clusters = latticeData.clusters;
  const selBook = pick ? byId.get(pick) ?? null : null;
  const selNode = pick ? latticeById.get(pick) ?? null : null;
  const selLinks = selBook ? links.filter(l => l.from === selBook.id || l.to === selBook.id) : [];
  const pendingSuggestions = links.filter(l => l.status === "suggested");

  return (
    <>
      <div class="graph-toolbar">
        <div class="row" style="gap:6px">
          {all.length >= 2 && (
            <button type="button" class="chip small" disabled={aiBusy} onClick={() => void suggestLinksWithAI()}>
              {aiBusy ? t("ideas.aiWorking") : t("ideas.aiSuggest")}
            </button>
          )}
          <button type="button" class="chip small" aria-pressed={expanded} onClick={() => setExpanded(true)}>⤢ {t("ideas.expandGraph")}</button>
        </div>
      </div>

      <div class="legend" aria-label={t("ideas.groupsLabel")}>
        {clusters.slice(0, 10).map((c, i) => (
          <button key={i} class={`chip ${cl === i ? "on" : ""}`} onClick={() => setCl(cl === i ? null : i)}>
            <i style={{ background: legendColor(i) }} />{groupName(c.name)} <small>{c.size}</small>
          </button>
        ))}
      </div>

      <div class={`graphbox ${expanded ? "expanded" : ""}`} role={expanded ? "dialog" : undefined} aria-modal={expanded ? true : undefined} aria-label={expanded ? t("ideas.graph") : undefined}>
        <div class="sg" ref={el} role="img" aria-label={t("ideas.graphLabel", { what: howMany(all) })} />
        {state !== "ready" && <div class="wait">{state === "failed" ? t("ideas.graphFailed") : t("ideas.graphLaying")}</div>}

        {expanded && (
          <div class="graph-fs-bar">
            <input type="search" placeholder={placeholder} aria-label={t("ideas.searchLabel")} value={q} onInput={e => onQuery((e.target as HTMLInputElement).value)} />
            <button type="button" class="iconbtn" aria-label={t("ideas.closeGraph")} onClick={closeExpanded}>✕</button>
          </div>
        )}

        <div class="graph-controls" aria-label={t("ideas.graphControls")}>
          <button type="button" class="gctl" title={t("ideas.zoomIn")} aria-label={t("ideas.zoomIn")} onClick={() => h.current?.zoomIn()}>+</button>
          <button type="button" class="gctl" title={t("ideas.zoomOut")} aria-label={t("ideas.zoomOut")} onClick={() => h.current?.zoomOut()}>−</button>
          <button type="button" class="gctl" title={t("ideas.resetView")} aria-label={t("ideas.resetView")} onClick={() => h.current?.resetView()}>⌖</button>
          {!expanded && <button type="button" class="gctl" title={t("ideas.expandGraph")} aria-label={t("ideas.expandGraph")} onClick={() => setExpanded(true)}>⤢</button>}
        </div>

        {expanded && (selBook || selNode) && (
          <div class="graph-fs-inspector">
            <NodeInspector selBook={selBook} selNode={selNode} selLinks={selLinks} byId={byId} onAccept={acceptLink} onRemove={removeLink} onFocusNode={nid => { setPick(nid); h.current?.select(nid); h.current?.zoomTo(nid); }} onClose={() => { setPick(null); h.current?.select(null); }} />
          </div>
        )}
      </div>

      {!expanded && (selBook || selNode) && (
        <NodeInspector selBook={selBook} selNode={selNode} selLinks={selLinks} byId={byId} onAccept={acceptLink} onRemove={removeLink} onFocusNode={nid => { setPick(nid); h.current?.select(nid); h.current?.zoomTo(nid); }} />
      )}

      {!expanded && pendingSuggestions.length > 0 && (
        <div class="lattice-pending">
          <p class="small"><b>{t("ideas.pendingTitle", { n: pendingSuggestions.length })}</b></p>
          {pendingSuggestions.slice(0, 6).map(l => {
            const a = byId.get(l.from), b = byId.get(l.to);
            if (!a || !b) return null;
            return (
              <div key={l.id} class="lattice-link-row">
                <div class="tx">
                  <span class="badge-ai">{t("ideas.aiSuggested")}</span>{" "}
                  <b>{a.title}</b> <span class="rel-pill">{t(REL_LABELS[l.relation])}</span> <b>{b.title}</b>
                  {l.reason && <p class="muted small" style="margin:2px 0 0">{l.reason}</p>}
                </div>
                <div class="row" style="gap:6px">
                  <button type="button" class="btn small" onClick={() => acceptLink(l.id)}>{t("ideas.accept")}</button>
                  <button type="button" class="chip small" onClick={() => removeLink(l.id)}>{t("ideas.dismiss")}</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <p class="muted hint">{t("ideas.latticeHint")}</p>
    </>
  );
}

function NodeInspector({
  selBook, selNode, selLinks, byId, onAccept, onRemove, onFocusNode, onClose,
}: {
  selBook: IdeaBook | null;
  selNode: LatticeData["nodes"][number] | null;
  selLinks: SemanticLink[];
  byId: Map<string, IdeaBook>;
  onAccept: (id: string) => void;
  onRemove: (id: string) => void;
  onFocusNode?: (nodeId: string) => void;
  onClose?: () => void;
}) {
  if (selBook) {
    return (
      <div class="pick">
        <div class="pick-body">
          <b>{selBook.title}</b>
          <span class="muted">{selBook.kind !== "book" ? `${kindName(selBook.kind)} · ` : ""}{selBook.author}{selBook.tags.length ? ` · ${selBook.tags.slice(0, 4).join(", ")}` : ""}</span>
          {selLinks.length > 0 && (
            <div class="pick-links">
              {selLinks.slice(0, 4).map(l => {
                const other = byId.get(l.from === selBook.id ? l.to : l.from);
                if (!other) return null;
                return (
                  <div key={l.id} class="small">
                    <span class={l.status === "accepted" ? "badge-ok" : "badge-ai"}>
                      {l.status === "accepted" ? t("ideas.verified") : t("ideas.aiSuggested")}
                    </span>{" "}
                    <span class="rel-pill">{t(REL_LABELS[l.relation])}</span>{" "}
                    {onFocusNode
                      ? <button type="button" class="link small" onClick={() => onFocusNode(other.id)}><b>{other.title}</b></button>
                      : <b>{other.title}</b>}
                    {l.reason ? ` - ${l.reason}` : ""}
                    {l.status === "suggested" && (
                      <>{" "}<button type="button" class="link small" onClick={() => onAccept(l.id)}>{t("ideas.accept")}</button>{" · "}<button type="button" class="link small" onClick={() => onRemove(l.id)}>{t("ideas.dismiss")}</button></>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div class="row" style="gap:6px">
          <a class="btn small" href={`${BASE}/book/${selBook.id}`} onClick={e => { e.preventDefault(); go(`/book/${selBook.id}`); }}>{t("ideas.open")}</a>
          {onClose && <button type="button" class="chip small" onClick={onClose}>✕</button>}
        </div>
      </div>
    );
  }
  if (selNode && selNode.kind === "model") {
    const linked = (selNode.books || []).map(id => byId.get(id)).filter((x): x is IdeaBook => !!x);
    return (
      <div class="pick">
        <div class="pick-body">
          <b>{selNode.label}</b> <span class="muted">· {t("ideas.sharedTag")} ({linked.length})</span>
          <div class="pick-chips">
            {linked.slice(0, 8).map(b => (
              <span key={b.id} class="row" style="gap:4px">
                {onFocusNode && <button type="button" class="chip small" onClick={() => onFocusNode(b.id)}>{b.title}</button>}
                <a class="link small" href={`${BASE}/book/${b.id}`} onClick={e => { e.preventDefault(); go(`/book/${b.id}`); }}>{t("ideas.open")}</a>
              </span>
            ))}
          </div>
        </div>
        {onClose && <button type="button" class="chip small" onClick={onClose}>✕</button>}
      </div>
    );
  }
  return null;
}

const legendColor = (i: number) => `hsl(${(i * 137.508) % 360} 62% ${dark() ? 62 : 45}%)`;
