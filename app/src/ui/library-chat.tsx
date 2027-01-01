// Library Brain Chat: a first-class, full-canvas conversation workspace inside Ideas that synthesizes
// across the reader's entire interconnected network (books, essays, X posts, highlights, mental models,
// lattice links, and saved Thoughts), customizable with Saved Prompts (Skills), multi-thread history
// with branching, on-the-spot natural voice selection, dictation, and hands-free Voice Conversation (Talk).
import { Icon, ICON } from "./icons";
import { Sheet, Row, focusOnce } from "./sheet";
import { wakeVoice } from "../core/wake";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { SpeakButton } from "./speak-controls";
import { t, lang } from "../core/i18n";
import { extractFollowUps, namedCites } from "../ai/ask";
import {
  LIBRARY_SCOPE,
  deleteModelThread,
  loadModelThreads,
  makeThreadTitle,
  newModelThread,
  renameModelThread,
  saveModelThread,
  type ModelThread,
  type ModelTurn,
} from "../ai/model-chats";
import { loadSkills, onSkills, type Skill } from "../ai/skills";
import { canRecord } from "../ai/whisper";
import { howMany } from "../core/kinds";
import { loadSemanticLinks, type IdeaBook, type SemanticLink } from "../core/ideas";
import { onDoc, readDoc } from "../core/docs";
import { allModels, asTies, disciplineName, modelInfo, setOwnDisciplines, setOwnModels, splitKey, type Passage, type Ties } from "../core/tree";
import type { LibraryBrainContext, LibrarySource, LibraryBrainLink, LibraryBrainModel, LibraryBrainThought } from "../ai/ties";
import { librarySearch } from "./library-search";
import { RichStudioAnswer } from "./model-studio";
import { useDictation, MicButton } from "./mic";
import { VoicePickerButton } from "./voice-picker";
import { books as worker, go, toast } from "./state";
import { needKey } from "./need-key";
import type { Shelves } from "../core/shelves";

const L = lang === "es" ? "es" : "en";
const readShelves = (): Shelves => { const s = readDoc("shelves") as Partial<Shelves> | null; return { names: s?.names ?? [], map: s?.map ?? {} }; };

interface BuiltinLens {
  id: string;
  name: string;
  prompt: string;
}

function builtinLenses(): BuiltinLens[] {
  return [
    { id: "lens-council", name: t("studio.lensCouncil"), prompt: t("studio.lensCouncilPrompt") },
    { id: "lens-models", name: t("studio.lensModels"), prompt: t("studio.lensModelsPrompt") },
    { id: "lens-steelman", name: t("studio.lensChallenge"), prompt: t("studio.lensChallengePrompt") },
  ];
}

export function LibraryChat({
  booksList: everything,
  initialFresh = false,
  initialPrompt = null,
  initialShelf = "",
  onSeedConsumed,
}: {
  booksList: IdeaBook[];
  initialFresh?: boolean;
  initialPrompt?: string | null;
  initialShelf?: string;
  onSeedConsumed?: () => void;
}) {
  const [threads, setThreads] = useState<ModelThread[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [input, setInput] = useState(() => initialPrompt || "");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [found, setFound] = useState<LibrarySource[] | null>(null); // what the search brought, while the answer is written
  const [renaming, setRenaming] = useState(false);
  const [renameVal, setRenameVal] = useState("");
  const [autoSpeak, setAutoSpeak] = useState(() => {
    try { return localStorage.getItem("vic:libchat:speak") === "1"; } catch { return false; }
  });

  // What the chat reads: everything, or one shelf. A conversation keeps the shelf it began with, so choosing another
  // starts a new one: an answer from one shelf is never carried on over other sources.
  const [shelves, setShelves] = useState(readShelves);
  const [pickedShelf, setPickedShelf] = useState(initialShelf);
  const activeThread = activeId ? threads.find(x => x.id === activeId) ?? null : null;
  const wantedShelf = activeThread ? activeThread.shelf ?? "" : pickedShelf;
  const shelf = shelves.names.includes(wantedShelf) ? wantedShelf : "";
  const title = shelf ? t("shelf.title", { name: shelf }) : t("studio.libraryTitle");
  const booksList = useMemo(() => shelf ? everything.filter(b => shelves.map[b.id]?.includes(shelf)) : everything, [everything, shelf, shelves]);

  // Interconnected network context loaded once & refreshed when library changes
  const [allPassages, setPassages] = useState<Passage[]>([]);
  const [ties, setTies] = useState<Ties>(() => {
    setOwnDisciplines(readDoc("mydisciplines"));
    setOwnModels(readDoc("mymodels"));
    return asTies(readDoc("ties"));
  });
  const [docTick, setDocTick] = useState(0);
  const [links, setLinks] = useState<SemanticLink[]>(() => loadSemanticLinks());
  const [allThoughts, setThoughts] = useState<LibraryBrainThought[]>([]);
  const [mentors, setMentors] = useState<string[]>([]);
  const { passages, thoughts } = useMemo(() => {
    if (!shelf) return { passages: allPassages, thoughts: allThoughts };
    const ids = new Set(booksList.map(b => b.id)), titles = new Set(booksList.map(b => b.title));
    return { passages: allPassages.filter(p => ids.has(p.book)), thoughts: allThoughts.filter(x => x.from && titles.has(x.from)) };
  }, [allPassages, allThoughts, booksList, shelf]);
  const [showAllSrcBooks, setShowAllSrcBooks] = useState(false);
  const [showAllSrcMentors, setShowAllSrcMentors] = useState(false);

  // Saved prompts (Skills) + built-in whole-library lenses
  const [userSkills, setUserSkills] = useState<Skill[]>(() => loadSkills(L));
  const [activeLens, setActiveLens] = useState<{ id: string; name: string; prompt: string } | null>(null);

  // Live Talk voice conversation modal
  const [talking, setTalking] = useState(false);
  const [VoiceModal, setVoiceModal] = useState<typeof import("./voice-chat").VoiceChat | null>(null);

  const stopRef = useRef<AbortController | null>(null), writing = useRef(""); // the thread an answer is being written in
  const bodyRef = useRef<HTMLDivElement>(null);
  const sourcesBtnRef = useRef<HTMLButtonElement>(null);
  const stickBottom = useRef(true);
  const dictation = useDictation({ text: input, setText: setInput });

  useEffect(() => onSkills(() => setUserSkills(loadSkills(L))), []);
  useEffect(() => onDoc(k => {
    if (k === "mydisciplines") setOwnDisciplines(readDoc("mydisciplines"));
    if (k === "mymodels") setOwnModels(readDoc("mymodels"));
    if (k === "ties" || k === "mymodels" || k === "mydisciplines") {
      setTies(asTies(readDoc("ties")));
      setDocTick(n => n + 1);
    }
    if (k === "links") setLinks(loadSemanticLinks());
    if (k === "shelves") setShelves(readShelves());
  }), []);

  useEffect(() => {
    let alive = true;
    loadModelThreads(LIBRARY_SCOPE)
      .then(list => {
        if (!alive) return;
        setThreads(list);
        if (initialFresh || initialPrompt || initialShelf || list.length === 0) setActiveId(null);
        else setActiveId(list[0].id);
        setLoaded(true);
      })
      .catch(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, [initialFresh]);

  useEffect(() => {
    if (!loaded) return;
    if (!initialPrompt) { if (initialShelf) onSeedConsumed?.(); return; }
    setActiveId(null);
    setInput(initialPrompt);
    onSeedConsumed?.();
    // Auto-synthesize on tap when an AI provider is ready; otherwise leave the prompt ready in the box.
    void import("../ai/providers").then(p => {
      if (p.activeRoute()) void send(initialPrompt);
    }).catch(() => {});
  }, [initialPrompt, loaded]);

  useEffect(() => {
    let alive = true;
    setLinks(loadSemanticLinks());
    Promise.all([
      worker.call("wiserSource").then(s => s.items).catch(() => [] as Passage[]),
      import("../wiser/data").then(m => m.readAll()).catch(() => ({ thoughts: [], prefs: { people: [] as string[] } })),
    ]).then(([ps, wiser]) => {
      if (!alive) return;
      setPassages(ps);
      setMentors((wiser.prefs?.people || []).filter(Boolean));
      setThoughts(
        wiser.thoughts
          .filter(x => x.text.trim().length > 0)
          .map(x => ({
            text: x.text,
            from: x.from,
            by: x.by,
            tags: x.tags,
          })),
      );
    });
    return () => { alive = false; };
  }, [everything.length]);

  useEffect(() => () => {
    stopRef.current?.abort();
  }, []);

  const brainModels: LibraryBrainModel[] = useMemo(() => {
    const passageById = new Map(passages.map(p => [p.id, p]));
    const booksByModel = new Map<string, Set<string>>();
    for (const [k, tie] of Object.entries(ties)) {
      if (tie.s === "rejected") continue;
      const { mark, model } = splitKey(k);
      const p = passageById.get(mark);
      if (!p) continue;
      const set = booksByModel.get(model) ?? new Set<string>();
      set.add(p.title);
      booksByModel.set(model, set);
    }
    const catalog = allModels(L);
    const out: LibraryBrainModel[] = [];
    const seen = new Set<string>();
    for (const m of catalog) {
      seen.add(m.id);
      out.push({
        id: m.id,
        name: m.name,
        discipline: disciplineName(m.d, L),
        line: m.line,
        books: [...(booksByModel.get(m.id) ?? [])],
      });
    }
    for (const [mid, bset] of booksByModel) {
      if (seen.has(mid)) continue;
      const info = modelInfo(mid, L);
      if (!info) continue;
      out.push({
        id: mid,
        name: info.name,
        discipline: disciplineName(info.d, L),
        line: info.line,
        books: [...bset],
      });
    }
    return out;
  }, [passages, ties, docTick]);

  const brainLinks: LibraryBrainLink[] = useMemo(() => {
    const titleById = new Map(booksList.map(b => [b.id, b.title]));
    return links
      .filter(l => l.status === "accepted" && (!shelf || (titleById.has(l.from) && titleById.has(l.to))))
      .map(l => ({
        from: titleById.get(l.from) || l.from,
        to: titleById.get(l.to) || l.to,
        rel: l.relation,
        note: l.reason,
      }));
  }, [links, booksList, shelf]);

  const activeModelCount = useMemo(() => brainModels.filter(m => m.books.length > 0).length, [brainModels]);

  const buildBrainContext = (spoken = false): LibraryBrainContext => ({
    books: booksList.map(b => ({ id: b.id, title: b.title, author: b.author, kind: b.kind, tags: b.tags, language: b.language })),
    passages,
    models: brainModels,
    links: brainLinks,
    thoughts,
    mentors: shelf ? [] : mentors,
    shelf,
    skill: activeLens ? { name: activeLens.name, prompt: activeLens.prompt } : null,
    spoken,
    search: librarySearch(booksList.map(b => ({ id: b.id, title: b.title, author: b.author, kind: b.kind, tags: b.tags, language: b.language }))),
  });

  const turns: ModelTurn[] = activeThread?.turns ?? [];

  useEffect(() => {
    const el = bodyRef.current;
    if (el && stickBottom.current) el.scrollTop = el.scrollHeight;
  }, [turns.length, draft]);

  const onBodyScroll = () => {
    const el = bodyRef.current;
    if (!el) return;
    stickBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
  };

  async function send(question: string, customTitle?: string) {
    const q = question.trim();
    if (!q || busy || stopRef.current) return;
    const ac = new AbortController();
    stopRef.current = ac;
    if (autoSpeak) wakeVoice();
    const { activeRoute } = await import("../ai/providers");
    const r = activeRoute();
    if (!r) { stopRef.current = null; needKey(); return; }

    stickBottom.current = true;
    setBusy(true);
    setDraft(""); setFound(null);
    setInput("");

    const now = Date.now();
    const baseThread: ModelThread = activeThread ?? newModelThread(
      customTitle || makeThreadTitle(q, title),
      shelf,
    );
    const userTurn: ModelTurn = { role: "user", content: q, at: now };
    const historyForAi = baseThread.turns
      .filter(x => !x.error && x.content.trim())
      .map(x => ({ role: x.role, content: x.role === "assistant" ? namedCites(extractFollowUps(x.content).body, x.sources) : x.content }));

    const pendingThread: ModelThread = {
      ...baseThread,
      updatedAt: now,
      turns: [...baseThread.turns, userTurn],
    };
    setActiveId(pendingThread.id); writing.current = pendingThread.id;
    const gone = () => writing.current !== pendingThread.id; // removed while it was answered: it is not written back
    setThreads(prev => [pendingThread, ...prev.filter(x => x.id !== pendingThread.id)]);

    let acc = "";
    let speechQ: import("../ai/speak").SpeechQueue | null = null;
    if (autoSpeak) {
      const sp = await import("../ai/speak");
      speechQ = sp.createSpeechStream(L, { title: pendingThread.title || t("studio.libraryTitle"), sourceId: `libchat:${pendingThread.id}:${pendingThread.turns.length}` });
    }

    try {
      const tiesMod = await import("../ai/ties");
      const answer = await tiesMod.askLibrary(
        r.route, r.key,
        buildBrainContext(false),
        historyForAi, q, L,
        delta => {
          acc += delta;
          setDraft(acc);
          if (speechQ && !acc.includes("FOLLOWUPS:")) speechQ.pushDelta(delta);
        },
        ac.signal,
        found => setFound(found),
      );
      void speechQ?.finish();
      const finished: ModelThread = {
        ...pendingThread,
        updatedAt: Date.now(),
        turns: [...pendingThread.turns, { role: "assistant", content: answer.text, at: Date.now(), sources: answer.sources }],
      };
      if (gone()) return;
      const saved = await saveModelThread(LIBRARY_SCOPE, finished);
      setThreads(saved);
    } catch (e) {
      speechQ?.cancel();
      const aborted = ac.signal.aborted;
      const errText = aborted
        ? t("studio.stopped")
        : (e instanceof Error && e.message ? e.message : t("ideas.aiFailed"));
      const partial = acc.trim();
      const errored: ModelThread = {
        ...pendingThread,
        updatedAt: Date.now(),
        turns: [...pendingThread.turns, { role: "assistant", content: partial, at: Date.now(), error: errText }],
      };
      if (gone()) return;
      const saved = await saveModelThread(LIBRARY_SCOPE, errored);
      setThreads(saved);
    } finally {
      stopRef.current = null;
      setDraft("");
      setBusy(false);
    }
  }

  async function appendSpokenTurn(userText: string, assistantText: string) {
    const now = Date.now();
    const baseThread: ModelThread = activeThread ?? newModelThread(makeThreadTitle(userText, title), shelf);
    const updated: ModelThread = {
      ...baseThread,
      updatedAt: now,
      turns: [
        ...baseThread.turns,
        { role: "user", content: userText, at: now },
        { role: "assistant", content: assistantText, at: now + 1 },
      ],
    };
    const saved = await saveModelThread(LIBRARY_SCOPE, updated);
    setThreads(saved);
    setActiveId(updated.id);
  }

  async function branchFrom(turnIdx: number) {
    if (!activeThread || busy) return;
    const sliced = activeThread.turns.slice(0, turnIdx + 1);
    const forked = newModelThread(`${activeThread.title.slice(0, 38)} (${t("studio.branchTag")})`, activeThread.shelf);
    forked.turns = sliced;
    const saved = await saveModelThread(LIBRARY_SCOPE, forked);
    setThreads(saved);
    setActiveId(forked.id);
    toast(t("studio.branched"));
  }

  async function removeThread(tid: string) {
    if (busy && writing.current === tid) { writing.current = ""; stopRef.current?.abort(); }
    const { threads: next, removed } = await deleteModelThread(LIBRARY_SCOPE, tid);
    setThreads(next);
    setActiveId(cur => (cur === tid ? (next[0]?.id ?? null) : cur));
    setRenaming(false);
    if (removed) {
      toast(t("studio.threadDeleted"), {
        action: {
          label: t("wiser.undo"),
          run: () => {
            void saveModelThread(LIBRARY_SCOPE, removed).then(restored => {
              setThreads(restored);
              setActiveId(removed.id);
            });
          },
        },
      });
    }
  }

  async function commitRename() {
    if (!activeThread || !renameVal.trim()) { setRenaming(false); return; }
    const next = await renameModelThread(LIBRARY_SCOPE, activeThread.id, renameVal);
    setThreads(next);
    setRenaming(false);
  }

  async function saveInsightToWiser(raw: string) {
    const body = extractFollowUps(raw).body.replace(/^#+\s*/gm, "").replace(/\*\*/g, "").trim();
    if (!body) return;
    const [{ putThought }, { dayOf }] = await Promise.all([import("../wiser/data"), import("../wiser/budget")]);
    const now = Date.now();
    await putThought({
      id: `lb-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      text: body.slice(0, 1180),
      from: activeThread?.title || t("studio.libraryTitle"),
      domain: "Library",
      tags: activeLens ? ["Library", activeLens.name] : ["Library"],
      kind: "note",
      src: "ideas",
      day: dayOf(now),
      made: now,
    });
    toast(t("studio.savedInsight"));
  }

  async function copyAnswer(raw: string) {
    try {
      await navigator.clipboard.writeText(extractFollowUps(raw).body);
      toast(t("studio.copied"));
    } catch { /* ignore */ }
  }

  const lenses = useMemo(() => {
    const base = builtinLenses();
    const seen = new Set(base.map(x => x.name.toLowerCase()));
    const extra = userSkills
      .filter(s => !seen.has(s.name.toLowerCase()))
      .map(s => ({ id: s.id, name: s.name, prompt: s.prompt }));
    return [...base, ...extra];
  }, [userSkills]);

  const starters = [
    { label: t("studio.libSynth"), prompt: shelf ? t("shelf.synthPrompt", { name: shelf }) : t("studio.libSynthPrompt") },
    { label: t("studio.libDisagree"), prompt: shelf ? t("shelf.disagreePrompt", { name: shelf }) : t("studio.libDisagreePrompt") },
    { label: t("studio.libAction"), prompt: shelf ? t("shelf.actionPrompt", { name: shelf }) : t("studio.libActionPrompt") },
    { label: t("studio.libTest"), prompt: shelf ? t("shelf.testPrompt", { name: shelf }) : t("studio.libTestPrompt") },
  ];

  return (
    <section class="libchat" aria-label={t("studio.libraryTitle")}>
      <aside class={`libchat-rail ${sidebarOpen ? "open" : ""}`} aria-label={t("studio.threadsLabel")}>
        <div class="libchat-rail-top">
          <button
            type="button"
            class="btn small"
            style="flex:1"
            onClick={() => { if (!busy) { setPickedShelf(shelf); setActiveId(null); setRenaming(false); setSidebarOpen(false); } }}
          >
            + {t("studio.newThread")}
          </button>
          <button
            type="button"
            class="gctl libchat-rail-close"
            aria-label={t("reader.close")}
            onClick={() => setSidebarOpen(false)}
          >
            <Icon d={ICON.close} size={20} />
          </button>
        </div>

        <div class="libchat-rail-list" role="tablist" aria-label={t("studio.threadsLabel")}>
          {threads.length === 0 ? (
            <p class="muted small" style="padding:10px 8px;margin:0">{t("studio.noThreadsYet")}</p>
          ) : (
            threads.map(th => {
              const on = activeId === th.id;
              return (
                <div key={th.id} class={`libchat-item ${on ? "on" : ""}`}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={on}
                    class="libchat-item-btn"
                    onClick={() => { if (!busy) { setActiveId(th.id); setRenaming(false); setSidebarOpen(false); } }}
                  >
                    <span class="libchat-item-title">{th.title || t("studio.untitled")}</span>
                    <small class="muted">{th.shelf ? `${th.shelf} · ` : ""}{Math.ceil(th.turns.length / 2)}</small>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {activeThread && (
          <div class="libchat-rail-foot">
            <button
              type="button"
              class="link small"
              onClick={() => { setRenameVal(activeThread.title); setRenaming(true); setSidebarOpen(false); }}
            >
              {t("studio.rename")}
            </button>
            <button
              type="button"
              class="link small danger"
              onClick={() => { setSidebarOpen(false); void removeThread(activeThread.id); }}
            >
              {t("studio.deleteThread")}
            </button>
          </div>
        )}
      </aside>

      {sidebarOpen && <div class="libchat-rail-scrim" onClick={() => setSidebarOpen(false)} />}

      <div class="libchat-main">
        <header class="libchat-head">
          <div class="libchat-head-left">
            {shelves.names.length > 0 && <label class="chip small scope" title={t("shelf.scope")}><Icon d={ICON.shelf} size={16} /><span>{shelf || t("shelf.everything")}</span><Icon d="M7 10l5 5 5-5" size={14} />
              <select aria-label={t("shelf.scope")} value={shelf} disabled={busy} onChange={e => { setPickedShelf((e.target as HTMLSelectElement).value); setActiveId(null); setRenaming(false); }}>
                <option value="">{t("shelf.everything")}</option>{shelves.names.map(n => <option key={n} value={n}>{n}</option>)}
              </select></label>}
{threads.length > 0 && <button
              type="button"
              class="chip small libchat-hist-btn"
              onClick={() => setSidebarOpen(o => !o)}
            >
              {t("studio.chatsBtn", { n: threads.length })}
            </button>}
            {activeThread && (
              <button
                type="button"
                class="chip small libchat-mob-new"
                aria-label={t("studio.newThread")}
                title={t("studio.newThread")}
                onClick={() => { if (!busy) { setPickedShelf(shelf); setActiveId(null); setRenaming(false); } }}
              >
                <Icon d={ICON.add} size={15} w={2.2} />
              </button>
            )}
            <button
              ref={sourcesBtnRef}
              type="button"
              class={`chip small libchat-ctx-pill ${showSources ? "on" : ""}`}
              aria-expanded={showSources}
              onClick={() => setShowSources(s => !s)}
            >
              {t("studio.sources")}
            </button>
          </div>
          <div class="row" style="gap:6px;flex-wrap:nowrap">
            {activeThread && !renaming && (
              <>
                <button type="button" class="link small libchat-desk-act" onClick={() => { setRenameVal(activeThread.title); setRenaming(true); }}>
                  {t("studio.rename")}
                </button>
                <button type="button" class="link small danger libchat-desk-act" onClick={() => void removeThread(activeThread.id)}>
                  {t("studio.deleteThread")}
                </button>
              </>
            )}
            <VoicePickerButton />
          </div>
        </header>

        {renaming && activeThread && (
          <form class="studio-tbar" onSubmit={e => { e.preventDefault(); void commitRename(); }}>
            <input
              type="text"
              value={renameVal}
              maxLength={80}
              ref={focusOnce}
              style="flex:1;min-width:0"
              onInput={e => setRenameVal((e.target as HTMLInputElement).value)}
            />
            <button type="submit" class="btn small">{t("wiser.nuggetSave")}</button>
            <button type="button" class="link small" onClick={() => setRenaming(false)}>{t("reader.close")}</button>
          </form>
        )}

        {showSources && (
          <Sheet title={t("studio.sources")} from={sourcesBtnRef.current} onClose={() => setShowSources(false)}>
            {close => (
              <div class="libchat-src-sheet">
                <div class="libchat-src-sec">
                  <b class="small">{t("studio.srcBooks", { n: booksList.length })}</b>
                  <div class="libchat-src-chips">
                    {(showAllSrcBooks ? booksList : booksList.slice(0, 12)).map(b => (
                      <button key={b.id} type="button" class="chip small" onClick={() => close(() => go(`/book/${b.id}`))}>
                        {b.title.length > 28 ? b.title.slice(0, 27) + "…" : b.title}
                      </button>
                    ))}
                    {booksList.length > 12 && (
                      <button type="button" class="link small" onClick={() => setShowAllSrcBooks(v => !v)}>
                        {showAllSrcBooks ? t("studio.showLess") : `+${booksList.length - 12}`}
                      </button>
                    )}
                  </div>
                </div>
                <div class="sh-line" />
                <div class="libchat-src-sec">
                  <b class="small">{t("studio.srcNetwork", { models: activeModelCount, links: brainLinks.length, thoughts: thoughts.length })}</b>
                  {!shelf && mentors.length > 0 && (
                    <p class="muted small" style="margin:6px 0 0;line-height:1.5">
                      <b>{t("studio.srcMentors", { n: mentors.length })}</b> {(showAllSrcMentors ? mentors : mentors.slice(0, 8)).join(", ")}
                      {mentors.length > 8 && (
                        <>
                          {" "}
                          <button type="button" class="link small" onClick={() => setShowAllSrcMentors(v => !v)}>
                            {showAllSrcMentors ? t("studio.showLess") : `+${mentors.length - 8}`}
                          </button>
                        </>
                      )}{" "}
                      <button type="button" class="link small" onClick={() => close(() => go("/settings#wiser"))}>{t("skills.edit")}</button>
                    </p>
                  )}
                </div>
                <div class="sh-line" />
                <Row
                  icon={ICON.listen}
                  label={t("voice.autoSpeak")}
                  on={autoSpeak}
                  onClick={() => {
                    const next = !autoSpeak; setAutoSpeak(next);
                    try { localStorage.setItem("vic:libchat:speak", next ? "1" : "0"); } catch { /* ignore */ }
                    if (!next) void import("../ai/speak").then(m => m.stopSpeaking()).catch(console.warn);
                  }}
                />
                <p class="sh-note" style="margin-top:4px">{t("studio.srcHint")}</p>
              </div>
            )}
          </Sheet>
        )}

        <div class="libchat-lenses" aria-label={t("studio.lensLabel")}>
          {lenses.map(sk => {
            const on = activeLens?.id === sk.id;
            return (
              <button
                key={sk.id}
                type="button"
                class={`chip small ${on ? "on" : ""}`}
                aria-pressed={on}
                onClick={() => setActiveLens(cur => (cur?.id === sk.id ? null : sk))}
              >
                {sk.name}
              </button>
            );
          })}
          <button type="button" class="link small" style="flex:0 0 auto" onClick={() => go("/settings#skills")}>
            {t("skills.editLink")}
          </button>
        </div>

        <div class="libchat-body" ref={bodyRef} onScroll={onBodyScroll} aria-live="polite">
          <div class="libchat-stream">
            {!loaded ? (
              <p class="muted small">{t("chat.loading")}</p>
            ) : turns.length === 0 && !busy ? (
              <div class="libchat-empty">
                <h2>{title}</h2>
                <p class="muted">{shelf ? t("shelf.intro", { what: howMany(booksList) }) : t("studio.brainIntro")}</p>
                <div class="libchat-starters">
                  {starters.map(s => (
                    <button key={s.label} type="button" class="libchat-starter" onClick={() => void send(s.prompt, s.label)}>
                      <b>{s.label}</b>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {turns.map((turn, idx) => {
                  if (turn.role === "user") {
                    return (
                      <div key={idx} class="turn me">
                        <p>{turn.content}</p>
                      </div>
                    );
                  }
                  const parsed = turn.content ? extractFollowUps(turn.content) : { body: "", followUps: [] };
                  const isLatest = idx === turns.length - 1 && !busy;
                  return (
                    <div key={idx} class="turn ai">
                      {parsed.body && (
                        <RichStudioAnswer
                          text={parsed.body}
                          booksList={booksList}
                          onOpenBook={bid => go(`/book/${bid}`)}
                          sources={turn.sources}
                        />
                      )}
                      {parsed.body && (
                        <div class="row ans-tools">
                          <SpeakButton
                            text={parsed.body}
                            lang={L}
                            title={activeThread?.title || t("studio.libraryTitle")}
                            sourceId={`libchat:${activeThread?.id || "new"}:${idx}`}
                          />
                          <button type="button" class="link small" onClick={() => void saveInsightToWiser(namedCites(turn.content, turn.sources))}>
                            {t("studio.saveInsight")}
                          </button>
                          <button type="button" class="link small" onClick={() => void copyAnswer(namedCites(turn.content, turn.sources))}>
                            {t("studio.copy")}
                          </button>
                          <button type="button" class="link small" onClick={() => void branchFrom(idx)}>
                            {t("studio.branch")}
                          </button>
                        </div>
                      )}
                      {turn.error && (
                        <p class="err small">
                          {turn.error}{" "}
                          {isLatest && turns[idx - 1]?.role === "user" && (
                            <button type="button" class="link small" onClick={() => void send(turns[idx - 1].content)}>
                              {t("chat.tryAgain")}
                            </button>
                          )}
                        </p>
                      )}
                      {isLatest && parsed.followUps.length > 0 && (
                        <div class="row quickprompts followups">
                          {parsed.followUps.map((fq, fi) => (
                            <button key={fi} type="button" class="chip small" onClick={() => void send(fq)}>
                              {fq}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                {busy && (
                  <div class="turn ai">
                    {draft
                      ? <RichStudioAnswer text={extractFollowUps(draft).body} booksList={booksList} sources={found ?? undefined} />
                      : <p class="muted thinking">{found ? t("studio.reading", { n: found.length, of: new Set(found.map(x => x.book)).size }) : t("studio.searching", { n: booksList.length })}</p>}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        <form class="libchat-composer" onSubmit={e => { e.preventDefault(); void send(input); }}>
          <div class="libchat-composer-box askfield">
            <textarea
              rows={1}
              value={input}
              disabled={busy}
              placeholder={activeLens ? t("studio.usingLens", { name: activeLens.name }) : shelf ? t("shelf.placeholder", { name: shelf }) : t("studio.askLibraryPlaceholder")}
              aria-label={t("chat.question")}
              onInput={e => setInput((e.target as HTMLTextAreaElement).value)}
              onKeyDown={e => {
                if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
                  e.preventDefault();
                  void send(input);
                }
              }}
            />
            <div class="row">
              <MicButton d={dictation} />
              {canRecord() && (
                <button
                  type="button"
                  class="icon libchat-talk-btn"
                  aria-label={t("voice.talk")}
                  title={t("studio.talkHint")}
                  onClick={async () => {
                    wakeVoice(); if (!VoiceModal) { const m = await import("./voice-chat"); setVoiceModal(() => m.VoiceChat); }
                    setTalking(true);
                  }}
                >
                  <Icon d={ICON.voice} size={20} />
                </button>
              )}
              <span class="grow" />
              {busy
                ? <button type="button" class="btn ghost small" onClick={() => stopRef.current?.abort()}>{t("chat.stop")}</button>
                : <button type="submit" class="btn send" aria-label={t("tree.askSend")} disabled={!input.trim()}><Icon d={ICON.send} size={20} w={2.2} /></button>}
            </div>
          </div>
        </form>
      </div>

      {talking && VoiceModal && (
        <VoiceModal
          lang={L}
          custom={{
            title,
            subtitle: activeLens
              ? activeLens.name
              : t("studio.networkStats", { books: booksList.length, notes: passages.length, models: activeModelCount || brainModels.length }),
            history: turns
              .filter(x => !x.error && x.content.trim())
              .map(x => ({ role: x.role, content: x.role === "assistant" ? namedCites(extractFollowUps(x.content).body, x.sources) : x.content })),
            onAsk: async (q, history, onDelta, signal) => {
              const [{ activeRoute }, tiesMod] = await Promise.all([import("../ai/providers"), import("../ai/ties")]);
              const r = activeRoute();
              if (!r) throw new Error(t("ideas.aiNeedKey"));
              return tiesMod.askLibrary(r.route, r.key, buildBrainContext(true), history, q, L, onDelta, signal).then(a => a.text);
            },
            onTurn: (u, a) => { void appendSpokenTurn(u, a); },
          }}
          onClose={() => setTalking(false)}
        />
      )}
    </section>
  );
}
