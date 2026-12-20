// Mental Model & Library Studio: focused, spacious slide-over workspace for deep AI exploration of any
// mental model with persistent multi-thread conversations, rich markdown/math/diagram rendering,
// clickable library citations, Saved Prompts (Skills), live Voice Conversation (Talk), Voice Picker,
// clickable follow-ups, Listen aloud, Save insight to Wiser, dictation, branching, and Undo on delete.
import { useEffect, useRef, useState } from "preact/hooks";
import { SpeakControls } from "./speak-controls";
import { t, lang } from "../core/i18n";
import { renderAnswer, hasMath, type KatexLike } from "../ai/render";
import { extractFollowUps } from "../ai/ask";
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
import type { IdeaBook } from "../core/ideas";
import type { Passage } from "../core/tree";
import { useDictation, MicButton } from "./mic";
import { VoicePickerButton } from "./voice-picker";
import { toast, go, BASE } from "./state";

const L = lang === "es" ? "es" : "en";

let studioKatex: KatexLike | null = null;
let studioKatexP: Promise<KatexLike> | null = null;
function loadStudioKatex(): Promise<KatexLike> {
  if (studioKatex) return Promise.resolve(studioKatex);
  return studioKatexP ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([k]) => {
    const mod = k as unknown as { default?: KatexLike } & Partial<KatexLike>;
    studioKatex = (mod.default && typeof mod.default.renderToString === "function" ? mod.default : mod) as KatexLike;
    return studioKatex;
  }).catch(e => {
    studioKatexP = null;
    throw e;
  });
}

const normTitle = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();

// Shared rich Markdown + KaTeX + SVG diagram renderer with clickable [Book Title] library citations.
// Uses DOM text-node replacement (never raw innerHTML) to turn matching [Title] references into safe jump buttons.
export function RichStudioAnswer({
  text,
  booksList = [],
  onOpenBook,
}: {
  text: string;
  booksList?: { id: string; title: string }[];
  onOpenBook?: (bookId: string) => void;
}) {
  const [kx, setKx] = useState<KatexLike | null>(() => studioKatex);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!kx && hasMath(text)) {
      if (studioKatex) setKx(() => studioKatex);
      else loadStudioKatex().then(k => setKx(() => k)).catch(() => {});
    }
  }, [text, kx]);

  const html = renderAnswer(text, { katex: kx });

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !booksList.length) return;
    const byTitle = new Map<string, { id: string; title: string }>();
    for (const b of booksList) {
      const n = normTitle(b.title);
      if (n.length >= 3) byTitle.set(n, b);
    }
    if (!byTitle.size) return;

    const findBook = (label: string) => {
      const n = normTitle(label.replace(/\s+by\s+.+$/i, ""));
      if (!n || n.length < 3) return null;
      const exact = byTitle.get(n);
      if (exact) return exact;
      for (const [k, b] of byTitle) {
        if (k.startsWith(n) || n.startsWith(k)) return b;
      }
      return null;
    };

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let cur: Node | null;
    while ((cur = walker.nextNode())) {
      const parent = cur.parentElement;
      if (!parent || parent.closest("code, pre, .katex, button, a, svg")) continue;
      if (cur.nodeValue && cur.nodeValue.includes("[")) nodes.push(cur as Text);
    }
    for (const tn of nodes) {
      const val = tn.nodeValue || "";
      const re = /\[([^\[\]\n]{3,90})\]/g;
      let last = 0;
      let m: RegExpExecArray | null;
      let frag: DocumentFragment | null = null;
      while ((m = re.exec(val))) {
        const hit = findBook(m[1]);
        if (!hit) continue;
        if (!frag) frag = document.createDocumentFragment();
        if (m.index > last) frag.appendChild(document.createTextNode(val.slice(last, m.index)));
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "cite";
        btn.textContent = hit.title.length > 32 ? hit.title.slice(0, 31) + "…" : hit.title;
        btn.title = hit.title;
        btn.onclick = () => {
          if (onOpenBook) onOpenBook(hit.id);
          else go(`/book/${hit.id}`);
        };
        frag.appendChild(btn);
        last = m.index + m[0].length;
      }
      if (frag) {
        if (last < val.length) frag.appendChild(document.createTextNode(val.slice(last)));
        tn.replaceWith(frag);
      }
    }
  }, [html, booksList, onOpenBook]);

  return <div ref={rootRef} class="answer" dangerouslySetInnerHTML={{ __html: html }} />;
}

export type StudioTarget =
  | {
      kind: "model";
      model: { id: string; name: string; line: string; discipline: string };
      tied: Passage[];
    }
  | {
      kind: "library";
      passages: Passage[];
      modelNames: string[];
    };

export function ModelStudio({
  target,
  booksList,
  startFresh = false,
  onCountChange,
  onClose,
}: {
  target: StudioTarget;
  booksList: IdeaBook[];
  startFresh?: boolean;
  onCountChange?: (scopeId: string, count: number) => void;
  onClose: () => void;
}) {
  const scopeId = target.kind === "model" ? target.model.id : LIBRARY_SCOPE;
  const [threads, setThreads] = useState<ModelThread[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameVal, setRenameVal] = useState("");
  const [skills, setSkills] = useState<Skill[]>(() => loadSkills(L));
  const [activeSkill, setActiveSkill] = useState<Skill | null>(null);
  const [talking, setTalking] = useState(false);
  const [VoiceModal, setVoiceModal] = useState<typeof import("./voice-chat").VoiceChat | null>(null);
  const stopRef = useRef<AbortController | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const stickBottom = useRef(true);
  const dictation = useDictation({ text: input, setText: setInput });

  useEffect(() => onSkills(() => setSkills(loadSkills(L))), []);

  useEffect(() => {
    let alive = true;
    setLoaded(false);
    setRenaming(false);
    loadModelThreads(scopeId)
      .then(list => {
        if (!alive) return;
        setThreads(list);
        if (startFresh || list.length === 0) setActiveId(null);
        else setActiveId(list[0].id);
        setLoaded(true);
      })
      .catch(() => { if (alive) setLoaded(true); });
    return () => {
      alive = false;
      stopRef.current?.abort();
    };
  }, [scopeId, startFresh]);

  const closeClean = () => {
    stopRef.current?.abort();
    if (history.state?.vicStudio) history.back();
    else onClose();
  };
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (!history.state?.vicStudio) history.pushState({ ...(history.state || {}), vicStudio: true }, "", location.href);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !talking) closeClean(); };
    const onPop = () => {
      stopRef.current?.abort();
      onClose();
    };
    addEventListener("keydown", onKey);
    addEventListener("popstate", onPop);
    return () => {
      document.body.style.overflow = prevOverflow;
      removeEventListener("keydown", onKey);
      removeEventListener("popstate", onPop);
    };
  }, [talking]);

  const activeThread = activeId ? threads.find(x => x.id === activeId) ?? null : null;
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
    if (!q || busy) return;
    const { activeRoute } = await import("../ai/providers");
    const r = activeRoute();
    if (!r) { toast(t("ideas.aiNeedKey")); return; }

    const ac = new AbortController();
    stopRef.current = ac;
    stickBottom.current = true;
    setBusy(true);
    setDraft("");
    setInput("");

    const now = Date.now();
    const baseThread: ModelThread = activeThread ?? newModelThread(
      customTitle || makeThreadTitle(q, target.kind === "model" ? target.model.name : t("studio.libraryTitle")),
    );
    const userTurn: ModelTurn = { role: "user", content: q, at: now };
    const historyForAi = baseThread.turns
      .filter(x => !x.error && x.content.trim())
      .map(x => ({ role: x.role, content: x.role === "assistant" ? extractFollowUps(x.content).body : x.content }));

    const pendingThread: ModelThread = {
      ...baseThread,
      updatedAt: now,
      turns: [...baseThread.turns, userTurn],
    };
    setActiveId(pendingThread.id);
    setThreads(prev => [pendingThread, ...prev.filter(x => x.id !== pendingThread.id)]);

    let acc = "";
    try {
      const tiesMod = await import("../ai/ties");
      const answer = target.kind === "model"
        ? await tiesMod.askAboutModel(
            r.route, r.key, target.model, target.tied,
            booksList.map(b => ({ title: b.title, author: b.author })),
            historyForAi, q, L,
            delta => { acc += delta; setDraft(acc); },
            ac.signal,
            { skill: activeSkill },
          )
        : await tiesMod.askLibrary(
            r.route, r.key,
            {
              books: booksList.map(b => ({ id: b.id, title: b.title, author: b.author, kind: b.kind, tags: b.tags })),
              passages: target.passages,
              models: target.modelNames.map(name => ({ id: name, name, discipline: "", line: "", books: [] })),
              skill: activeSkill,
            },
            historyForAi, q, L,
            delta => { acc += delta; setDraft(acc); },
            ac.signal,
          );
      const finished: ModelThread = {
        ...pendingThread,
        updatedAt: Date.now(),
        turns: [...pendingThread.turns, { role: "assistant", content: answer, at: Date.now() }],
      };
      const saved = await saveModelThread(scopeId, finished);
      setThreads(saved);
      setActiveId(finished.id);
      onCountChange?.(scopeId, saved.length);
    } catch (e) {
      const aborted = ac.signal.aborted;
      const errText = aborted
        ? t("studio.stopped")
        : (e instanceof Error && e.message ? e.message : t("ideas.aiFailed"));
      const partial = acc.trim();
      const errored: ModelThread = {
        ...pendingThread,
        updatedAt: Date.now(),
        turns: [
          ...pendingThread.turns,
          { role: "assistant", content: partial, at: Date.now(), error: errText },
        ],
      };
      const saved = await saveModelThread(scopeId, errored);
      setThreads(saved);
      setActiveId(errored.id);
      onCountChange?.(scopeId, saved.length);
    } finally {
      stopRef.current = null;
      setDraft("");
      setBusy(false);
    }
  }

  async function appendSpokenTurn(userText: string, assistantText: string) {
    const now = Date.now();
    const baseThread: ModelThread = activeThread ?? newModelThread(
      makeThreadTitle(userText, target.kind === "model" ? target.model.name : t("studio.libraryTitle")),
    );
    const updated: ModelThread = {
      ...baseThread,
      updatedAt: now,
      turns: [
        ...baseThread.turns,
        { role: "user", content: userText, at: now },
        { role: "assistant", content: assistantText, at: now + 1 },
      ],
    };
    const saved = await saveModelThread(scopeId, updated);
    setThreads(saved);
    setActiveId(updated.id);
    onCountChange?.(scopeId, saved.length);
  }

  async function removeThread(tid: string) {
    if (busy) stopRef.current?.abort();
    const { threads: next, removed } = await deleteModelThread(scopeId, tid);
    setThreads(next);
    setActiveId(cur => (cur === tid ? (next[0]?.id ?? null) : cur));
    setRenaming(false);
    onCountChange?.(scopeId, next.length);
    if (removed) {
      toast(t("studio.threadDeleted"), {
        action: {
          label: t("wiser.undo"),
          run: () => {
            void saveModelThread(scopeId, removed).then(restored => {
              setThreads(restored);
              setActiveId(removed.id);
              onCountChange?.(scopeId, restored.length);
            });
          },
        },
      });
    }
  }

  async function commitRename() {
    if (!activeThread || !renameVal.trim()) { setRenaming(false); return; }
    const next = await renameModelThread(scopeId, activeThread.id, renameVal);
    setThreads(next);
    setRenaming(false);
  }

  async function saveInsightToWiser(raw: string) {
    const body = extractFollowUps(raw).body.replace(/^#+\s*/gm, "").replace(/\*\*/g, "").trim();
    if (!body) return;
    const [{ putThought }, { dayOf }] = await Promise.all([import("../wiser/data"), import("../wiser/budget")]);
    const now = Date.now();
    const tags = target.kind === "model"
      ? [target.model.discipline, target.model.name].filter(Boolean)
      : ["Library"];
    await putThought({
      id: `ms-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      text: body.slice(0, 1180),
      from: target.kind === "model" ? target.model.name : t("studio.libraryTitle"),
      by: target.kind === "model" ? target.model.discipline : undefined,
      domain: tags[0],
      tags,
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

  const starters: { label: string; prompt: string }[] = target.kind === "model"
    ? [
        { label: t("studio.starterExplain"), prompt: t("tree.explainPrompt") },
        { label: t("studio.starterLibrary"), prompt: t("studio.starterLibraryPrompt") },
        { label: t("studio.starterFails"), prompt: t("studio.starterFailsPrompt") },
        { label: t("studio.starterChecklist"), prompt: t("studio.starterChecklistPrompt") },
      ]
    : [
        { label: t("studio.libSynth"), prompt: t("studio.libSynthPrompt") },
        { label: t("studio.libDisagree"), prompt: t("studio.libDisagreePrompt") },
        { label: t("studio.libPatterns"), prompt: t("studio.libPatternsPrompt") },
        { label: t("studio.libAction"), prompt: t("studio.libActionPrompt") },
      ];

  const title = target.kind === "model" ? target.model.name : t("studio.libraryTitle");
  const subtitle = target.kind === "model"
    ? target.model.line
    : t("studio.librarySub", { books: booksList.length, notes: target.passages.length });
  const badge = target.kind === "model" ? target.model.discipline : t("ideas.title");

  return (
    <div class="studio-backdrop" role="dialog" aria-modal={true} aria-label={title} onClick={closeClean}>
      <div class="studio-sheet" onClick={e => e.stopPropagation()}>
        <header class="studio-head">
          <div class="studio-head-tx">
            <span class="studio-badge">{badge}</span>
            <h2>{title}</h2>
            {subtitle && <p class="muted small">{subtitle}</p>}
          </div>
          <button type="button" class="gctl" aria-label={t("reader.close")} onClick={closeClean}>✕</button>
        </header>

        <div class="studio-threads" role="tablist" aria-label={t("studio.threadsLabel")}>
          <button
            type="button"
            class={`chip small ${!activeId ? "on" : ""}`}
            onClick={() => { if (!busy) { setActiveId(null); setRenaming(false); } }}
          >
            + {t("studio.newThread")}
          </button>
          {threads.map(th => (
            <button
              key={th.id}
              type="button"
              role="tab"
              aria-selected={activeId === th.id}
              class={`chip small studio-tpill ${activeId === th.id ? "on" : ""}`}
              onClick={() => { if (!busy) { setActiveId(th.id); setRenaming(false); } }}
            >
              <span>{th.title || t("studio.untitled")}</span>
              <small class="muted">· {Math.ceil(th.turns.length / 2)}</small>
            </button>
          ))}
        </div>

        {skills.length > 0 && (
          <div class="studio-skills" aria-label={t("skills.heading")}>
            <span class="muted small" style="flex:0 0 auto">{t("studio.lensLabel")}</span>
            {skills.map(sk => {
              const on = activeSkill?.id === sk.id;
              return (
                <button
                  key={sk.id}
                  type="button"
                  class={`chip small ${on ? "on" : ""}`}
                  aria-pressed={on}
                  onClick={() => setActiveSkill(cur => (cur?.id === sk.id ? null : sk))}
                >
                  {sk.name}{on ? " ×" : ""}
                </button>
              );
            })}
          </div>
        )}

        {activeThread && (
          <div class="studio-tbar">
            {renaming ? (
              <form class="row small" style="gap:6px;flex:1" onSubmit={e => { e.preventDefault(); void commitRename(); }}>
                <input
                  type="text"
                  value={renameVal}
                  maxLength={80}
                  autoFocus
                  style="flex:1;min-width:0"
                  onInput={e => setRenameVal((e.target as HTMLInputElement).value)}
                />
                <button type="submit" class="btn small">{t("wiser.nuggetSave")}</button>
                <button type="button" class="link small" onClick={() => setRenaming(false)}>{t("reader.close")}</button>
              </form>
            ) : (
              <>
                <span class="muted small studio-tname">{activeThread.title || t("studio.untitled")}</span>
                <button type="button" class="link small" onClick={() => { setRenameVal(activeThread.title); setRenaming(true); }}>
                  {t("studio.rename")}
                </button>
                <button type="button" class="link small danger" onClick={() => void removeThread(activeThread.id)}>
                  {t("studio.deleteThread")}
                </button>
              </>
            )}
          </div>
        )}

        {target.kind === "model" && target.tied.length > 0 && (
          <details class="studio-passages">
            <summary class="small">{t("studio.tiedPassages", { n: target.tied.length })}</summary>
            <div class="studio-passages-list">
              {target.tied.map(p => (
                <div key={p.id} class="leaf">
                  <blockquote>{p.text.length > 220 ? p.text.slice(0, 219) + "…" : p.text}</blockquote>
                  <a
                    class="small"
                    href={`${BASE}/book/${p.book}`}
                    onClick={e => { e.preventDefault(); closeClean(); go(p.at ? `/book/${p.book}?s=${p.at.s}&b=${p.at.b}` : `/book/${p.book}`); }}
                  >
                    {p.title}
                  </a>
                </div>
              ))}
            </div>
          </details>
        )}

        <div class="studio-body" ref={bodyRef} onScroll={onBodyScroll} aria-live="polite">
          {!loaded ? (
            <p class="muted small">{t("chat.loading")}</p>
          ) : turns.length === 0 && !busy ? (
            <div class="studio-empty">
              <p class="muted">{target.kind === "model" ? t("studio.emptyModel") : t("studio.emptyLibrary")}</p>
              <div class="studio-starters">
                {starters.map(s => (
                  <button key={s.label} type="button" class="chip small" onClick={() => void send(s.prompt, s.label)}>
                    {s.label}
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
                        onOpenBook={bid => { closeClean(); go(`/book/${bid}`); }}
                      />
                    )}
                    {parsed.body && (
                      <div class="row ans-tools">
                        <SpeakControls
                          text={parsed.body}
                          lang={L}
                          title={title}
                          sourceId={`studio:${activeThread?.id || "new"}:${idx}`}
                        />
                        <button type="button" class="link small" onClick={() => void saveInsightToWiser(turn.content)}>
                          ★ {t("studio.saveInsight")}
                        </button>
                        <button type="button" class="link small" onClick={() => void copyAnswer(turn.content)}>
                          {t("studio.copy")}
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
                      <div class="row quickprompts followups" style="margin-top:10px">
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
                    ? <RichStudioAnswer text={extractFollowUps(draft).body} booksList={booksList} />
                    : <p class="muted thinking">{t("studio.thinking")}</p>}
                </div>
              )}
            </>
          )}
        </div>

        <form class="studio-composer" onSubmit={e => { e.preventDefault(); void send(input); }}>
          <textarea
            rows={2}
            value={input}
            disabled={busy}
            placeholder={target.kind === "model" ? t("tree.askModelPlaceholder", { name: target.model.name }) : t("studio.askLibraryPlaceholder")}
            aria-label={t("chat.question")}
            onInput={e => setInput((e.target as HTMLTextAreaElement).value)}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                void send(input);
              }
            }}
          />
          <div class="row" style="gap:6px;align-items:center">
            <MicButton d={dictation} />
            {canRecord() && (
              <button
                type="button"
                class="chip small"
                title={t("studio.talkHint")}
                onClick={async () => {
                  if (!VoiceModal) { const m = await import("./voice-chat"); setVoiceModal(() => m.VoiceChat); }
                  setTalking(true);
                }}
              >
                {t("voice.talk")}
              </button>
            )}
            <VoicePickerButton compact />
            <span class="grow" />
            {busy
              ? <button type="button" class="btn ghost small" onClick={() => stopRef.current?.abort()}>{t("chat.stop")}</button>
              : <button type="submit" class="btn small" disabled={!input.trim()}>{t("tree.askSend")}</button>}
          </div>
        </form>
      </div>

      {talking && VoiceModal && (
        <VoiceModal
          lang={L}
          custom={{
            title,
            subtitle: activeSkill ? activeSkill.name : badge,
            history: turns
              .filter(x => !x.error && x.content.trim())
              .map(x => ({ role: x.role, content: x.role === "assistant" ? extractFollowUps(x.content).body : x.content })),
            onAsk: async (q, history, onDelta, signal) => {
              const [{ activeRoute }, tiesMod] = await Promise.all([import("../ai/providers"), import("../ai/ties")]);
              const r = activeRoute();
              if (!r) throw new Error(t("ideas.aiNeedKey"));
              return target.kind === "model"
                ? tiesMod.askAboutModel(
                    r.route, r.key, target.model, target.tied,
                    booksList.map(b => ({ title: b.title, author: b.author })),
                    history, q, L, onDelta, signal,
                    { skill: activeSkill, spoken: true },
                  )
                : tiesMod.askLibrary(
                    r.route, r.key,
                    {
                      books: booksList.map(b => ({ id: b.id, title: b.title, author: b.author, kind: b.kind, tags: b.tags })),
                      passages: target.passages,
                      models: target.modelNames.map(name => ({ id: name, name, discipline: "", line: "", books: [] })),
                      skill: activeSkill,
                      spoken: true,
                    },
                    history, q, L, onDelta, signal,
                  );
            },
            onTurn: (u, a) => { void appendSpokenTurn(u, a); },
          }}
          onClose={() => setTalking(false)}
        />
      )}
    </div>
  );
}
