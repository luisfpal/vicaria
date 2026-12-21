// The Wiser screen: today's thought, lessons (written for the reader with a key, bundled without), saved thoughts, and a
// lesson with its follow-up chat. Ask's machinery does the talking (Turn records, chat storage, streaming, rendering).
import "../core/i18n-more";
import { kindOf } from "../core/kinds";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { route, use, go, toast, BASE, library } from "./state";
import { onDoc, readDoc } from "../core/docs";
import { treeOf, type Ties } from "../core/tree";
import { getToday, getAnotherThought, loadBundled, loadSource } from "./wiser-data";
import { ThoughtView } from "./wiser-card";
import { activeRoute, stream, AiError } from "../ai/providers";
import { renderAnswer, hasMath, type KatexLike } from "../ai/render";
import type { Turn } from "../ai/ask";
import { busy } from "../core/busy";
import { onOp } from "../core/ops";
import { foldLessons, foldThoughts, foldPrefs, putLesson, putThought, searchLessons, type Lesson, type Thought, type Prefs } from "../wiser/data";
import { makeLesson, LimitError, UnreadableError, chatMessages, loadThread, saveThread, needsSummary, foldThread, summarize } from "../wiser/lesson";
import { dayOf } from "../wiser/budget";
import { buildReviewQueue, scheduleReview, snoozeReview, loadReviewState, saveReviewState, loadDomains, saveDomains, type ReviewState, type ReviewGrade, type ReviewItem } from "../wiser/review";
import { ReviewDeck } from "./review-deck";
import { SpeakControls } from "./speak-controls";
import type { Source } from "../wiser/pick";
import type { Today } from "../wiser/today";
import { t, lang } from "../core/i18n";
import { buildVocab, hasTag, toggled, cleanTags } from "../core/tags";
import { TagChips, TagFilter } from "./tagbar";

interface All { lessons: Lesson[]; thoughts: Thought[]; prefs: Prefs; starter: Lesson[] }
async function load(): Promise<All> {
  const { allOps } = await import("../core/ops"), ops = await allOps(), lessons = foldLessons(ops);
  const kept = new Set(lessons.map(l => l.id));
  const starter = (await loadBundled()).lessons.map((b): Lesson => ({ id: `b-${b.id}`, title: b.title, body: b.body, people: b.people, models: b.models, summary: b.summary, topics: [], lang, src: "bundled", made: 0 })).filter(l => !kept.has(l.id));
  return { lessons, thoughts: foldThoughts(ops), prefs: foldPrefs(ops), starter };
}
function useAll() {
  const [all, set] = useState<All | null>(null);
  useEffect(() => {
    let live = true, timer = 0;
    const run = () => load().then(a => { if (live) set(a); }).catch(() => {});
    run();
    const off = onOp(o => { if (o.k === "lesson" || o.k === "thought" || o.k === "wiser") { clearTimeout(timer); timer = window.setTimeout(run, 50); } });
    return () => { live = false; off(); clearTimeout(timer); };
  }, []);
  return all;
}

type Tab = "today" | "thoughts" | "lessons";
const kindIn = (id: string) => kindOf(library.get().find(b => b.id === id) ?? {});

export function Wiser() {
  const r = use(route);
  const path = r.split("?")[0];
  // the tab names come first so "thoughts" and "lessons" are never read as a lesson id
  const tab = path.match(/^\/wiser\/(today|thoughts|lessons)\/?$/)?.[1] as Tab | undefined;
  const id = tab ? undefined : path.match(/^\/wiser\/([\w-]+)/)?.[1];
  const autoReview = /[?&]review=1\b/.test(r) || (typeof location !== "undefined" && /[?&]review=1\b/.test(location.search));
  const all = useAll();
  // old links: /wiser#thoughts and /wiser#lessons
  useEffect(() => {
    if (!/^\/wiser\/?$/.test(path)) return;
    const h = location.hash.replace(/^#/, "");
    if (h === "thoughts" || h === "lessons") go(`/wiser/${h}`, true);
  }, [path]);
  if (!all) return <section class="page wiser" />;
  return id ? <LessonView id={id} all={all} /> : <Home all={all} tab={tab ?? "today"} autoReview={autoReview} />;
}

function Home({ all, tab, autoReview }: { all: All; tab: Tab; autoReview?: boolean }) {
  const ai = activeRoute();
  const [today, setToday] = useState<Today | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const setTab = (x: Tab) => go(`/wiser/${x}`, true); // replace, so Back leaves Wiser instead of walking its tabs
  const [thoughtQ, setThoughtQ] = useState("");
  const [thoughtLimit, setThoughtLimit] = useState(25);
  const [lessonLimit, setLessonLimit] = useState(25);
  const [topic, setTopic] = useState("");
  const [q, setQ] = useState("");
  const [writing, setWriting] = useState(false);
  const [source, setSource] = useState<Source | null>(null);
  const [revState, setRevState] = useState<ReviewState>(loadReviewState);
  const [domains, setDomains] = useState<string[]>(loadDomains);
  const [activeDomain, setActiveDomain] = useState("");
  const [editDomains, setEditDomains] = useState(false);
  const [newDomain, setNewDomain] = useState("");
  const [addingNugget, setAddingNugget] = useState(false);
  const [nuggetText, setNuggetText] = useState("");
  const [nuggetBy, setNuggetBy] = useState("");
  const [nuggetTags, setNuggetTags] = useState<string[]>([]);
  const stop = useRef<AbortController | null>(null);
  // another device's review or topics, synced while this page is open
  useEffect(() => onDoc(k => { if (k === "review") setRevState(loadReviewState()); else if (k === "domains") setDomains(loadDomains()); }), []);

  useEffect(() => {
    getToday().then(setToday).catch(() => {});
    loadSource().then(setSource).catch(() => {});
  }, []);

  // every tag in use (saved thoughts and highlights), plus your areas so they can be picked before anything uses them
  const vocab = useMemo(() => buildVocab([...all.thoughts.map(th => th.tags ?? (th.domain ? [th.domain] : [])), ...(source?.items ?? []).map(i => i.tags)], domains), [all.thoughts, source, domains]);

  const normText = (s?: string) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();

  const modelReviews = useMemo(() => {
    const ties = (readDoc("ties") ?? {}) as Ties;
    const ps = (source?.items ?? []).map(i => ({ id: i.id, book: i.book, title: i.title, text: i.text, note: i.note || "" }));
    const tree = treeOf(ties, ps, lang);
    const out: import("../wiser/review").ModelReviewInput[] = [];
    for (const d of tree) {
      for (const m of d.models) {
        const list = [...m.kept, ...m.suggested];
        if (!list.length) continue;
        out.push({
          id: m.id,
          name: m.name,
          discipline: d.name,
          line: m.line,
          examples: list.slice(0, 3).map(p => `${p.title}: ${p.text.slice(0, 140)}`),
          book: list[0]?.book,
          made: 0,
        });
      }
    }
    return out;
  }, [source]);

  const SESSION_GOAL = 5;
  const [reviewRound, setReviewRound] = useState(0);
  const [doneInSession, setDoneInSession] = useState(0);
  // Freeze the review snapshot for the active 5-card round so round-robin interleaving advances through every kind instead of resetting to slot 0 after each grade.
  const [sessionRevSnap, setSessionRevSnap] = useState<ReviewState>(loadReviewState);
  const [gradedIds, setGradedIds] = useState<Set<string>>(() => new Set());

  const reviewQueue = useMemo(() => {
    const raw = buildReviewQueue(
      source,
      all.thoughts,
      sessionRevSnap,
      Date.now(),
      SESSION_GOAL + 4,
      activeDomain || undefined,
      modelReviews,
      { includeImages: true, seed: `${dayOf()}:${reviewRound}`, interleaveKinds: true },
    );
    const todayKey = normText(today?.thought.text);
    const seen = new Set<string>(todayKey ? [todayKey] : []);
    return raw.filter(item => {
      if (item.img && !item.text.trim()) return true;
      const k = normText(item.text);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [source, all.thoughts, sessionRevSnap, activeDomain, today?.thought.text, modelReviews, reviewRound]);

  const activeSessionItems = useMemo(
    () => (doneInSession >= SESSION_GOAL ? [] : reviewQueue.filter(it => !gradedIds.has(it.id)).slice(0, Math.max(0, SESSION_GOAL - doneInSession))),
    [doneInSession, reviewQueue, gradedIds],
  );
  const hasMoreReview = useMemo(
    () => activeSessionItems.length > 0 || buildReviewQueue(source, all.thoughts, revState, Date.now(), 1, activeDomain || undefined, modelReviews, { includeImages: true }).length > 0,
    [activeSessionItems.length, source, all.thoughts, revState, activeDomain, modelReviews],
  );

  const shown = useMemo(() => {
    const base = searchLessons(all.lessons, q);
    if (!activeDomain) return base;
    const dl = activeDomain.toLowerCase();
    return base.filter(l => l.topics.some(x => x.toLowerCase() === dl) || l.models.some(x => x.toLowerCase().includes(dl)));
  }, [all.lessons, q, activeDomain]);

  const shownThoughts = useMemo(() => {
    let list = all.thoughts.filter(th => th.text.trim().length > 0);
    if (activeDomain) {
      list = list.filter(th => hasTag(th.tags ?? (th.domain ? [th.domain] : []), activeDomain));
    }
    const needle = thoughtQ.trim().toLowerCase();
    if (needle) {
      list = list.filter(th =>
        th.text.toLowerCase().includes(needle)
        || (th.by || "").toLowerCase().includes(needle)
        || (th.from || "").toLowerCase().includes(needle)
        || (th.tags ?? [th.domain || ""]).some(x => x.toLowerCase().includes(needle)),
      );
    }
    return list;
  }, [all.thoughts, activeDomain, thoughtQ]);

  async function anotherThought() {
    if (refreshing) return;
    setRefreshing(true);
    try { setToday(await getAnotherThought(today?.thought.text)); }
    catch { /* keep existing */ }
    finally { setRefreshing(false); }
  }

  function gradeReview(item: ReviewItem, action: ReviewGrade | "snooze") {
    const prevEntry = revState[item.id];
    const nextEntry = action === "snooze" ? snoozeReview(prevEntry, 3) : scheduleReview(prevEntry, action);
    const next: ReviewState = { ...revState, [item.id]: nextEntry };
    const snap = revState;
    setRevState(next);
    setGradedIds(prev => { const s = new Set(prev); s.add(item.id); return s; });
    setDoneInSession(n => n + 1);
    saveReviewState(next, snap).catch(() => toast(t("reader.saveFailed")));
    if (action === "mastered") {
      toast(t("wiser.reviewRetired"), {
        ms: 6000,
        action: {
          label: t("wiser.undo"),
          run: () => {
            const cur = loadReviewState();
            const restored: ReviewState = { ...cur };
            if (prevEntry) restored[item.id] = prevEntry;
            else delete restored[item.id];
            setRevState(restored);
            setGradedIds(prev => { const s = new Set(prev); s.delete(item.id); return s; });
            setDoneInSession(n => Math.max(0, n - 1));
            saveReviewState(restored, cur).catch(() => {});
          },
        },
      });
    }
  }

  async function applyReviewIntention(item: ReviewItem, intention: string) {
    const existing = item.thoughtId ? all.thoughts.find(x => x.id === item.thoughtId) : undefined;
    if (existing) {
      await putThought({ ...existing, act: intention });
      return;
    }
    const now = Date.now();
    await putThought({
      id: `act-${now.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`,
      text: item.text.slice(0, 600),
      act: intention,
      ...(item.by ? { by: item.by } : {}),
      ...(item.from ? { from: item.from } : {}),
      ...(item.tags.length ? { tags: cleanTags(item.tags), domain: item.tags[0] } : {}),
      kind: "note",
      src: "mine",
      day: dayOf(now),
      made: now,
    });
  }

  function updateDomains(next: string[]) {
    const clean = [...new Set(next.map(d => d.trim().slice(0, 40)).filter(Boolean))].slice(0, 500);
    setDomains(clean);
    saveDomains(clean).catch(() => toast(t("reader.saveFailed")));
    if (activeDomain && !clean.includes(activeDomain)) setActiveDomain("");
  }

  async function saveNugget() {
    const text = nuggetText.trim();
    if (!text) return;
    const now = Date.now();
    await putThought({
      id: `nug-${now.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`,
      text,
      ...(nuggetBy.trim() ? { by: nuggetBy.trim() } : {}),
      ...(nuggetTags.length ? { tags: cleanTags(nuggetTags), domain: nuggetTags[0] } : {}),
      kind: "note",
      src: "mine",
      day: dayOf(now),
      made: now,
    });
    setNuggetText(""); setNuggetBy(""); setNuggetTags(activeDomain ? [activeDomain] : []); setAddingNugget(false);
    toast(t("wiser.nuggetSaved"));
  }

  async function write() {
    if (!ai || writing) return;
    const done = busy("lesson"), ac = new AbortController(); stop.current = ac; setWriting(true);
    const chosen = topic.trim() || activeDomain || undefined;
    try { const l = await makeLesson({ prefs: all.prefs, lessons: all.lessons, load: loadSource, lang, ai, topic: chosen, signal: ac.signal }); setTopic(""); go(`/wiser/${l.id}`); }
    catch (e) { toast(e instanceof LimitError ? t("wiser.limit") : e instanceof UnreadableError ? t("wiser.unreadable") : e instanceof AiError ? (e.kind === "cancelled" ? "" : e.message) : t("chat.somethingWrong")); }
    finally { setWriting(false); stop.current = null; done(); }
  }

  const row = (l: Lesson) => <li key={l.id}><a class="lrow" href={`${BASE}/wiser/${l.id}`} onClick={e => { e.preventDefault(); go(`/wiser/${l.id}`); }}><b>{l.fav ? "♥ " : ""}{l.title}</b><span class="muted small">{[...l.people, ...l.models].join(" · ")}</span></a></li>;

  const hasReviewMaterial = (source?.items.length ?? 0) > 0 || all.thoughts.length > 0 || modelReviews.length > 0;
  // Today is the thought; the review opens on tap or directly when arriving from Library's Review link
  const [reviewOpen, setReviewOpen] = useState(!!autoReview);
  useEffect(() => { if (autoReview) setReviewOpen(true); }, [autoReview]);

  return (
    <section class="page wiser">
      <h1>{t("wiser.title")}</h1>
      <p class="muted">{t("wiser.intro")}</p>

      <div class="seg wiser-tabs" role="tablist" aria-label={t("wiser.title")} style="margin:10px 0 14px">
        <button type="button" role="tab" aria-selected={tab === "today"} class={`chip small ${tab === "today" ? "on" : ""}`} onClick={() => setTab("today")}>
          {t("wiser.today")}
        </button>
        <button type="button" role="tab" aria-selected={tab === "thoughts"} class={`chip small ${tab === "thoughts" ? "on" : ""}`} onClick={() => setTab("thoughts")}>
          {t("wiser.savedThoughts")}{all.thoughts.length > 0 ? ` (${all.thoughts.length})` : ""}
        </button>
        <button type="button" role="tab" aria-selected={tab === "lessons"} class={`chip small ${tab === "lessons" ? "on" : ""}`} onClick={() => setTab("lessons")}>
          {t("wiser.lessons")}{all.lessons.length > 0 ? ` (${all.lessons.length})` : ""}
        </button>
      </div>

      {tab === "today" && (
        <>
          <h2>{t("wiser.today")}</h2>
          {today ? (
            <div class="wisercard plain">
              <ThoughtView today={today}>
                <button type="button" class="link small" disabled={refreshing} onClick={anotherThought}>{t("wiser.another")}</button>
              </ThoughtView>
            </div>
          ) : <p class="muted">{t("wiser.thinking")}</p>}

          {hasReviewMaterial && !reviewOpen && reviewQueue.length > 0 && (
            <p><button type="button" class="link" onClick={() => setReviewOpen(true)}>{t("wiser.reviewOpen", { n: Math.min(SESSION_GOAL, reviewQueue.length) })}</button></p>
          )}
          {hasReviewMaterial && reviewOpen && (
            <ReviewDeck
              items={activeSessionItems}
              revState={revState}
              doneInSession={doneInSession}
              sessionGoal={SESSION_GOAL}
              onGrade={gradeReview}
              onApply={applyReviewIntention}
              hasMore={hasMoreReview}
              onMore={() => { setSessionRevSnap(revState); setGradedIds(new Set()); setDoneInSession(0); setReviewRound(n => n + 1); }}
            />
          )}
        </>
      )}

      {tab !== "today" && (vocab.length > 0 || editDomains) && (
        <div class="dombar">
          <TagFilter tags={vocab} active={activeDomain} max={8} label={t("wiser.nuggetDomain")} onPick={x => { setActiveDomain(x); setThoughtLimit(25); setLessonLimit(25); }} />
          <button type="button" class="link small" onClick={() => setEditDomains(!editDomains)}>{t("wiser.domainsEdit")}</button>
        </div>
      )}
      {tab !== "today" && editDomains && (
        <div class="domedit">
          <div class="row">
            <input type="text" class="grow" maxLength={40} placeholder={t("wiser.domainsAddPlaceholder")} value={newDomain} onInput={e => setNewDomain((e.target as HTMLInputElement).value)}
              onKeyDown={e => { if (e.key === "Enter" && newDomain.trim()) { e.preventDefault(); updateDomains([...domains, newDomain]); setNewDomain(""); } }} />
            <button type="button" class="btn ghost small" onClick={() => { if (newDomain.trim()) { updateDomains([...domains, newDomain]); setNewDomain(""); } }}>{t("wiser.set.add")}</button>
          </div>
          <div class="row domlist">
            {domains.map(d => (
              <span key={d} class="chip small">{d} <button type="button" class="icon" aria-label={t("wiser.set.remove", { name: d })} onClick={() => updateDomains(domains.filter(x => x !== d))}>×</button></span>
            ))}
          </div>
        </div>
      )}

      {tab === "lessons" && (
        <>
          <h2>{t("wiser.lessons")}</h2>
          {ai ? <>
            <p class="muted">{t("wiser.lessonsBody")}</p>
            <form class="row" onSubmit={e => { e.preventDefault(); write(); }}>
              <input type="text" class="grow" placeholder={activeDomain ? activeDomain : t("wiser.topic")} aria-label={t("wiser.topic")} value={topic} maxLength={60} onInput={e => setTopic((e.target as HTMLInputElement).value)} disabled={writing} />
              {writing ? <button type="button" class="btn ghost" onClick={() => stop.current?.abort()}>{t("chat.stop")}</button> : <button class="btn">{t("wiser.write")}</button>}
            </form>
            {writing && <p class="muted small" role="status">{t("wiser.writing")}</p>}
          </> : <p class="muted">{t("wiser.noAi")} <button class="link" onClick={() => go("/settings#ai")}>{t("wiser.addKey")}</button></p>}
          {all.lessons.length > 0 && (() => {
            const visibleLessons = shown.slice(0, lessonLimit);
            const groups = new Map<string, Lesson[]>();
            for (const l of visibleLessons) {
              const g = l.topics[0] || t("wiser.generalFolder");
              (groups.get(g) ?? groups.set(g, []).get(g)!).push(l);
            }
            const entries = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
            return <>
              <h3 class="wiser-sub"><svg width="15" height="15" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 4.5h5a2 2 0 0 1 2 2v8a1.5 1.5 0 0 0-1.5-1.5H3V4.5zm12 0h-5a2 2 0 0 0-2 2v8a1.5 1.5 0 0 1 1.5-1.5H15V4.5z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" /></svg><span>{t("wiser.yours")} ({shown.length})</span></h3>
              {all.lessons.length > 3 && <input type="search" placeholder={t("wiser.search")} aria-label={t("wiser.search")} value={q} onInput={e => { setQ((e.target as HTMLInputElement).value); setLessonLimit(25); }} />}
              {entries.length > 1 ? entries.map(([folder, items], idx) => (
                <details key={folder} class="folder" open={idx < 2 || !!q || !!activeDomain}>
                  <summary><svg width="15" height="15" viewBox="0 0 18 18" aria-hidden="true"><path d="M2.5 5.2A1.5 1.5 0 0 1 4 3.7h3.2l1.6 1.6H14a1.5 1.5 0 0 1 1.5 1.5v6A1.5 1.5 0 0 1 14 14.3H4a1.5 1.5 0 0 1-1.5-1.5V5.2z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" /></svg><b>{folder}</b> <span class="muted small">({items.length})</span></summary>
                  <ul class="lessons">{items.map(row)}</ul>
                </details>
              )) : <ul class="lessons">{visibleLessons.map(row)}</ul>}
              {shown.length > lessonLimit && (
                <p><button type="button" class="btn ghost small" onClick={() => setLessonLimit(n => n + 25)}>{t("wiser.showMore", { n: shown.length - lessonLimit })}</button></p>
              )}
              {!shown.length && <p class="muted">{t("wiser.noMatch", { q: q || activeDomain })}</p>}
            </>;
          })()}
          {(!ai || !all.lessons.length) && all.starter.length > 0 && <>
            <h3>{t("wiser.starter")}</h3>
            <ul class="lessons">{all.starter.map(row)}</ul>
          </>}
        </>
      )}

      {tab === "thoughts" && (
        <>
          <div class="row revhead">
            <h2>{t("wiser.savedThoughts")} ({shownThoughts.length})</h2>
            <button type="button" class="btn ghost small" onClick={() => { setAddingNugget(!addingNugget); if (!nuggetTags.length && activeDomain) setNuggetTags([activeDomain]); }}>+ {t("wiser.addNugget")}</button>
          </div>
          {all.thoughts.length > 3 && (
            <input type="search" placeholder={t("wiser.searchThoughts")} aria-label={t("wiser.searchThoughts")} value={thoughtQ} onInput={e => { setThoughtQ((e.target as HTMLInputElement).value); setThoughtLimit(25); }} style="margin-bottom:10px" />
          )}
          {addingNugget && (
            <form class="nugform" onSubmit={e => { e.preventDefault(); void saveNugget(); }}>
              <textarea rows={3} maxLength={8000} placeholder={t("wiser.nuggetPlaceholder")} aria-label={t("wiser.nuggetPlaceholder")} value={nuggetText} onInput={e => setNuggetText((e.target as HTMLTextAreaElement).value)} />
              <div class="row">
                <input type="text" class="grow" maxLength={120} placeholder={t("wiser.nuggetSource")} aria-label={t("wiser.nuggetSource")} value={nuggetBy} onInput={e => setNuggetBy((e.target as HTMLInputElement).value)} />
                <button class="btn small" disabled={!nuggetText.trim()}>{t("wiser.nuggetSave")}</button>
              </div>
              <TagChips all={vocab} on={nuggetTags} max={8} label={t("wiser.nuggetDomain")} onToggle={x => setNuggetTags(toggled(nuggetTags, x))} />
            </form>
          )}
          {shownThoughts.length ? (
            <>
              <ul class="saved">
                {shownThoughts.slice(0, thoughtLimit).map(th => (
                  <li key={th.id}>
                    {(th.tags ?? (th.domain ? [th.domain] : [])).map(x => <span key={x} class="revdom">{x}</span>)}
                    <blockquote class="wtext">{th.text}</blockquote>
                    <span class="muted small">{[th.by, th.from].filter(Boolean).join(" · ")}</span>{" "}
                    {th.book && <><button type="button" class="link small" onClick={() => go(`/book/${th.book}`)}>{t("wiser.reviewOpenBook", { k: kindIn(th.book) })}</button>{" "}</>}
                    <button type="button" class="link small" onClick={() => import("./share").then(m => m.openShare({ text: th.text, note: th.act, author: th.by, source: th.from, domain: th.domain }))}>{t("share.button")}</button>{" "}
                    <button class="link danger" onClick={() => putThought({ ...th, gone: true })}>{t("wiser.unsave")}</button>
                  </li>
                ))}
              </ul>
              {shownThoughts.length > thoughtLimit && (
                <p><button type="button" class="btn ghost small" onClick={() => setThoughtLimit(n => n + 25)}>{t("wiser.showMore", { n: shownThoughts.length - thoughtLimit })}</button></p>
              )}
            </>
          ) : <p class="muted">{t("wiser.noSaved")}</p>}
        </>
      )}
      <p><button class="link" onClick={() => go("/settings#wiser")}>{t("wiser.customize")}</button></p>
    </section>
  );
}

let wiserKatex: KatexLike | null = null;
async function loadWiserKatex() { if (!wiserKatex) { const [k] = await Promise.all([import("katex"), import("katex/dist/katex.min.css")]); wiserKatex = (k as unknown as { default: KatexLike }).default; } return wiserKatex; }
function RichText({ text, cls = "answer", lang: lg }: { text: string; cls?: string; lang?: string }) {
  const [, bump] = useState(0);
  useEffect(() => { if (!wiserKatex && hasMath(text)) loadWiserKatex().then(() => bump(n => n + 1)).catch(() => {}); }, [text]);
  return <div class={cls} lang={lg} dangerouslySetInnerHTML={{ __html: renderAnswer(text, { katex: wiserKatex }) }} />;
}

function LessonView({ id, all }: { id: string; all: All }) {
  const l = all.lessons.find(x => x.id === id) ?? all.starter.find(x => x.id === id);
  const [spk, setSpk] = useState<{ active: boolean; paused: boolean; index: number; total: number; rate: number; sourceId: string; error: string }>({ active: false, paused: false, index: 0, total: 0, rate: 0.95, sourceId: "", error: "" });
  const spModRef = useRef<typeof import("../ai/speak") | null>(null);
  const sourceId = `lesson:${id}`;
  useEffect(() => {
    let off = () => {};
    void import("../ai/speak").then(m => {
      spModRef.current = m;
      setSpk(m.getSpeakState());
      off = m.onSpeakChange(() => setSpk(m.getSpeakState()));
    }).catch(() => { /* a preload cut short (the reader left the page): the play button loads it again */ });
    // Keep audio playing across screen navigation; only unsubscribe UI listener on unmount.
    return () => { off(); };
  }, [id]);

  if (!l) return <section class="page wiser"><p class="muted">{t("wiser.none")}</p><button class="link" onClick={() => go("/wiser/lessons")}>{t("wiser.back")}</button></section>;
  const kept = all.lessons.some(x => x.id === l.id);
  const isThis = spk.active && spk.sourceId === sourceId;

  async function toggleLessonAudio() {
    const sp = spModRef.current ?? await import("../ai/speak");
    spModRef.current = sp;
    const st = sp.getSpeakState();
    if (!st.active || st.sourceId !== sourceId) {
      void sp.speakMarkdown(`# ${l!.title}\n\n${l!.body}`, l!.lang || lang, { title: l!.title, sourceId });
    } else if (st.paused) {
      sp.resumeSpeaking();
    } else {
      sp.pauseSpeaking();
    }
  }

  async function cycleLessonRate() {
    const sp = spModRef.current ?? await import("../ai/speak");
    spModRef.current = sp;
    const rates = sp.SPEAK_RATES;
    const idx = rates.indexOf(spk.rate as typeof rates[number]);
    const next = rates[(idx + 1) % rates.length] ?? 1.0;
    sp.setSpeakRate(next);
    setSpk(s => ({ ...s, rate: next }));
  }

  return (
    <section class="page wiser lesson">
      <p><button class="link" onClick={() => go("/wiser/lessons")}>← {t("wiser.back")}</button></p>
      <h1>{l.title}</h1>
      <p class="muted small">{[l.people.length ? t("wiser.people", { list: l.people.join(", ") }) : "", l.models.length ? t("wiser.models", { list: l.models.join(", ") }) : ""].filter(Boolean).join(" · ")}</p>

      <div class="lesson-audio" role="region" aria-label={t("voice.listen")} style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 12px;border:1px solid var(--line);border-radius:12px;margin:12px 0">
        <button type="button" class="btn small ico-inline" onClick={() => void toggleLessonAudio()}>
          {!isThis || spk.paused
            ? <><svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 2.7a.8.8 0 0 1 1.2-.7l8.2 5.3a.8.8 0 0 1 0 1.4L5.4 14a.8.8 0 0 1-1.2-.7V2.7z" fill="currentColor" /></svg><span>{!isThis ? t("voice.listen") : t("listen.play")}</span></>
            : <><svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><rect x="3.2" y="2.5" width="3.4" height="11" rx="1.2" fill="currentColor" /><rect x="9.4" y="2.5" width="3.4" height="11" rx="1.2" fill="currentColor" /></svg><span>{t("listen.pause")}</span></>}
        </button>
        <button type="button" class="chip small" aria-label={t("listen.speed")} onClick={() => void cycleLessonRate()}>{spk.rate}×</button>
        {isThis && (() => {
          const total = Math.max(1, spk.total);
          const pct = Math.min(100, Math.max(0, Math.round(((spk.index + 1) / total) * 100)));
          const r = 13, circ = 2 * Math.PI * r;
          const dashOffset = circ * (1 - pct / 100);
          return (
            <>
              <button type="button" class="chip small ico-inline" onClick={() => spModRef.current?.stopSpeaking()}>
                <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" /></svg>
                <span>{t("voice.stop")}</span>
              </button>
              <span class="lesson-ring" aria-live="polite" title={`${pct}%`} style="display:inline-flex;align-items:center;gap:6px;margin-left:auto">
                <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true" style="display:block;flex:0 0 auto">
                  <circle cx="17" cy="17" r={r} fill="none" stroke="var(--line)" stroke-width="3" />
                  <circle cx="17" cy="17" r={r} fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-dasharray={circ.toFixed(2)} stroke-dashoffset={dashOffset.toFixed(2)} transform="rotate(-90 17 17)" style="transition:stroke-dashoffset 0.25s ease" />
                  <text x="17" y="17" text-anchor="middle" dominant-baseline="central" font-size="9" font-weight="600" fill="currentColor">{pct}%</text>
                </svg>
              </span>
            </>
          );
        })()}
        {spk.error && <p class="err small" style="width:100%;margin:4px 0 0">{spk.error}</p>}
      </div>

      <RichText text={l.body} cls="answer lessonbody" lang={l.lang} />
      <div class="row">
        <button type="button" class="btn ghost" onClick={() => import("./share").then(m => m.openShare({ text: l.summary || l.body.slice(0, 320), author: l.people.join(", "), source: l.title, domain: l.topics[0] }))}>{t("share.button")}</button>
        {kept ? <button class={`btn ghost ${l.fav ? "on" : ""}`} aria-pressed={!!l.fav} onClick={() => putLesson({ ...l, fav: !l.fav, made: l.made })}>♥ {l.fav ? t("wiser.unfav") : t("wiser.fav")}</button>
          : <button class="btn ghost" onClick={() => putLesson({ ...l, made: Date.now() })}>{t("wiser.keep")}</button>}
        <span class="grow" />
        {kept && <button class="link danger" onClick={() => { putLesson({ ...l, gone: true }); go("/wiser/lessons", true); toast(t("wiser.deleted"), { action: { label: t("wiser.undo"), run: () => { putLesson(l); } } }); }}>{t("wiser.delete")}</button>}
      </div>
      <LessonChat lesson={l} />
    </section>
  );
}

function LessonChat({ lesson }: { lesson: Lesson }) {
  const ai = activeRoute();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [live, setLive] = useState<string | null>(null);
  const [mic, setMic] = useState<"idle" | "listening" | "transcribing">("idle");
  const stop = useRef<AbortController | null>(null);
  const recRef = useRef<{ stop(): void } | null>(null);
  const whispRef = useRef<{ stop(): Promise<Float32Array> } | null>(null);
  useEffect(() => { loadThread(lesson.id).then(setTurns).catch(() => {}); }, [lesson.id]);
  useEffect(() => () => { recRef.current?.stop(); }, []);
  if (!ai) return <div class="ask empty"><h2>{t("wiser.chatLabel")}</h2><p class="muted">{t("wiser.chatNoKey")}</p><button class="btn" onClick={() => go("/settings#ai")}>{t("chat.openSettings")}</button></div>;

  async function toggleMic() {
    if (mic === "listening") {
      if (recRef.current) { recRef.current.stop(); recRef.current = null; setMic("idle"); return; }
      if (whispRef.current) {
        const w = whispRef.current; whispRef.current = null; setMic("transcribing");
        try {
          const samples = await w.stop();
          const { transcribe } = await import("../ai/whisper");
          const txt = (await transcribe(samples, lesson.lang || lang)).trim();
          if (txt) setQ(prev => prev ? `${prev.trim()} ${txt}` : txt);
        } catch { toast(t("chat.somethingWrong")); }
        finally { setMic("idle"); }
      }
      return;
    }
    const baseText = q.trim();
    const voice = await import("../ai/voice");
    const mode = await voice.voiceMode(lesson.lang || lang || "en");
    if (mode.kind !== "none") {
      if (mode.kind === "local" && mode.install) await voice.installVoice(lesson.lang || lang || "en");
      setMic("listening");
      recRef.current = voice.listen(lesson.lang || lang || "en", mode, {
        text: txt => setQ(baseText ? `${baseText} ${txt}` : txt),
        end: err => { recRef.current = null; setMic("idle"); if (err && err !== "aborted") toast(voice.voiceError(err)); },
      });
      return;
    }
    const wh = await import("../ai/whisper");
    if (!wh.canRecord()) { toast(t("chat.somethingWrong")); return; }
    try {
      whispRef.current = await wh.record();
      setMic("listening");
    } catch { setMic("idle"); }
  }

  async function send() {
    const text = q.trim(); if (!text || live !== null || !ai) return;
    const done = busy("ask"), ac = new AbortController(); stop.current = ac;
    const user: Turn = { role: "user", text, at: Date.now() }, now = [...turns, user];
    setTurns(now); setQ(""); setLive("");
    try {
      const res = await stream(ai.route, ai.key, chatMessages(lesson, turns, text, lang), { signal: ac.signal, maxTokens: 1200, onText: (_d, all) => setLive(all) });
      let next: Turn[] = [...now, { role: "assistant", text: res.text, at: Date.now() }];
      if (needsSummary(next)) next = foldThread(next, await summarize(ai.route, ai.key, next).catch(() => "")).filter(x => !x.summary || x.text);
      setTurns(next); setLive(null); await saveThread(lesson.id, next);
    } catch (e) {
      const next: Turn[] = [...now, { role: "assistant", text: "", at: Date.now(), error: e instanceof AiError ? e.message : t("chat.somethingWrong"), errorKind: e instanceof AiError ? e.kind : "provider" }];
      setTurns(next); setLive(null); await saveThread(lesson.id, next);
    } finally { setLive(null); stop.current = null; done(); }
  }
  return (
    <div class="ask lessonchat">
      <h2>{t("wiser.chatLabel")}</h2>
      <div class="turns" aria-live="polite">
        {turns.map((turn, i) => turn.role === "user" ? <div key={i} class="turn me"><p>{turn.text}</p></div>
          : <div key={i} class="turn ai">
              {turn.text && <RichText text={turn.text} />}
              {turn.text && (
                <div class="row ans-tools">
                  <SpeakControls text={turn.text} lang={lesson.lang || lang} title={lesson.title} sourceId={`lessonchat:${lesson.id}:${i}`} />
                </div>
              )}
              {turn.error && <p class="err">{turn.error}</p>}
            </div>)}
        {live !== null && <div class="turn ai">{live ? <RichText text={live} /> : <p class="muted thinking">{t("wiser.thinking")}</p>}</div>}
      </div>
      <form class="askbox" onSubmit={e => { e.preventDefault(); send(); }}>
        <textarea rows={2} value={q} placeholder={t("wiser.chatPlaceholder")} aria-label={t("wiser.chatLabel")} onInput={e => setQ((e.target as HTMLTextAreaElement).value)}
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } }} />
        <div class="row">
          <button type="button" class={`chip small ico-inline ${mic !== "idle" ? "on" : ""}`} disabled={mic === "transcribing" || live !== null} aria-label={t("chat.dictate")} onClick={() => void toggleMic()}>
            {mic === "listening"
              ? <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" rx="1.5" fill="currentColor" /></svg>
              : mic === "transcribing" ? null : <svg width="14" height="14" viewBox="0 0 18 18" aria-hidden="true"><rect x="6.5" y="2.2" width="5" height="8.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5" /><path d="M4.2 8.8a4.8 4.8 0 0 0 9.6 0M9 13.6v2.2M6.8 15.8h4.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>}
            <span>{mic === "listening" ? t("voice.stop") : mic === "transcribing" ? "…" : t("chat.dictate")}</span>
          </button>
          <span class="grow" />
          {turns.length > 0 && live === null && <button type="button" class="link" onClick={async () => { setTurns([]); await saveThread(lesson.id, []); }}>{t("wiser.clearChat")}</button>}
          {live !== null ? <button type="button" class="btn ghost" onClick={() => stop.current?.abort()}>{t("chat.stop")}</button> : <button class="btn" disabled={!q.trim()}>{t("wiser.ask")}</button>}
        </div>
      </form>
    </div>
  );
}
