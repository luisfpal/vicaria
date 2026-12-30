// Ideas: every book in one place, as a searchable list (only the rows on screen exist) or as a graph of books, the
// reader's tags and the typed links they keep (full screen, AI suggestions shown as suggested until kept).
import "../core/i18n-more";
import { Icon, ICON } from "./icons";
import { howMany, kindCounts, kindName, kindNames, kindOf } from "../core/kinds";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { books, go, library, toast, use, BASE, mark } from "./state";
import { needKey } from "./need-key";
import {
  ideaBooks, search, rows, offsets, visibleRange, latticeGraphOf,
  loadSemanticLinks, saveSemanticLinks,
  NO_TOPIC, ROW_BOOK, ROW_HEAD,
  type BookStat, type GroupBy, type IdeaBook, type LatticeData, type LatticeMode, type ModelBookLink, type SemanticLink, type SemanticRelation,
} from "../core/ideas";
import type { GraphHandle } from "./graph";
import { t, lang } from "../core/i18n";
import { onDoc, readDoc, saveDoc } from "../core/docs";
import {
  YOURS, allDisciplines, allModels, asTies, disciplineName, modelInfo, modelNote, ownDisciplineId, ownDisciplines, ownId, ownModels,
  setOwnDisciplines, setOwnModels, splitKey, tieKey, treeOf, withOwn, withoutModel,
  type ModelNote, type OwnDisciplines, type OwnModels, type Passage, type Tie, type Ties,
} from "../core/tree";
import type { ProposedModel } from "../ai/ties";
import { LIBRARY_SCOPE, loadThreadCounts } from "../ai/model-chats";
import { ModelStudio, type StudioTarget } from "./model-studio";
import { LibraryChat } from "./library-chat";

type View = "tree" | "list" | "graph" | "chat";

// A model's card, in the order a reader needs it: how it works and where it misleads, one real case, the question to
// ask of their own life. Built-in models only; the reader's own models have just their line.
function NoteCard({ id }: { id: string }) {
  const [n, setN] = useState<ModelNote | null>(null);
  useEffect(() => { let live = true; modelNote(id, lang === "es" ? "es" : "en").then(x => { if (live) setN(x); }).catch(() => {}); return () => { live = false; }; }, [id]);
  if (!n) return null;
  return (
    <div class="mnote">
      <p>{n[0]}</p>
      <p class="mnote-k">{t("tree.example")}</p>
      <p>{n[1]}</p>
      <p class="mnote-ask">{n[2]}</p>
    </div>
  );
}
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
  const [seedAsk, setSeedAsk] = useState<string | null>(() => {
    try { return new URLSearchParams(location.search).get("ask"); } catch { return null; }
  });
  const [seedShelf, setSeedShelf] = useState(() => new URLSearchParams(location.search).get("shelf") ?? "");
  const [view, setView] = useState<View>(() => {
    try {
      const tab = new URLSearchParams(location.search).get("tab");
      if (tab === "tree" || tab === "list" || tab === "graph" || tab === "chat") return tab;
    } catch { /* ignore */ }
    return (sessionStorage.getItem("vic:ideas") as View) || "tree";
  });
  const [by, setBy] = useState<GroupBy>((localStorage.getItem("vic:ideasby") as GroupBy) || "topic");
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [q, setQ] = useState("");
  const [focusModel, setFocusModel] = useState<string | null>(null);
  const [focusNode, setFocusNode] = useState<string | null>(null);
  useEffect(() => {
    try {
      const sp = new URLSearchParams(location.search);
      const tab = sp.get("tab"), ask = sp.get("ask");
      if (tab === "tree" || tab === "list" || tab === "graph" || tab === "chat") setView(tab);
      if (ask) setSeedAsk(ask);
      if (tab || ask) history.replaceState(history.state, "", `${BASE}/ideas`);
    } catch { /* ignore */ }
  }, []);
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
    <section class={`page ideas ${view === "chat" ? "chat-mode" : ""}`}>
      <h1>{t("ideas.title")}</h1>
      <div class="lib-tools">
        {view !== "chat" && (
          <input type="search" placeholder={view === "tree" ? t("tree.search") : placeholder} aria-label={view === "tree" ? t("tree.search") : t("ideas.searchLabel")} value={q} onInput={e => setQ((e.target as HTMLInputElement).value)} />
        )}
        {view === "list" && <label class="icon sortby" title={t("ideas.groupBy")}><Icon d={ICON.sort} /><select aria-label={t("ideas.groupBy")} value={by} onChange={e => setBy((e.target as HTMLSelectElement).value as GroupBy)}>
          <option value="topic">{t("ideas.byTopic")}</option><option value="author">{t("ideas.byAuthor")}</option><option value="title">{t("ideas.byTitle")}</option>
        </select></label>}
        <div class="seg" role="tablist">
          {(["tree", "list", "graph", "chat"] as View[]).map(v => (
            <button key={v} role="tab" aria-selected={view === v} class={`chip ${view === v ? "on" : ""}`} onClick={() => setView(v)}>
              {v === "tree" ? t("tree.tab") : v === "list" ? t("ideas.list") : v === "graph" ? t("ideas.graph") : t("studio.chatTab")}
            </button>
          ))}
        </div>
      </div>
      {view === "list" && kinds.length > 1 && (
        <div class="strip">
          <button type="button" class={`chip small ${kindFilter === "all" ? "on" : ""}`} aria-pressed={kindFilter === "all"} onClick={() => setKindFilter("all")}>{t("library.allBooks")} ({all.length})</button>
          {kinds.map(([k, n]) => (
            <button key={k} type="button" class={`chip small ${kindFilter === k ? "on" : ""}`} aria-pressed={kindFilter === k} onClick={() => setKindFilter(k)}>
              {kindNames(k)} ({n})
            </button>
          ))}
        </div>
      )}
      {view === "chat" && <LibraryChat booksList={all} initialPrompt={seedAsk} initialShelf={seedShelf} onSeedConsumed={() => { setSeedAsk(null); setSeedShelf(""); }} />}
      {!all.length && view !== "chat" && <p class="muted">{t("ideas.empty")}</p>}
      {all.length > 0 && view === "tree" && (
        <TreeView
          q={q}
          booksList={all}
          focusModel={focusModel}
          onClearFocus={() => setFocusModel(null)}
          onSeeInGraph={modelId => { setFocusNode(`mm:${modelId}`); setView("graph"); }}
        />
      )}
      {all.length > 0 && stats && (view === "list" || view === "graph") && (view === "list"
        ? <VList
            bs={found}
            all={all}
            by={by}
            onSeeInGraph={bookId => { setFocusNode(bookId); setView("graph"); }}
            onOpenModel={modelId => { setFocusModel(modelId); setView("tree"); }}
          />
        : <GraphView
            all={all}
            found={foundAll}
            q={q}
            onQuery={setQ}
            placeholder={placeholder}
            focusNode={focusNode}
            onClearFocus={() => setFocusNode(null)}
            onOpenModel={modelId => { setFocusModel(modelId); setView("tree"); }}
          />)}
      {q && (view === "list" || view === "graph") && (view === "graph" ? !foundAll.length : !found.length) && <p class="muted">{t("ideas.noMatch", { q })}</p>}
    </section>
  );
}

// The tree: disciplines with how many of the reader's passages sit under them, then the models, then the passages
// themselves from every book. Only what the reader has tied (or the AI suggested) appears; the empty tree shows the
// trunk so the reader sees what can grow.
const L = lang === "es" ? "es" : "en";
function TreeView({
  q, booksList, focusModel, onClearFocus, onSeeInGraph,
}: {
  q: string;
  booksList: IdeaBook[];
  focusModel: string | null;
  onClearFocus: () => void;
  onSeeInGraph: (modelId: string) => void;
}) {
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
  const [proposed, setProposed] = useState<ProposedModel[]>([]);
  const [discoverBusy, setDiscoverBusy] = useState(false);
  // ties, custom disciplines and custom models changed on another device: rebuild from all three
  useEffect(() => onDoc(k => {
    if (k === "mydisciplines") { setOwnDisciplines(readDoc("mydisciplines")); setMyDiscs({ ...ownDisciplines() }); }
    if (k === "mymodels") { setOwnModels(readDoc("mymodels")); setMyModels({ ...ownModels() }); }
    if (k === "ties" || k === "mymodels" || k === "mydisciplines") setTies(asTies(readDoc("ties")));
  }), []);
  const [ps, setPs] = useState<Passage[] | null>(null);
  useEffect(() => { books.call("wiserSource").then(s => setPs(s.items)).catch(() => setPs([])); }, []);
  const [open, setOpen] = useState<string | null>(focusModel);
  const [openDiscs, setOpenDiscs] = useState<Record<string, boolean>>({});
  const [threadCounts, setThreadCounts] = useState<Record<string, number>>({});
  const [studio, setStudio] = useState<{ target: StudioTarget; startFresh?: boolean } | null>(null);
  const [ai, setAi] = useState<[number, number] | null>(null);
  useEffect(() => { loadThreadCounts().then(setThreadCounts).catch(() => {}); }, []);
  const toggleDisc = (did: string, currentlyOpen: boolean) => {
    setOpenDiscs(prev => ({ ...prev, [did]: !currentlyOpen }));
  };
  useEffect(() => {
    if (focusModel) {
      setOpen(focusModel);
      const info = modelInfo(focusModel, L);
      if (info) setOpenDiscs(prev => ({ ...prev, [info.d]: true }));
      onClearFocus();
    }
  }, [focusModel]);
  const discs = useMemo(() => allDisciplines(L), [myDiscs]);
  const everyModel = useMemo(() => allModels(L), [myModels, myDiscs]);
  const catalogDiscs = useMemo(() => {
    const list = [...discs];
    if (everyModel.some(m => m.d === YOURS)) list.push({ id: YOURS, name: disciplineName(YOURS, L) });
    return list;
  }, [discs, everyModel]);
  const tree = useMemo(() => {
    const tied = ps ? treeOf(ties, ps, L) : [], all = tied.length ? withOwn(tied, L) : tied, f = q.trim().toLowerCase();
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
      setOwnDisciplines(next); setMyDiscs(next); setNewDisc(id); setOpenDiscs(o => ({ ...o, [id]: true }));
      saveDoc("mydisciplines", next, prev).catch(() => toast(t("reader.saveFailed")));
    } else if (addMode === "model") {
      const id = ownId(name), prev = myModels, line = newLine.trim().slice(0, 160);
      const next = { ...prev, [id]: { name, ...(line ? { line } : {}), d: newDisc } };
      setOwnModels(next); setMyModels(next); setOpen(id); setOpenDiscs(o => ({ ...o, [newDisc]: true }));
      saveDoc("mymodels", next, prev).catch(() => toast(t("reader.saveFailed")));
    }
    setNewName(""); setNewLine(""); setAddMode(null);
  };
  // each document is read again when it is written: another device may have changed it while the message was on screen
  const putModels = (change: (now: OwnModels) => OwnModels) => { const prev = readDoc("mymodels") as OwnModels ?? {}, next = change(prev); setOwnModels(next); setMyModels(next); return saveDoc("mymodels", next, prev); };
  const putDiscs = (change: (now: OwnDisciplines) => OwnDisciplines) => { const prev = readDoc("mydisciplines") as OwnDisciplines ?? {}, next = change(prev); setOwnDisciplines(next); setMyDiscs(next); return saveDoc("mydisciplines", next, prev); };
  const putTies = (change: (now: Ties) => Ties) => { const prev = asTies(readDoc("ties")), next = change(prev); setTies(next); return saveDoc("ties", next, prev); };
  const failed = () => toast(t("reader.saveFailed"));
  const removed = (name: string, undo: () => void) => toast(t("tree.removed", { name }), { ms: 8000, action: { label: t("settings.undo"), run: undo } });
  const removeModel = (id: string) => {
    const was = myModels[id], tied = Object.fromEntries(Object.entries(ties).filter(([k]) => splitKey(k).model === id));
    void Promise.all([putTies(now => withoutModel(now, id)), putModels(({ [id]: _, ...rest }) => rest)]).catch(failed);
    removed(was.name, () => void Promise.all([putModels(now => ({ ...now, [id]: was })), putTies(now => ({ ...now, ...tied }))]).catch(failed));
  };
  // its models are kept: they go under "Your models"
  const removeDisc = (id: string) => {
    const was = myDiscs[id];
    void putDiscs(({ [id]: _, ...rest }) => rest).catch(failed); if (newDisc === id) setNewDisc("math");
    removed(was.name, () => void putDiscs(now => ({ ...now, [id]: was })).catch(failed));
  };
  const gone = (id: string) => myModels[id] ? <button type="button" class="link danger small" onClick={() => removeModel(id)}>{t("tree.removeModel")}</button> : null;
  const goneDisc = (id: string) => myDiscs[id] ? <p class="small"><button type="button" class="link danger small" onClick={() => removeDisc(id)}>{t("tree.removeDiscipline")}</button></p> : null;
  async function suggest() {
    const { activeRoute } = await import("../ai/providers"), r = activeRoute();
    if (!r) { needKey(); return; }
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
  async function discover() {
    if (discoverBusy) return;
    const { activeRoute } = await import("../ai/providers"), r = activeRoute();
    if (!r) { needKey(); return; }
    setDiscoverBusy(true);
    try {
      const x = await import("../ai/ties");
      const found = await x.proposeNewModels(r.route, r.key, ps ?? [], booksList.map(b => ({ title: b.title, author: b.author })), L);
      if (found.length) setProposed(found);
      else toast(t("tree.noNewModels"));
    } catch (e) { toast(e instanceof Error && e.message ? e.message : t("ideas.aiFailed"), { ms: 6000 }); }
    finally { setDiscoverBusy(false); }
  }
  const acceptProposal = (p: ProposedModel) => {
    let discId = p.disciplineId;
    if (!discId && p.newDiscipline) {
      const existing = discs.find(d => d.name.toLowerCase() === p.newDiscipline!.toLowerCase());
      if (existing) discId = existing.id;
      else {
        discId = ownDisciplineId(p.newDiscipline);
        const prevD = myDiscs, nextD = { ...prevD, [discId]: { name: p.newDiscipline } };
        setOwnDisciplines(nextD); setMyDiscs(nextD);
        saveDoc("mydisciplines", nextD, prevD).catch(() => toast(t("reader.saveFailed")));
      }
    }
    const mid = ownId(p.name), prevM = myModels;
    const nextM = { ...prevM, [mid]: { name: p.name, line: p.line, d: discId || YOURS } };
    setOwnModels(nextM); setMyModels(nextM);
    saveDoc("mymodels", nextM, prevM).catch(() => toast(t("reader.saveFailed")));
    if (p.passages.length) {
      const nextTies = { ...ties };
      for (const pid of p.passages) nextTies[tieKey(pid, mid)] = { s: "kept", by: "ai", why: p.why };
      save(nextTies);
    }
    setProposed(prev => prev.filter(x => x.name !== p.name));
    setOpen(mid);
  };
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
  const openModelStudio = (
    model: { id: string; name: string; line: string; discipline: string },
    tied: Passage[],
    startFresh = false,
  ) => setStudio({ target: { kind: "model", model, tied }, startFresh });

  return (
    <div class="tree">
      <div class="strip tree-actions" role="toolbar" aria-label={t("tree.tab")}>
        <button type="button" class={`chip small ${addMode === "model" ? "on" : ""}`} onClick={() => setAddMode(addMode === "model" ? null : "model")}>{t("tree.addModel")}</button>
        <button type="button" class={`chip small ${addMode === "disc" ? "on" : ""}`} onClick={() => setAddMode(addMode === "disc" ? null : "disc")}>{t("tree.addDiscipline")}</button>
        <button type="button" class="chip small" disabled={discoverBusy} onClick={() => void discover()}>{discoverBusy ? t("tree.discovering") : t("tree.discoverModels")}</button>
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
      {proposed.length > 0 && (
        <div class="lattice-pending" style="margin-bottom:12px">
          <p class="small"><b>{t("tree.proposedTitle", { n: proposed.length })}</b></p>
          {proposed.map(p => (
            <div key={p.name} class="lattice-link-row">
              <div class="tx">
                <span class="badge-ai">{t("ideas.aiSuggested")}</span>{" "}
                <b>{p.name}</b>{" "}
                <span class="rel-pill">{p.disciplineId ? disciplineName(p.disciplineId, L) : t("tree.newDisciplineBadge", { name: p.newDiscipline || disciplineName(YOURS, L) })}</span>
                <p class="muted small" style="margin:2px 0 0">{p.line}{p.why ? ` · ${p.why}` : ""}</p>
              </div>
              <div class="row" style="gap:6px">
                <button type="button" class="btn small" onClick={() => acceptProposal(p)}>{t("ideas.accept")}</button>
                <button type="button" class="chip small" onClick={() => setProposed(prev => prev.filter(x => x.name !== p.name))}>{t("ideas.dismiss")}</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {!tree.length ? (
        <div class="tree-empty">
          <p class="muted">{t("tree.empty")}</p>
          {/* the trunk before any leaf: each discipline opens on its models, and clicking any model lets you explore & ask AI */}
          <p class="small"><b>{t("tree.catalog", { n: everyModel.length })}</b></p>
          {catalogDiscs.map(d => {
            const f = q.trim().toLowerCase();
            const ms = everyModel.filter(m => m.d === d.id).filter(m => !f || `${m.name} ${m.line} ${d.name}`.toLowerCase().includes(f));
            if (!ms.length && !d.custom) return null;
            const isOpen = !!f || (d.id in openDiscs ? openDiscs[d.id] : !!d.custom);
            return (
              <details key={d.id} class="tcat" open={isOpen}>
                <summary onClick={e => { e.preventDefault(); toggleDisc(d.id, isOpen); }}><b>{d.name}</b><span class="m">{ms.length}</span></summary>
                {ms.map(x => {
                  const savedN = threadCounts[x.id] ?? 0;
                  return (
                    <div key={x.id} class="tmodel">
                      <button type="button" class="tmrow tcatrow" aria-expanded={open === x.id} onClick={() => setOpen(open === x.id ? null : x.id)}>
                        <span class="tmline"><b>{x.name}</b>{x.line ? <span class="muted small"> · {x.line}</span> : null}</span>
                        {savedN > 0 && <span class="m tchat-badge">{t("studio.savedCount", { n: savedN })}</span>}
                      </button>
                      {open === x.id && (
                        <div class="tmbody">
                          <NoteCard id={x.id} />
                          <div class="row small" style="gap:8px;flex-wrap:wrap;margin:4px 0 6px">
                            <button type="button" class="btn small" onClick={() => openModelStudio({ id: x.id, name: x.name, line: x.line, discipline: d.name }, [], false)}>
                              {savedN > 0 ? t("studio.openChats", { n: savedN }) : t("studio.exploreAsk")}
                            </button>
                            {savedN > 0 && (
                              <button type="button" class="chip small" onClick={() => openModelStudio({ id: x.id, name: x.name, line: x.line, discipline: d.name }, [], true)}>
                                + {t("studio.newThread")}
                              </button>
                            )}
                            {gone(x.id)}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {goneDisc(d.id)}
              </details>
            );
          })}
        </div>
      ) : tree.map(d => {
        const isOpen = !!q || (d.id in openDiscs ? openDiscs[d.id] : tree.length <= 2);
        return (
          <details key={d.id} open={isOpen}>
            <summary onClick={e => { e.preventDefault(); toggleDisc(d.id, isOpen); }}><b>{d.name}</b><span class="m">{d.count}</span></summary>
            {d.models.map(m => {
              const savedN = threadCounts[m.id] ?? 0;
              return (
                <div key={m.id} class="tmodel">
                  <button type="button" class="tmrow" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}>
                    <span>{m.name}</span>
                    <span class="m">
                      {m.kept.length}{m.suggested.length ? ` · ${t("tree.toReview", { n: m.suggested.length })}` : ""}{savedN > 0 ? ` · ${t("studio.savedCount", { n: savedN })}` : ""}
                    </span>
                  </button>
                  {open === m.id && (
                    <div class="tmbody">
                      {m.line && <p class="muted small">{m.line}</p>}
                      <NoteCard id={m.id} />
                      {m.kept.map(p => leaf(p, m.id, false))}
                      {m.suggested.map(p => leaf(p, m.id, true))}
                      <div class="row small" style="gap:8px;margin:8px 0;flex-wrap:wrap">
                        <button type="button" class="btn small" onClick={() => openModelStudio({ id: m.id, name: m.name, line: m.line, discipline: d.name }, m.kept, false)}>
                          {savedN > 0 ? t("studio.openChats", { n: savedN }) : t("studio.exploreAsk")}
                        </button>
                        {savedN > 0 && (
                          <button type="button" class="chip small" onClick={() => openModelStudio({ id: m.id, name: m.name, line: m.line, discipline: d.name }, m.kept, true)}>
                            + {t("studio.newThread")}
                          </button>
                        )}
                        {(m.kept.length > 0 || m.suggested.length > 0) && (
                          <button type="button" class="chip small" onClick={() => onSeeInGraph(m.id)}>{t("tree.seeInGraph")}</button>
                        )}
                        {gone(m.id)}
                      </div>
                      {new Set(m.kept.map(p => p.book)).size >= 2 && <Tensions model={m} />}
                    </div>
                  )}
                </div>
              );
            })}
            {goneDisc(d.id)}
          </details>
        );
      })}
      {studio && (
        <ModelStudio
          target={studio.target}
          booksList={booksList}
          startFresh={studio.startFresh}
          onCountChange={(sid, count) => setThreadCounts(prev => {
            const next = { ...prev };
            if (count > 0) next[sid] = count; else delete next[sid];
            return next;
          })}
          onClose={() => setStudio(null)}
        />
      )}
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
    if (!r) { needKey(); return; }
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
function VList({
  bs, all, by, onSeeInGraph, onOpenModel,
}: {
  bs: IdeaBook[];
  all: IdeaBook[];
  by: GroupBy;
  onSeeInGraph: (bookId: string) => void;
  onOpenModel: (modelId: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const rs = useMemo(() => rows(bs, by), [bs, by]);
  const { top, total } = useMemo(() => offsets(rs), [rs]);
  const [range, setRange] = useState<[number, number]>([0, 30]);
  const [picked, setPicked] = useState<IdeaBook | null>(null);
  const allById = useMemo(() => new Map(all.map(b => [b.id, b])), [all]);
  const links = useMemo(() => loadSemanticLinks(), [bs]);
  const pickedLinks = useMemo(
    () => picked ? links.filter(l => l.from === picked.id || l.to === picked.id) : [],
    [picked, links],
  );
  const pickedModels = useMemo(() => {
    if (!picked) return [];
    const seen = new Set<string>();
    const out: { id: string; name: string }[] = [];
    for (const l of pickedLinks) {
      if (l.modelId && !seen.has(l.modelId)) {
        const info = modelInfo(l.modelId, L);
        if (info) { seen.add(l.modelId); out.push({ id: info.id, name: info.name }); }
      }
    }
    return out;
  }, [picked, pickedLinks]);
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
    <>
      {picked && (
        <div class="pick vlist-pick">
          <div class="pick-body">
            <b>{picked.title}</b>
            <span class="muted">
              {picked.kind !== "book" ? `${kindName(picked.kind)} · ` : ""}
              {picked.author}
              {picked.tags.length ? ` · ${picked.tags.slice(0, 4).join(", ")}` : ` · ${t("ideas.noTopicHint")}`}
            </span>
            <p class="muted small" style="margin:4px 0 0">
              {picked.marks > 0 ? t("ideas.markCount", { n: picked.marks }) : t("ideas.noMarksYet")}
            </p>
            {pickedModels.length > 0 && (
              <div class="pick-chips" style="margin-top:6px">
                <span class="muted small">{t("ideas.connectedModels")}:</span>
                {pickedModels.map(m => (
                  <button key={m.id} type="button" class="chip small" onClick={() => onOpenModel(m.id)}>{m.name}</button>
                ))}
              </div>
            )}
            {pickedLinks.length > 0 && (
              <div class="pick-links" style="margin-top:6px">
                {pickedLinks.slice(0, 4).map(l => {
                  const other = allById.get(l.from === picked.id ? l.to : l.from);
                  if (!other) return null;
                  return (
                    <div key={l.id} class="small">
                      <span class={l.status === "accepted" ? "badge-ok" : "badge-ai"}>
                        {l.status === "accepted" ? t("ideas.verified") : t("ideas.aiSuggested")}
                      </span>{" "}
                      <span class="rel-pill">{t(REL_LABELS[l.relation])}</span>{" "}
                      <b>{other.title}</b>{l.reason ? ` - ${l.reason}` : ""}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <div class="row" style="gap:6px;flex-wrap:wrap">
            <button type="button" class="chip small" onClick={() => onSeeInGraph(picked.id)}>{t("tree.seeInGraph")}</button>
            <a class="btn small" href={`${BASE}/book/${picked.id}`} onClick={e => { e.preventDefault(); go(`/book/${picked.id}`); }}>{t("ideas.open")}</a>
            <button type="button" class="chip small" aria-label={t("reader.close")} onClick={() => setPicked(null)}><Icon d={ICON.close} size={20} /></button>
          </div>
        </div>
      )}
      <div class="vlist" ref={box} style={{ height: total + "px" }} data-rows={rs.length}>
        {rs.slice(range[0], range[1]).map((r, k) => {
          const i = range[0] + k, style = { top: top[i] + "px", height: ("head" in r ? ROW_HEAD : ROW_BOOK) + "px" };
          return "head" in r
            ? <div key={"h" + r.head} class="vrow head" style={style}>{groupName(r.head)}<span class="m">{t("ideas.groupCount", { n: r.n })}</span></div>
            : <a key={r.book.id} class={`vrow ${picked?.id === r.book.id ? "on" : ""}`} style={style} href={`${BASE}/book/${r.book.id}`} onClick={e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); setPicked(cur => cur?.id === r.book.id ? null : r.book); }}>
                <span class="tx"><span class="t">{r.book.title}</span><span class="a">{r.book.kind !== "book" && <span class="kind-badge">{kindName(r.book.kind)}</span>}{r.book.author}{r.book.tags.length ? " · " + r.book.tags.slice(0, 3).join(", ") : ""}</span></span>
                {r.book.marks > 0 && <span class="m">{t("ideas.markCount", { n: r.book.marks })}</span>}
              </a>;
        })}
      </div>
    </>
  );
}

function GraphView({
  all, found, q, onQuery, placeholder, focusNode, onClearFocus, onOpenModel,
}: {
  all: IdeaBook[];
  found: IdeaBook[];
  q: string;
  onQuery: (v: string) => void;
  placeholder: string;
  focusNode: string | null;
  onClearFocus: () => void;
  onOpenModel: (modelId: string) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const h = useRef<GraphHandle | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [pick, setPick] = useState<string | null>(null);
  const [cl, setCl] = useState<number | null>(null);
  const [links, setLinks] = useState<SemanticLink[]>(() => loadSemanticLinks());
  const [graphMode, setGraphMode] = useState<LatticeMode>(() => (sessionStorage.getItem("vic:gmode") === "disciplines" ? "disciplines" : "models"));
  useEffect(() => sessionStorage.setItem("vic:gmode", graphMode), [graphMode]);
  const [pendingLimit, setPendingLimit] = useState(6);
  const [accRel, setAccRel] = useState<SemanticRelation | "all">("all");
  const [aiBusy, setAiBusy] = useState(false);
  const [ties, setTies] = useState<Ties>(() => {
    setOwnDisciplines(readDoc("mydisciplines"));
    setOwnModels(readDoc("mymodels"));
    return asTies(readDoc("ties"));
  });
  const [ps, setPs] = useState<Passage[]>([]);
  useEffect(() => { books.call("wiserSource").then(s => setPs(s.items)).catch(() => setPs([])); }, []);

  const savedLinks = useRef(links);
  useEffect(() => {
    const prev = savedLinks.current; savedLinks.current = links;
    if (prev !== links) saveSemanticLinks(links, prev).catch(() => toast(t("reader.saveFailed")));
  }, [links]);
  // links, ties, custom models & disciplines synced while this view is open
  useEffect(() => onDoc(k => {
    if (k === "links") { const l = loadSemanticLinks(); savedLinks.current = l; setLinks(l); }
    if (k === "mydisciplines") setOwnDisciplines(readDoc("mydisciplines"));
    if (k === "mymodels") setOwnModels(readDoc("mymodels"));
    if (k === "ties" || k === "mymodels" || k === "mydisciplines") setTies(asTies(readDoc("ties")));
  }), []);

  // Unify Ideas Tree mental models + AI link modelIds into the Knowledge Graph
  const modelLinks: ModelBookLink[] = useMemo(() => {
    const byModel = new Map<string, Set<string>>();
    const add = (mid: string, bid: string) => {
      let s = byModel.get(mid); if (!s) byModel.set(mid, s = new Set());
      s.add(bid);
    };
    const byMark = new Map(ps.map(p => [p.id, p.book]));
    for (const [k, v] of Object.entries(ties)) {
      if (v.s === "rejected") continue;
      const { mark, model } = splitKey(k);
      const bid = byMark.get(mark);
      if (bid) add(model, bid);
    }
    for (const l of links) {
      if (l.modelId) { add(l.modelId, l.from); add(l.modelId, l.to); }
    }
    const out: ModelBookLink[] = [];
    for (const [mid, bids] of byModel) {
      const info = modelInfo(mid, L);
      if (!info) continue;
      out.push({ id: mid, label: info.name, discipline: disciplineName(info.d, L), line: info.line, books: [...bids] });
    }
    return out;
  }, [ties, ps, links]);

  const latticeData: LatticeData = useMemo(() => latticeGraphOf(all, links, modelLinks, graphMode), [all, links, modelLinks, graphMode]);
  const byId = useMemo(() => new Map(all.map(b => [b.id, b])), [all]);
  const latticeById = useMemo(() => new Map(latticeData.nodes.map(n => [n.id, n])), [latticeData]);

  const sig = useMemo(
    () => `${graphMode}:${all.map(b => `${b.id}:${b.marks}:${b.tags.join("|")}`).join(",")}:${links.map(l => `${l.id}:${l.status}:${l.modelId || ""}`).join(",")}:${modelLinks.map(m => `${m.id}:${m.books.length}`).join(",")}`,
    [graphMode, all, links, modelLinks],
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

  // Jump straight to a mental model node when navigating from Tree -> Graph
  useEffect(() => {
    if (state === "ready" && focusNode && h.current) {
      if (latticeById.has(focusNode)) {
        setPick(focusNode);
        h.current.select(focusNode);
        h.current.zoomTo(focusNode);
      }
      onClearFocus();
    }
  }, [state, focusNode, latticeById]);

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
      if (!r) { needKey(); return; }
      const sample = all.slice(0, 80).map(b => ({
        id: b.id,
        kind: b.kind,
        title: b.title,
        author: b.author,
        ...(b.subjects?.length ? { about: b.subjects } : {}),
        tags: b.tags.slice(0, 4),
      }));
      const modelsCatalog = allModels("en").map(m => `${m.id}: ${m.name}`).join(", ");
      const existingSummary = links.slice(0, 120).map(l => ({ from: l.from, to: l.to, relation: l.relation, reason: l.reason.slice(0, 80) }));
      const sys = [
        "You build a cross-disciplinary Lattice of Mental Models from a reader's library.",
        "Propose 8 to 14 high-signal conceptual links between DIFFERENT items in the provided list. An item is what the reader read: a book, an article, a PDF, a video's or a podcast episode's transcript, or a post.",
        "Two items can share MORE than one distinct connection if each names a different mechanism, principle, or tension. Spread connections across as many items as genuinely connect, not just one pair.",
        "Skip any connection that repeats an idea already listed in alreadyLinked.",
        "Use only items from the list and only their exact ids. Do not claim what an item says unless it is widely known about it.",
        'Each link must use one relation from: "supports", "contrasts", "applies", "analogous", "derived".',
        'Whenever a link exemplifies one of the mental models below, include its exact "model" id (otherwise omit "model").',
        `Give a concrete, plain 1-sentence reason in ${L === "es" ? "Spanish" : "English"} naming the shared idea. No em dashes.`,
        'Return ONLY JSON: {"links":[{"from":"itemId","to":"itemId","relation":"supports","model":"optionalModelId","reason":"..."}]}',
        `Mental models: ${modelsCatalog}`,
      ].join("\n");
      const res = await stream(r.route, r.key, [
        { role: "system", content: sys },
        { role: "user", content: JSON.stringify({ items: sample, alreadyLinked: existingSummary }) },
      ], { maxTokens: 2200, json: true });
      const m = res.text.match(/\{[\s\S]*\}/);
      if (!m) throw new Error("No JSON");
      const parsed = JSON.parse(m[0]) as { links?: { from?: string; to?: string; relation?: string; model?: string; reason?: string }[] };
      const validIds = new Set(all.map(b => b.id));
      const byTitle = new Map(all.map(b => [b.title.trim().toLowerCase(), b.id]));
      const resolveId = (v?: string) => {
        if (!v) return null;
        if (validIds.has(v)) return v;
        return byTitle.get(v.trim().toLowerCase()) ?? null;
      };
      const validRels = new Set<SemanticRelation>(["supports", "contrasts", "applies", "analogous", "derived"]);
      const reasonKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 28);
      const added: SemanticLink[] = [];
      for (const x of parsed.links || []) {
        const fromId = resolveId(x.from), toId = resolveId(x.to);
        if (!fromId || !toId || fromId === toId) continue;
        const rel = (validRels.has(x.relation as SemanticRelation) ? x.relation : "analogous") as SemanticRelation;
        const reason = String(x.reason || "").replace(/\s+/g, " ").trim();
        if (!reason) continue;
        const mid = x.model && modelInfo(String(x.model).trim(), "en") ? String(x.model).trim() : undefined;
        const rk = reasonKey(reason);
        const pairKey = [fromId, toId].sort().join(":");
        const dup = (l: SemanticLink) =>
          [l.from, l.to].sort().join(":") === pairKey &&
          l.relation === rel &&
          (reasonKey(l.reason) === rk || (mid && l.modelId === mid));
        if (links.some(dup) || added.some(dup)) continue;
        const id = `${fromId}:${toId}:${rel}:${mid || rk.slice(0, 12)}`;
        if (links.some(l => l.id === id) || added.some(l => l.id === id)) continue;
        added.push({ id, from: fromId, to: toId, relation: rel, reason, source: "ai", status: "suggested", ...(mid ? { modelId: mid } : {}) });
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
  const selModels = selBook ? latticeData.nodes.filter(n => n.kind === "model" && n.modelId && (n.books || []).includes(selBook.id)) : [];
  const pendingSuggestions = links.filter(l => l.status === "suggested");
  const acceptedLinks = links.filter(l => l.status === "accepted");

  return (
    <>
      <div class="strip graph-toolbar">
          {all.length >= 2 && (
            <button type="button" class="chip small" disabled={aiBusy} onClick={() => void suggestLinksWithAI()}>
              {aiBusy ? t("ideas.aiWorking") : links.length > 0 ? t("ideas.aiFindMore") : t("ideas.aiSuggest")}
            </button>
          )}
          {modelLinks.length > 0 && (
            <div class="seg" role="group" aria-label={t("ideas.groupsLabel")}>
              <button type="button" class={`chip small ${graphMode === "models" ? "on" : ""}`} aria-pressed={graphMode === "models"} onClick={() => setGraphMode("models")}>{t("ideas.byModel")}</button>
              <button type="button" class={`chip small ${graphMode === "disciplines" ? "on" : ""}`} aria-pressed={graphMode === "disciplines"} onClick={() => setGraphMode("disciplines")}>{t("ideas.byDiscipline")}</button>
            </div>
          )}
        {clusters.slice(0, 12).map((c, i) => (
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
            <button type="button" class="gctl" aria-label={t("ideas.closeGraph")} onClick={closeExpanded}><Icon d={ICON.close} size={20} /></button>
          </div>
        )}

        <div class="graph-controls" aria-label={t("ideas.graphControls")}>
          <button type="button" class="gctl" title={t("ideas.zoomIn")} aria-label={t("ideas.zoomIn")} onClick={() => h.current?.zoomIn()}><Icon d={ICON.add} size={20} /></button>
          <button type="button" class="gctl" title={t("ideas.zoomOut")} aria-label={t("ideas.zoomOut")} onClick={() => h.current?.zoomOut()}><Icon d="M5 12h14" size={20} /></button>
          <button type="button" class="gctl" title={t("ideas.resetView")} aria-label={t("ideas.resetView")} onClick={() => h.current?.resetView()}><Icon d="M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 3v4M12 17v4M3 12h4M17 12h4" size={20} /></button>
          {!expanded && <button type="button" class="gctl" title={t("ideas.expandGraph")} aria-label={t("ideas.expandGraph")} onClick={() => setExpanded(true)}><Icon d={ICON.full} size={20} /></button>}
        </div>

        {expanded && (selBook || selNode) && (
          <div class="graph-fs-inspector">
            <NodeInspector selBook={selBook} selNode={selNode} selLinks={selLinks} selModels={selModels} byId={byId} onAccept={acceptLink} onRemove={removeLink} onOpenModel={onOpenModel} onFocusNode={nid => { setPick(nid); h.current?.select(nid); h.current?.zoomTo(nid); }} onClose={() => { setPick(null); h.current?.select(null); }} />
          </div>
        )}
      </div>

      {!expanded && (selBook || selNode) && (
        <NodeInspector selBook={selBook} selNode={selNode} selLinks={selLinks} selModels={selModels} byId={byId} onAccept={acceptLink} onRemove={removeLink} onOpenModel={onOpenModel} onFocusNode={nid => { setPick(nid); h.current?.select(nid); h.current?.zoomTo(nid); }} />
      )}

      {!expanded && pendingSuggestions.length > 0 && (
        <div class="lattice-pending">
          <p class="small"><b>{t("ideas.pendingTitle", { n: pendingSuggestions.length })}</b></p>
          {pendingSuggestions.slice(0, pendingLimit).map(l => {
            const a = byId.get(l.from), b = byId.get(l.to);
            if (!a || !b) return null;
            const mInfo = l.modelId ? modelInfo(l.modelId, L) : null;
            return (
              <div key={l.id} class="lattice-link-row">
                <div class="tx">
                  <span class="badge-ai">{t("ideas.aiSuggested")}</span>{" "}
                  <b>{a.title}</b> <span class="rel-pill">{t(REL_LABELS[l.relation])}</span> <b>{b.title}</b>
                  {mInfo && <>{" "}<button type="button" class="link small" onClick={() => onOpenModel(mInfo.id)}>({mInfo.name})</button></>}
                  {l.reason && <p class="muted small" style="margin:2px 0 0">{l.reason}</p>}
                </div>
                <div class="row" style="gap:6px">
                  <button type="button" class="btn small" onClick={() => acceptLink(l.id)}>{t("ideas.accept")}</button>
                  <button type="button" class="chip small" onClick={() => removeLink(l.id)}>{t("ideas.dismiss")}</button>
                </div>
              </div>
            );
          })}
          <div class="row small" style="gap:8px;margin-top:8px;flex-wrap:wrap">
            {pendingSuggestions.length > pendingLimit && (
              <button type="button" class="chip small" onClick={() => setPendingLimit(n => n + 6)}>
                {t("ideas.showMore", { n: pendingSuggestions.length - pendingLimit })}
              </button>
            )}
            <button type="button" class="chip small" disabled={aiBusy} onClick={() => void suggestLinksWithAI()}>
              {aiBusy ? t("ideas.aiWorking") : t("ideas.aiFindMore")}
            </button>
          </div>
        </div>
      )}

      {!expanded && acceptedLinks.length > 0 && (() => {
        const rels = (["supports", "contrasts", "applies", "analogous", "derived"] as SemanticRelation[])
          .map(rel => [rel, acceptedLinks.filter(l => l.relation === rel).length] as const)
          .filter(([, n]) => n > 0);
        const shownAcc = accRel === "all" ? acceptedLinks : acceptedLinks.filter(l => l.relation === accRel);
        return (
          <details class="lattice-pending" style="margin-top:10px">
            <summary class="small" style="cursor:pointer"><b>{t("ideas.acceptedTitle", { n: acceptedLinks.length })}</b></summary>
            {rels.length > 1 && (
              <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px">
                <button type="button" class={`chip small ${accRel === "all" ? "on" : ""}`} onClick={() => setAccRel("all")}>
                  {t("library.allBooks")} ({acceptedLinks.length})
                </button>
                {rels.map(([rel, n]) => (
                  <button key={rel} type="button" class={`chip small ${accRel === rel ? "on" : ""}`} onClick={() => setAccRel(rel)}>
                    {t(REL_LABELS[rel])} ({n})
                  </button>
                ))}
              </div>
            )}
            <div style="margin-top:8px">
              {shownAcc.map(l => {
                const a = byId.get(l.from), b = byId.get(l.to);
                if (!a || !b) return null;
                const mInfo = l.modelId ? modelInfo(l.modelId, L) : null;
                return (
                  <div key={l.id} class="lattice-link-row">
                    <div class="tx">
                      <span class="badge-ok">{t("ideas.verified")}</span>{" "}
                      <button type="button" class="link small" onClick={() => { setPick(a.id); h.current?.select(a.id); h.current?.zoomTo(a.id); }}><b>{a.title}</b></button>{" "}
                      <span class="rel-pill">{t(REL_LABELS[l.relation])}</span>{" "}
                      <button type="button" class="link small" onClick={() => { setPick(b.id); h.current?.select(b.id); h.current?.zoomTo(b.id); }}><b>{b.title}</b></button>
                      {mInfo && <>{" "}<button type="button" class="link small" onClick={() => onOpenModel(mInfo.id)}>({mInfo.name})</button></>}
                      {l.reason && <p class="muted small" style="margin:2px 0 0">{l.reason}</p>}
                    </div>
                    <div class="row" style="gap:6px">
                      <button type="button" class="chip small" onClick={() => removeLink(l.id)}>{t("ideas.removeLink")}</button>
                    </div>
                  </div>
                );
              })}
            </div>
          </details>
        );
      })()}

      <p class="muted hint">{t("ideas.latticeHint")}</p>
    </>
  );
}

function NodeInspector({
  selBook, selNode, selLinks, selModels, byId, onAccept, onRemove, onOpenModel, onFocusNode, onClose,
}: {
  selBook: IdeaBook | null;
  selNode: LatticeData["nodes"][number] | null;
  selLinks: SemanticLink[];
  selModels: LatticeData["nodes"];
  byId: Map<string, IdeaBook>;
  onAccept: (id: string) => void;
  onRemove: (id: string) => void;
  onOpenModel?: (modelId: string) => void;
  onFocusNode?: (nodeId: string) => void;
  onClose?: () => void;
}) {
  const [linkLimit, setLinkLimit] = useState(4);
  useEffect(() => { setLinkLimit(4); }, [selBook?.id, selNode?.id]);
  if (selBook) {
    return (
      <div class="pick">
        <div class="pick-body">
          <b>{selBook.title}</b>
          <span class="muted">{selBook.kind !== "book" ? `${kindName(selBook.kind)} · ` : ""}{selBook.author}{selBook.tags.length ? ` · ${selBook.tags.slice(0, 4).join(", ")}` : ""}</span>
          {selModels.length > 0 && (
            <div class="pick-chips" style="margin-top:6px">
              <span class="muted small">{t("ideas.connectedModels")}:</span>
              {selModels.map(m => (
                <button key={m.id} type="button" class="chip small" onClick={() => onFocusNode ? onFocusNode(m.id) : m.modelId && onOpenModel?.(m.modelId)}>
                  {m.label}
                </button>
              ))}
            </div>
          )}
          {selLinks.length > 0 && (
            <div class="pick-links">
              {selLinks.slice(0, linkLimit).map(l => {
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
                    {l.status === "suggested" ? (
                      <>{" "}<button type="button" class="link small" onClick={() => onAccept(l.id)}>{t("ideas.accept")}</button>{" · "}<button type="button" class="link small" onClick={() => onRemove(l.id)}>{t("ideas.dismiss")}</button></>
                    ) : (
                      <>{" · "}<button type="button" class="link small" onClick={() => onRemove(l.id)}>{t("ideas.removeLink")}</button></>
                    )}
                  </div>
                );
              })}
              {selLinks.length > linkLimit && (
                <button type="button" class="link small" onClick={() => setLinkLimit(n => n + 6)}>
                  {t("ideas.showMore", { n: selLinks.length - linkLimit })}
                </button>
              )}
            </div>
          )}
        </div>
        <div class="row" style="gap:6px">
          <a class="btn small" href={`${BASE}/book/${selBook.id}`} onClick={e => { e.preventDefault(); go(`/book/${selBook.id}`); }}>{t("ideas.open")}</a>
          {onClose && <button type="button" class="chip small" onClick={onClose}><Icon d={ICON.close} size={20} /></button>}
        </div>
      </div>
    );
  }
  if (selNode && selNode.kind === "model") {
    const linked = (selNode.books || []).map(id => byId.get(id)).filter((x): x is IdeaBook => !!x);
    return (
      <div class="pick">
        <div class="pick-body">
          <b>{selNode.label}</b>{" "}
          <span class="muted">
            · {selNode.modelId ? `${selNode.discipline || t("ideas.mentalModel")}` : t("ideas.sharedTag")} ({linked.length})
          </span>
          {selNode.line && <p class="muted small" style="margin:3px 0 6px">{selNode.line}</p>}
          <div class="pick-chips">
            {linked.slice(0, 10).map(b => (
              <span key={b.id} class="row" style="gap:4px">
                {onFocusNode && <button type="button" class="chip small" onClick={() => onFocusNode(b.id)}>{b.title}</button>}
                <a class="link small" href={`${BASE}/book/${b.id}`} onClick={e => { e.preventDefault(); go(`/book/${b.id}`); }}>{t("ideas.open")}</a>
              </span>
            ))}
          </div>
        </div>
        <div class="row" style="gap:6px">
          {selNode.modelId && onOpenModel && (
            <button type="button" class="btn small" onClick={() => onOpenModel(selNode.modelId!)}>{t("ideas.exploreModel")}</button>
          )}
          {onClose && <button type="button" class="chip small" onClick={onClose}><Icon d={ICON.close} size={20} /></button>}
        </div>
      </div>
    );
  }
  return null;
}

const legendColor = (i: number) => `hsl(${(i * 137.508) % 360} 62% ${dark() ? 62 : 45}%)`;
