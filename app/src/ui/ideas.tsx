// Ideas: every book in one place, as a searchable list (only the rows on screen exist) or as an interactive
// Knowledge Graph & Lattice of Mental Models (with full-screen canvas, typed semantic links, and AI suggestions).
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { books, go, library, toast, use, BASE, mark } from "./state";
import {
  ideaBooks, search, rows, offsets, visibleRange, graphOf, latticeGraphOf, DENSITIES, type Density,
  loadSemanticLinks, saveSemanticLinks,
  NO_TOPIC, ROW_BOOK, ROW_HEAD,
  type BookStat, type GroupBy, type IdeaBook, type GraphData, type LatticeData, type SemanticLink, type SemanticRelation,
} from "../core/ideas";
import type { GraphHandle } from "./graph";
import { t } from "../core/i18n";

type View = "list" | "graph";
type GraphMode = "lattice" | "books";
const dark = () => document.documentElement.dataset.theme === "dark";
const groupName = (h: string) => h === NO_TOPIC ? t("ideas.noTopic") : h;

const REL_LABELS = {
  supports: "ideas.relSupports",
  contrasts: "ideas.relContrasts",
  applies: "ideas.relApplies",
  analogous: "ideas.relAnalogous",
  derived: "ideas.relDerived",
} as const satisfies Record<SemanticRelation, string>;

const KIND_BADGE: Record<string, string> = {
  book: "Book",
  pdf: "PDF",
  article: "Article",
  video: "Video",
  podcast: "Podcast",
  post: "Post",
};

export function Ideas() {
  const lib = use(library);
  const [stats, setStats] = useState<Record<string, BookStat> | null>(null);
  const [view, setView] = useState<View>((sessionStorage.getItem("vic:ideas") as View) || "list");
  const [by, setBy] = useState<GroupBy>((localStorage.getItem("vic:ideasby") as GroupBy) || "topic");
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [q, setQ] = useState("");
  useEffect(() => { books.call<Record<string, BookStat>>("ideas").then(s => { setStats(s); mark("vic:ideas"); }).catch(() => setStats({})); }, [lib.length]);
  useEffect(() => sessionStorage.setItem("vic:ideas", view), [view]);
  useEffect(() => localStorage.setItem("vic:ideasby", by), [by]);
  const all = useMemo(() => ideaBooks(lib, stats ?? {}), [lib, stats]);
  const kindsPresent = useMemo(() => [...new Set(all.map(b => b.kind))], [all]);
  const filteredByKind = useMemo(() => kindFilter === "all" ? all : all.filter(b => b.kind === kindFilter), [all, kindFilter]);
  const found = useMemo(() => search(filteredByKind, q), [filteredByKind, q]);
  // The Graph always shows every resource together, so a type filter can never strip it down to one lonely node.
  const foundAll = useMemo(() => search(all, q), [all, q]);

  return (
    <section class="page ideas">
      <h1>{t("ideas.title")}</h1>
      <div class="lib-tools">
        <input type="search" placeholder={t("ideas.search", { n: all.length })} aria-label={t("ideas.searchLabel")} value={q} onInput={e => setQ((e.target as HTMLInputElement).value)} />
        {view === "list" && <select aria-label={t("ideas.groupBy")} value={by} onChange={e => setBy((e.target as HTMLSelectElement).value as GroupBy)}>
          <option value="topic">{t("ideas.byTopic")}</option><option value="author">{t("ideas.byAuthor")}</option><option value="title">{t("ideas.byTitle")}</option>
        </select>}
        <div class="seg" role="tablist">
          {(["list", "graph"] as View[]).map(v => <button key={v} role="tab" aria-selected={view === v} class={`chip ${view === v ? "on" : ""}`} onClick={() => setView(v)}>{v === "list" ? t("ideas.list") : t("ideas.graph")}</button>)}
        </div>
      </div>
      {view === "list" && kindsPresent.length > 1 && (
        <div class="row" style="margin:6px 0 10px;gap:6px;flex-wrap:wrap">
          <button type="button" class={`chip small ${kindFilter === "all" ? "on" : ""}`} onClick={() => setKindFilter("all")}>All ({all.length})</button>
          {kindsPresent.map(k => (
            <button key={k} type="button" class={`chip small ${kindFilter === k ? "on" : ""}`} onClick={() => setKindFilter(k)}>
              {KIND_BADGE[k] || k} ({all.filter(b => b.kind === k).length})
            </button>
          ))}
        </div>
      )}
      {!all.length && <p class="muted">{t("ideas.empty")}</p>}
      {all.length > 0 && stats && (view === "list" ? <VList bs={found} by={by} /> : <GraphView all={all} found={foundAll} q={q} onQuery={setQ} />)}
      {q && !found.length && <p class="muted">{t("ideas.noMatch", { q })}</p>}
    </section>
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
              <span class="tx"><span class="t">{r.book.title}</span><span class="a">{r.book.author}{r.book.tags.length ? " · " + r.book.tags.slice(0, 3).join(", ") : ""}</span></span>
              {r.book.marks > 0 && <span class="m">{t("ideas.markCount", { n: r.book.marks })}</span>}
            </a>;
      })}
    </div>
  );
}

function GraphView({ all, found, q, onQuery }: { all: IdeaBook[]; found: IdeaBook[]; q: string; onQuery: (v: string) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const h = useRef<GraphHandle | null>(null);
  const [mode, setMode] = useState<GraphMode>(() => (sessionStorage.getItem("vic:graphmode") as GraphMode) || "lattice");
  const [expanded, setExpanded] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [pick, setPick] = useState<string | null>(null);
  const [cl, setCl] = useState<number | null>(null);
  const [links, setLinks] = useState<SemanticLink[]>(() => loadSemanticLinks());
  const [aiBusy, setAiBusy] = useState(false);
  const [angle, setAngle] = useState(0);
  const [rotateOn, setRotateOn] = useState(false);
  const [density, setDensity] = useState<Density>(() => { const v = sessionStorage.getItem("vic:graphdensity"); return DENSITIES.includes(v as Density) ? v as Density : "all"; });

  useEffect(() => sessionStorage.setItem("vic:graphmode", mode), [mode]);
  useEffect(() => saveSemanticLinks(links), [links]);
  useEffect(() => sessionStorage.setItem("vic:graphdensity", density), [density]);

  const bookData: GraphData = useMemo(() => graphOf(all, density), [all, density]);
  const latticeData: LatticeData = useMemo(() => latticeGraphOf(all, links, density), [all, links, density]);
  const byId = useMemo(() => new Map(all.map(b => [b.id, b])), [all]);
  const latticeById = useMemo(() => new Map(latticeData.nodes.map(n => [n.id, n])), [latticeData]);

  const sig = useMemo(
    () => `${mode}:${density}:${all.map(b => `${b.id}:${b.marks}:${b.tags.join("|")}`).join(",")}:${links.map(l => `${l.id}:${l.status}`).join(",")}`,
    [mode, density, all, links],
  );
  const cur = useRef({ all, bookData, latticeData, mode });
  cur.current = { all, bookData, latticeData, mode };

  useEffect(() => {
    let dead = false; setState("loading"); setPick(null); setCl(null);
    import("./graph").then(m =>
      cur.current.mode === "lattice"
        ? m.drawLatticeGraph(el.current!, cur.current.latticeData, { pick: setPick }, dark())
        : m.drawGraph(el.current!, cur.current.all, cur.current.bookData, { pick: setPick }, dark()),
    ).then(x => {
      if (dead) { x.destroy(); return; }
      h.current = x; x.setRotateMode(rotateOnRef.current); setAngle(0); unAngle.current = x.onAngle(setAngle); el.current!.dataset.layoutMs = String(Math.round(x.ms.layout)); setState("ready"); mark("vic:graph");
    }).catch(e => { console.warn("graph", e); if (!dead) setState("failed"); });
    return () => { dead = true; unAngle.current?.(); unAngle.current = null; h.current?.destroy(); h.current = null; };
  }, [sig]);

  // Rotate mode and keys: [ and ] turn the graph, 0 resets the view. Ignored while typing.
  const unAngle = useRef<(() => void) | null>(null);
  const rotateOnRef = useRef(false);
  rotateOnRef.current = rotateOn;
  useEffect(() => { h.current?.setRotateMode(rotateOn); }, [rotateOn, state]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tg = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || (tg && (tg.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName)))) return;
      if (e.key === "[") h.current?.rotate(-Math.PI / 12);
      else if (e.key === "]") h.current?.rotate(Math.PI / 12);
      else if (e.key === "0") h.current?.resetView();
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
    if (mode === "books") {
      const ids = new Set<string>();
      const inCl = cl === null ? null : new Set(bookData.ids.filter((_, i) => bookData.cluster[i] === cl));
      if (!q.trim() && !inCl) { handle.show(null); return; }
      for (const b of found) if (!inCl || inCl.has(b.id)) ids.add(b.id);
      handle.show(ids);
      return;
    }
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
  }, [state, found, q, cl, mode, bookData, latticeData]);

  async function suggestLinksWithAI() {
    if (aiBusy || all.length < 2) return;
    setAiBusy(true);
    try {
      const { activeRoute, stream } = await import("../ai/providers");
      const r = activeRoute();
      if (!r) { toast(t("ideas.aiNeedKey")); return; }
      const sample = all.slice(0, 24).map(b => ({ id: b.id, title: b.title, author: b.author, tags: b.tags.slice(0, 4) }));
      const sys = [
        "You build a cross-disciplinary Lattice of Mental Models from a reader's library.",
        "Propose 3 to 6 high-signal conceptual links between DIFFERENT books in the provided list (each item has an id, title, author and the reader's tags).",
        "A good link names one specific idea both books share or fight over (a mechanism, a principle, a method), so the reader learns something by reading them together. Skip links that are only about the same broad subject or genre; fewer strong links beat many weak ones.",
        "Use only books from the list and only their exact ids. Do not claim what a book says unless it is widely known about that book.",
        'Each link must use one relation from: "supports", "contrasts", "applies", "analogous", "derived".',
        "Give a concrete, plain 1-sentence reason naming the shared mental model. No em dashes.",
        'Return ONLY JSON: {"links":[{"from":"bookId","to":"bookId","relation":"supports","reason":"..."}]}',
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
        setMode("lattice");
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

  const clusters = mode === "lattice" ? latticeData.clusters : bookData.clusters;
  const selBook = pick ? byId.get(pick) ?? null : null;
  const selNode = pick && mode === "lattice" ? latticeById.get(pick) ?? null : null;
  const selLinks = selBook ? links.filter(l => l.from === selBook.id || l.to === selBook.id) : [];
  const pendingSuggestions = links.filter(l => l.status === "suggested");

  return (
    <>
      <div class="graph-toolbar">
        <div class="seg" role="group" aria-label={t("ideas.graphMode")}>
          <button type="button" class={`chip small ${mode === "lattice" ? "on" : ""}`} onClick={() => setMode("lattice")}>{t("ideas.modeLattice")}</button>
          <button type="button" class={`chip small ${mode === "books" ? "on" : ""}`} onClick={() => setMode("books")}>{t("ideas.modeBooks")}</button>
        </div>
        <div class="seg" role="group" aria-label="Connections shown">
          {DENSITIES.map(d => <button key={d} type="button" aria-pressed={density === d} class={`chip small ${density === d ? "on" : ""}`} title={d === "all" ? "Show every connection" : d === "strong" ? "Shared by 2 or more things, verified links" : "Only the most recurring ideas"} onClick={() => setDensity(d)}>{d === "all" ? "All" : d === "strong" ? "Strong" : "Core"}</button>)}
        </div>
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
        <div class="sg" ref={el} role="img" aria-label={t("ideas.graphLabel", { n: all.length })} />
        {state !== "ready" && <div class="wait">{state === "failed" ? t("ideas.graphFailed") : t("ideas.graphLaying")}</div>}

        {expanded && (
          <div class="graph-fs-bar">
            <input type="search" placeholder={t("ideas.search", { n: all.length })} aria-label={t("ideas.searchLabel")} value={q} onInput={e => onQuery((e.target as HTMLInputElement).value)} />
            <div class="seg">
              <button type="button" class={`chip small ${mode === "lattice" ? "on" : ""}`} onClick={() => setMode("lattice")}>{t("ideas.modeLattice")}</button>
              <button type="button" class={`chip small ${mode === "books" ? "on" : ""}`} onClick={() => setMode("books")}>{t("ideas.modeBooks")}</button>
            </div>
            <button type="button" class="iconbtn" aria-label={t("ideas.closeGraph")} onClick={closeExpanded}>✕</button>
          </div>
        )}

        <div class="graph-controls" aria-label={t("ideas.graphControls")}>
          <button type="button" class="gctl" title={t("ideas.zoomIn")} aria-label={t("ideas.zoomIn")} onClick={() => h.current?.zoomIn()}>+</button>
          <button type="button" class="gctl" title={t("ideas.zoomOut")} aria-label={t("ideas.zoomOut")} onClick={() => h.current?.zoomOut()}>−</button>
          <button type="button" class="gctl" title={t("ideas.resetView")} aria-label={t("ideas.resetView")} onClick={() => h.current?.resetView()}>⌖</button>
          <button type="button" class="gctl" title="Rotate left ([)" aria-label="Rotate left" onClick={() => h.current?.rotate(-Math.PI / 12)}>↺</button>
          <button type="button" class="gctl" title="Rotate right (])" aria-label="Rotate right" onClick={() => h.current?.rotate(Math.PI / 12)}>↻</button>
          <button type="button" class={`gctl ${rotateOn ? "on" : ""}`} aria-pressed={rotateOn} title="Rotate mode: drag the background to turn the graph" aria-label="Rotate mode" onClick={() => setRotateOn(v => !v)}>Rotate</button>
          <button type="button" class="gctl" title="Reset angle" aria-label="Reset angle" onClick={() => h.current?.resetAngle()}>🧭{Math.abs(angle) > 0.01 ? ` ${Math.round(((angle * 180 / Math.PI) % 360 + 360) % 360)}°` : ""}</button>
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

      <p class="muted hint">{mode === "lattice" ? t("ideas.latticeHint") : t("ideas.graphHint")}</p>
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
          <span class="muted">{selBook.kind !== "book" ? `${KIND_BADGE[selBook.kind] || selBook.kind} · ` : ""}{selBook.author}{selBook.tags.length ? ` · ${selBook.tags.slice(0, 4).join(", ")}` : ""}</span>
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
          <b>{selNode.label}</b> <span class="muted">· {t("ideas.mentalModel")} ({linked.length})</span>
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
