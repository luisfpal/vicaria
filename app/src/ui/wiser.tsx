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
import { buildReviewQueue, scheduleReview, nextIntervalDays, loadReviewState, saveReviewState, loadDomains, saveDomains, recallCue, type ReviewState, type ReviewGrade } from "../wiser/review";
import type { Source } from "../wiser/pick";
import type { Today } from "../wiser/today";
import { t, lang } from "../core/i18n";
import { useDictation, MicButton } from "./mic";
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
// what an item of the library is, for "Open the article"
const kindIn = (id: string) => kindOf(library.get().find(b => b.id === id) ?? {});

export function Wiser() {
  const r = use(route);
  // the tab names come first so "thoughts" and "lessons" are never read as a lesson id
  const tab = r.match(/^\/wiser\/(today|thoughts|lessons)\/?$/)?.[1] as Tab | undefined;
  const id = tab ? undefined : r.match(/^\/wiser\/([\w-]+)/)?.[1];
  const all = useAll();
  // old links: /wiser#thoughts and /wiser#lessons
  useEffect(() => {
    if (!/^\/wiser\/?$/.test(r)) return;
    const h = location.hash.replace(/^#/, "");
    if (h === "thoughts" || h === "lessons") go(`/wiser/${h}`, true);
  }, [r]);
  if (!all) return <section class="page wiser" />;
  return id ? <LessonView id={id} all={all} /> : <Home all={all} tab={tab ?? "today"} />;
}

function Home({ all, tab }: { all: All; tab: Tab }) {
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

  const reviewQueue = useMemo(() => {
    const raw = buildReviewQueue(source, all.thoughts, revState, Date.now(), 16, activeDomain || undefined, modelReviews);
    const todayKey = normText(today?.thought.text);
    const seen = new Set<string>(todayKey ? [todayKey] : []);
    return raw.filter(item => {
      const k = normText(item.text);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [source, all.thoughts, revState, activeDomain, today?.thought.text, modelReviews]);
  const currentReview = reviewQueue[0] ?? null;
  // the passage stays hidden until the reader has tried to recall it (src/wiser/review.ts recallCue)
  const [revealed, setRevealed] = useState(false);
  const [recalled, setRecalled] = useState(""); // what the reader said or typed before looking (optional)
  const recallMic = useDictation({ text: recalled, setText: setRecalled });
  useEffect(() => { setRevealed(false); setRecalled(""); }, [currentReview?.id]);

  const shown = useMemo(() => {
    const base = searchLessons(all.lessons, q);
    if (!activeDomain) return base;
    const dl = activeDomain.toLowerCase();
    return base.filter(l => l.topics.some(x => x.toLowerCase() === dl) || l.models.some(x => x.toLowerCase().includes(dl)));
  }, [all.lessons, q, activeDomain]);

  const shownThoughts = useMemo(() => {
    let list = all.thoughts;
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

  function gradeReview(grade: ReviewGrade) {
    if (!currentReview) return;
    const next: ReviewState = { ...revState, [currentReview.id]: scheduleReview(revState[currentReview.id], grade) };
    setRevState(next);
    saveReviewState(next, revState).catch(() => toast(t("reader.saveFailed")));
  }

  function updateDomains(next: string[]) {
    const clean = [...new Set(next.map(d => d.trim().slice(0, 40)).filter(Boolean))].slice(0, 30);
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
  const keepDays = currentReview ? nextIntervalDays(revState[currentReview.id], "keep") : 1;
  // Today is the thought; the review is one line until the reader opens it (it showed a full card and "16 due")
  const [reviewOpen, setReviewOpen] = useState(false);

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
            <p><button type="button" class="link" onClick={() => setReviewOpen(true)}>{t("wiser.reviewOpen", { n: reviewQueue.length })}</button></p>
          )}
          {hasReviewMaterial && reviewOpen && (
            <div class="revbox">
              <div class="row revhead">
                <h2>{t("wiser.reviewTitle")}</h2>
                {reviewQueue.length > 0 && <span class="muted small">{t("wiser.reviewDue", { n: reviewQueue.length })}</span>}
              </div>
              {currentReview ? (
                !revealed ? (
                <article class="revcard recall">
                  {currentReview.kind === "model" ? (
                    <>
                      <p class="muted small">{t("wiser.modelBadge")} · {currentReview.discipline}</p>
                      <h3 style="margin:6px 0 8px">{currentReview.modelName}</h3>
                      <p class="small">{t("wiser.modelRecallAsk")}</p>
                    </>
                  ) : (
                    <>
                      <p class="muted small">{[currentReview.by, currentReview.from].filter(Boolean).join(" · ")}{currentReview.tags.length ? ` · ${currentReview.tags.join(", ")}` : ""}</p>
                      {recallCue(currentReview.text) && <blockquote class="wtext cue">{recallCue(currentReview.text)}…</blockquote>}
                      <p class="small">{t("wiser.recallAsk")}</p>
                    </>
                  )}
                  <div class="saybox">
                    <textarea rows={1} value={recalled} placeholder={recallMic.available ? t("wiser.recallSay") : t("wiser.recallType")} aria-label={t("wiser.recallAsk")} maxLength={600} onInput={e => setRecalled((e.target as HTMLTextAreaElement).value)} />
                    <MicButton d={recallMic} label={t("close.say")} />
                  </div>
                  <div class="row revact"><button type="button" class="btn small" onClick={() => setRevealed(true)}>{t("wiser.recallShow")}</button></div>
                </article>
                ) : (
                <article class="revcard">
                  {recalled.trim() && <p class="small muted">{t("close.yours")} <i>{recalled.trim()}</i></p>}
                  {currentReview.kind === "model" && <h3 style="margin:0 0 6px">{currentReview.modelName}</h3>}
                  {currentReview.tags.map(x => <span key={x} class="revdom">{x}</span>)}
                  <blockquote class="wtext">{currentReview.text}</blockquote>
                  {currentReview.examples && currentReview.examples.length > 0 && (
                    <ul class="small muted" style="margin:8px 0;padding-left:18px">
                      {currentReview.examples.map((ex, ei) => <li key={ei}>{ex}</li>)}
                    </ul>
                  )}
                  {currentReview.note && <p class="wact">{currentReview.note}</p>}
                  <p class="muted small">{[currentReview.by, currentReview.from].filter(Boolean).join(" · ")}</p>
                  <div class="row revact">
                    <button type="button" class="btn ghost small" onClick={() => gradeReview("soon")}>{t("wiser.reviewSoon")}</button>
                    <button type="button" class="btn small" onClick={() => gradeReview("keep")}>{t("wiser.reviewKeep", { n: keepDays })}</button>
                    <button type="button" class="btn ghost small" onClick={() => gradeReview("mastered")}>{t("wiser.reviewMastered")}</button>
                    <span class="grow" />
                    <button type="button" class="link small" onClick={() => import("./share").then(m => m.openShare({ text: currentReview.text, note: currentReview.note, author: currentReview.by, source: currentReview.from, domain: currentReview.domain }))}>{t("share.button")}</button>
                    <button type="button" class="link small" onClick={async () => {
                      const sp = await import("../ai/speak");
                      if (sp.isSpeaking()) sp.stopSpeaking();
                      else void sp.speakMarkdown(currentReview.text, lang);
                    }}>{t("voice.listen")}</button>
                    {currentReview.book && <button type="button" class="link small" onClick={() => go(`/book/${currentReview.book}`)}>{t("wiser.reviewOpenBook", { k: kindIn(currentReview.book) })}</button>}
                  </div>
                </article>
                )
              ) : (
                <p class="muted small">{t("wiser.reviewDone")}</p>
              )}
            </div>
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
              <h3>📚 {t("wiser.yours")} ({shown.length})</h3>
              {all.lessons.length > 3 && <input type="search" placeholder={t("wiser.search")} aria-label={t("wiser.search")} value={q} onInput={e => { setQ((e.target as HTMLInputElement).value); setLessonLimit(25); }} />}
              {entries.length > 1 ? entries.map(([folder, items], idx) => (
                <details key={folder} class="folder" open={idx < 2 || !!q || !!activeDomain}>
                  <summary><b>📁 {folder}</b> <span class="muted small">({items.length})</span></summary>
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
              <textarea rows={3} maxLength={1200} placeholder={t("wiser.nuggetPlaceholder")} aria-label={t("wiser.nuggetPlaceholder")} value={nuggetText} onInput={e => setNuggetText((e.target as HTMLTextAreaElement).value)} />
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
        <button type="button" class="btn small" onClick={() => void toggleLessonAudio()}>
          {!isThis ? `▶ ${t("voice.listen")}` : spk.paused ? `▶ ${t("listen.play")}` : `⏸ ${t("listen.pause")}`}
        </button>
        <button type="button" class="chip small" aria-label={t("listen.speed")} onClick={() => void cycleLessonRate()}>{spk.rate}×</button>
        {isThis && (() => {
          const total = Math.max(1, spk.total);
          const pct = Math.min(100, Math.max(0, Math.round(((spk.index + 1) / total) * 100)));
          const r = 13, circ = 2 * Math.PI * r;
          const dashOffset = circ * (1 - pct / 100);
          return (
            <>
              <button type="button" class="chip small" onClick={() => spModRef.current?.stopSpeaking()}>⏹ {t("voice.stop")}</button>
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
          : <div key={i} class="turn ai">{turn.text && <RichText text={turn.text} />}{turn.error && <p class="err">{turn.error}</p>}</div>)}
        {live !== null && <div class="turn ai">{live ? <RichText text={live} /> : <p class="muted thinking">{t("wiser.thinking")}</p>}</div>}
      </div>
      <form class="askbox" onSubmit={e => { e.preventDefault(); send(); }}>
        <textarea rows={2} value={q} placeholder={t("wiser.chatPlaceholder")} aria-label={t("wiser.chatLabel")} onInput={e => setQ((e.target as HTMLTextAreaElement).value)}
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } }} />
        <div class="row">
          <button type="button" class={`chip small ${mic !== "idle" ? "on" : ""}`} disabled={mic === "transcribing" || live !== null} aria-label={t("chat.dictate")} onClick={() => void toggleMic()}>
            {mic === "listening" ? `⏹ ${t("voice.stop")}` : mic === "transcribing" ? "…" : `🎙 ${t("chat.dictate")}`}
          </button>
          <span class="grow" />
          {turns.length > 0 && live === null && <button type="button" class="link" onClick={async () => { setTurns([]); await saveThread(lesson.id, []); }}>{t("wiser.clearChat")}</button>}
          {live !== null ? <button type="button" class="btn ghost" onClick={() => stop.current?.abort()}>{t("chat.stop")}</button> : <button class="btn" disabled={!q.trim()}>{t("wiser.ask")}</button>}
        </div>
      </form>
    </div>
  );
}
