// Ask about the book: a conversation with this chapter or the entire book, answers that cite the passages they
// use (tap a citation to go there), math and diagrams, a question about a selection, pictures, and dictation.
// Loaded only when the reader opens it.
import { useEffect, useRef, useState } from "preact/hooks";
import { activeRoute, AiError, type Part } from "../ai/providers";
import { prepare, askBook, distillLesson, chatKey, loadChat, saveChat, clearChat, type Turn, type BookInfo, type DistilledLesson } from "../ai/ask";
import { renderAnswer, hasMath, hasMermaid, type KatexLike } from "../ai/render";
import type { Scope } from "../ai/retrieve";
import { busy } from "../core/busy";
import { canRecord, record, transcribe, warmDictation, type Recording } from "../ai/whisper";
import { progressOf, startModel, checkModels } from "../models/client";
import { isNativeStt, initNativeStt, nativeSttProgress, startNativeStt } from "../models/native-stt";
import { voiceSupport, voiceMode, installVoice, listen, voiceError, type Rec } from "../ai/voice";
import { speakMarkdown, createSpeechStream, stopSpeaking, isSpeaking, onSpeakChange, getSpeakRate, setSpeakRate, SPEAK_RATES, type SpeechQueue } from "../ai/speak";
import { loadSkills, addSkill, extractInlineSkill, onSkills, type Skill } from "../ai/skills";
import { toast } from "./state";
import { go } from "./state";
import { t } from "../core/i18n";

export interface TocItem { title: string; section: number; block: number; depth: number }

export interface AskProps {
  book: BookInfo;
  toc?: TocItem[];
  place: () => { section: number; block: number };
  selection?: { section: number; block: number; text: string; markId?: string } | null;
  picture?: Blob | null; // a picture from the book to ask about
  chapterOf: (section: number) => string;
  onCite: (section: number, block: number) => void;
  onMarkRemoved?: (markId: string) => void;
  onSaveMarkNote?: (markId: string, note: string) => void;
  onHighlightQuote?: (quote: string, note: string) => Promise<boolean>;
}

import { resolveChapterScope, type ResolvedChapter } from "../core/chapter-scope";

function nextRate(cur: number): number {
  const idx = SPEAK_RATES.findIndex(r => r > cur + 0.01);
  return idx >= 0 ? SPEAK_RATES[idx] : SPEAK_RATES[0];
}

let katex: KatexLike | null = null;
async function loadKatex() { if (!katex) { const [k] = await Promise.all([import("katex"), import("katex/dist/katex.min.css")]); katex = (k as unknown as { default: KatexLike }).default; } return katex; }
let mermaidN = 0;
const MIN_SCALE = 0.85; // labels are drawn at 16px; below this scale they fall under about 13.5px
const naturalWidth = (d: HTMLElement) => { const vb = d.querySelector("svg")?.getAttribute("viewBox")?.split(/[\s,]+/).map(Number); return vb && vb.length === 4 && vb[2] > 0 ? vb[2] : 0; };
async function drawMermaid(root: HTMLElement) {
  const blocks = [...root.querySelectorAll<HTMLElement>(".mermaid-src:not([data-done])")]; if (!blocks.length) return;
  const m = (await import("mermaid")).default;
  const dark = document.documentElement.dataset.theme === "dark";
  m.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    themeVariables: dark
      ? { background: "transparent", primaryColor: "#24221f", primaryTextColor: "#ede8de", primaryBorderColor: "#524c44", lineColor: "#a39a8c", secondaryColor: "#1d1b18", tertiaryColor: "#2b2621", fontFamily: "inherit" }
      : { background: "transparent", primaryColor: "#ffffff", primaryTextColor: "#1d1a16", primaryBorderColor: "#cfc6b8", lineColor: "#7a7266", secondaryColor: "#f3eee4", tertiaryColor: "#efe8dc", fontFamily: "inherit" },
    fontFamily: "inherit",
  });
  for (const b of blocks) {
    b.dataset.done = "1";
    try {
      let src = b.textContent || "";
      const room = b.parentElement?.clientWidth || 400;
      const d = document.createElement("div"); d.className = "mermaid";
      d.innerHTML = (await m.render(`vic-mm-${++mermaidN}`, src)).svg;
      // A wide left-to-right chart shrunk to the panel has unreadable labels: draw it top to bottom instead,
      // and if it is still too wide, keep the labels readable and let it scroll sideways.
      if (naturalWidth(d) * MIN_SCALE > room && /^\s*(flowchart|graph)\s+LR\b/.test(src)) {
        src = src.replace(/^(\s*(?:flowchart|graph)\s+)LR\b/, "$1TD");
        d.innerHTML = (await m.render(`vic-mm-${++mermaidN}`, src)).svg;
      }
      const w = naturalWidth(d);
      if (w * MIN_SCALE > room) { const svg = d.querySelector("svg"); if (svg) { svg.style.maxWidth = "none"; svg.style.width = `${Math.round(w * MIN_SCALE)}px`; } }
      b.replaceWith(d);
    }
    catch { b.classList.add("bad"); } // the source stays visible
  }
}

function DiagramLightbox({ html, onClose }: { html: string; onClose: () => void }) {
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const pinch = useRef<{ dist: number; scale: number } | null>(null);
  const clamp = (s: number) => Math.max(0.5, Math.min(4, Math.round(s * 100) / 100));
  const reset = () => { setScale(1); setPan({ x: 0, y: 0 }); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div class="vd-lightbox" role="dialog" aria-modal={true} aria-label="Diagram" onClick={onClose}>
      <div class="vd-lightbox-bar" onClick={e => e.stopPropagation()}>
        <button type="button" class="chip small" aria-label={t("ideas.zoomOut")} onClick={() => setScale(s => clamp(s - 0.25))}>−</button>
        <span class="small muted" style="min-width:44px;text-align:center">{Math.round(scale * 100)}%</span>
        <button type="button" class="chip small" aria-label={t("ideas.zoomIn")} onClick={() => setScale(s => clamp(s + 0.25))}>+</button>
        <button type="button" class="chip small" onClick={reset}>{t("ideas.resetView")}</button>
        <button type="button" class="icon" aria-label={t("reader.close")} onClick={onClose}>×</button>
      </div>
      <div
        class="vd-lightbox-stage"
        onClick={e => e.stopPropagation()}
        onWheel={e => {
          e.preventDefault();
          setScale(s => clamp(s + (e.deltaY < 0 ? 0.18 : -0.18)));
        }}
        onPointerDown={e => {
          if (e.pointerType === "touch") return;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
        }}
        onPointerMove={e => {
          if (!drag.current) return;
          setPan({ x: drag.current.px + (e.clientX - drag.current.x), y: drag.current.py + (e.clientY - drag.current.y) });
        }}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
        onTouchStart={e => {
          if (e.touches.length === 2) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            pinch.current = { dist: Math.hypot(dx, dy) || 1, scale };
            drag.current = null;
          } else if (e.touches.length === 1) {
            drag.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, px: pan.x, py: pan.y };
          }
        }}
        onTouchMove={e => {
          if (e.touches.length === 2 && pinch.current) {
            e.preventDefault();
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const d = Math.hypot(dx, dy) || 1;
            setScale(clamp(pinch.current.scale * (d / pinch.current.dist)));
          } else if (e.touches.length === 1 && drag.current) {
            setPan({ x: drag.current.px + (e.touches[0].clientX - drag.current.x), y: drag.current.py + (e.touches[0].clientY - drag.current.y) });
          }
        }}
        onTouchEnd={() => { drag.current = null; pinch.current = null; }}
      >
        <div
          class="vd-lightbox-inner"
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`, transformOrigin: "center center" }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>
    </div>
  );
}

function Answer(p: { text: string; sent: Set<string>; done: boolean; label: (id: string) => string; onCite: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [, setK] = useState(0);
  const [zoom, setZoom] = useState<string | null>(null);
  useEffect(() => { if (!katex && hasMath(p.text)) loadKatex().then(() => setK(n => n + 1)).catch(() => {}); }, [p.text]);
  const html = renderAnswer(p.text, { sent: p.sent, katex, label: p.label });
  // after every change of the HTML (math arriving replaces it), draw any legacy Mermaid diagrams again
  useEffect(() => { if (p.done && ref.current && hasMermaid(p.text)) drawMermaid(ref.current).catch(() => {}); }, [p.done, html]);
  return (
    <>
      <div ref={ref} class="answer" dangerouslySetInnerHTML={{ __html: html }}
        onClick={e => {
          const el = e.target as HTMLElement;
          const b = el.closest<HTMLElement>("button.cite");
          if (b?.dataset.cite) { p.onCite(b.dataset.cite); return; }
          const fig = el.closest<HTMLElement>(".vdiag");
          if (fig && fig.querySelector("svg")) setZoom(fig.outerHTML);
        }} />
      {zoom && <DiagramLightbox html={zoom} onClose={() => setZoom(null)} />}
    </>
  );
}

// a picture for the model: at most 1568 px on the long side, JPEG
async function picture(f: Blob): Promise<Part & { type: "image" }> {
  const bmp = await createImageBitmap(f);
  const k = Math.min(1, 1568 / Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  const b = new Uint8Array(await blob.arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return { type: "image", mime: "image/jpeg", data: btoa(s) };
}

// The card for the chapter on screen: resolves the full enclosing parent chapter (including all its subchapters)
// always resolves and summarizes the full enclosing chapter (including all its subchapters) using exact TOC hierarchy.
function ChapterCard(p: { book: BookInfo; toc?: TocItem[]; section: number; block: number; chapter: string; label: (id: string) => string; onCite: (id: string) => void; onHighlightQuote?: (quote: string, note: string) => Promise<boolean> }) {
  const [resolved, setResolved] = useState<ResolvedChapter | null>(null);
  const [card, setCard] = useState<import("../ai/cards").Card | null | undefined>(undefined);
  const [state, setState] = useState<string>("");
  const [doneQuotes, setDoneQuotes] = useState<Record<number, boolean>>({});
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(() => getSpeakRate());
  const r = activeRoute();
  useEffect(() => onSpeakChange(() => { if (!isSpeaking()) setPlaying(false); }), []);

  useEffect(() => {
    let alive = true;
    import("../core/read").then(m => m.passages(p.book.id)).then(all => {
      if (!alive) return;
      setResolved(resolveChapterScope(p.toc, all ?? [], p.section, p.block));
    }).catch(() => { if (alive) setResolved({ chapter: null, subchapter: null }); });
    return () => { alive = false; };
  }, [p.book.id, p.section, p.block, p.toc]);

  const activeScope = resolved?.chapter;
  const targetSection = activeScope ? activeScope.start.section : p.section;

  useEffect(() => {
    let on = true;
    setCard(undefined);
    import("../ai/cards").then(m => m.savedCard(p.book.id, targetSection)).then(c => on && setCard(c));
    return () => { on = false; };
  }, [p.book.id, targetSection]);

  const make = async () => {
    if (!r) return; const done = busy("card"); setState(t("chat.readingChapter"));
    try {
      const [m, { passages }] = await Promise.all([import("../ai/cards"), import("../core/read")]);
      const all = (await passages(p.book.id)) ?? [];
      const fresh = resolveChapterScope(p.toc, all, p.section, p.block);
      const chosen = fresh.chapter;
      const text = chosen?.text.trim()
        ? chosen.text
        : all.filter(x => x.section === p.section).map(x => x.text).join("\n\n");
      if (!text.trim()) { setState(t("chat.noChapterText")); return; }
      const c = await m.makeCard(r.route, r.key, p.book, chosen?.title || p.chapter, text);
      await m.saveCard(p.book.id, chosen ? chosen.start.section : p.section, c); setCard(c); setState("");
    } catch (e) { setState(e instanceof AiError ? e.message : (e as Error).message || t("chat.cardFailed")); }
    finally { done(); }
  };
  const [md, setMd] = useState("");
  useEffect(() => { if (card) import("../ai/cards").then(m => setMd(m.cardMarkdown(card))); }, [card]);
  return (
    <div class="cardview">
      {resolved?.chapter && (
        <p class="small muted" style="margin:0 0 10px">{t("chat.fullChapter")}: <b>{resolved.chapter.title}</b></p>
      )}
      {card === undefined ? <p class="muted">{t("chat.loading")}</p> : card ? <>
        <Answer text={md} sent={new Set()} done label={p.label} onCite={p.onCite} />
        <div class="row ans-tools">
          <button type="button" class="chip small" onClick={() => {
            if (playing && isSpeaking()) { stopSpeaking(); setPlaying(false); return; }
            setPlaying(true);
            void speakMarkdown(md, navigator.language || "en");
          }}>{playing ? `⏹ ${t("voice.stop")}` : `🔊 ${t("voice.listen")}`}</button>
          <button type="button" class="chip small" title={t("chat.speakSpeed")} onClick={() => {
            const nr = setSpeakRate(nextRate(rate));
            setRate(nr);
          }}>{rate}×</button>
        </div>
        {card.quotes && card.quotes.length > 0 && p.onHighlightQuote && (
          <div class="card-quotes">
            <div class="row">
              <b class="small muted">{t("chat.keyQuotes")}</b>
              <span class="grow" />
              <button type="button" class="link small" onClick={async () => {
                let n = 0;
                for (let idx = 0; idx < card.quotes!.length; idx++) {
                  if (doneQuotes[idx]) continue;
                  if (await p.onHighlightQuote!(card.quotes![idx].quote, card.quotes![idx].why)) {
                    setDoneQuotes(d => ({ ...d, [idx]: true }));
                    n++;
                  }
                }
                if (n > 0) toast(t("chat.highlightedCount", { n }));
              }}>{t("chat.highlightAll")}</button>
            </div>
            {card.quotes.map((qp, idx) => (
              <div key={idx} class="qpick">
                <blockquote>“{qp.quote}”</blockquote>
                {qp.why && <p class="muted small">{qp.why}</p>}
                <button type="button" class={`chip small ${doneQuotes[idx] ? "on" : ""}`} disabled={!!doneQuotes[idx]} onClick={async () => {
                  const ok = await p.onHighlightQuote!(qp.quote, qp.why);
                  if (ok) { setDoneQuotes(d => ({ ...d, [idx]: true })); toast(t("chat.highlightedOne")); }
                  else toast(t("chat.quoteNotFound"));
                }}>{doneQuotes[idx] ? t("chat.highlightedBtn") : t("chat.highlightBtn")}</button>
              </div>
            ))}
          </div>
        )}
      </> :
        <p class="muted">{t("chat.cardIntro")}</p>}
      {state && <p class={state.endsWith("…") ? "muted thinking" : "err"} role="status">{state}</p>}
      {r && !state.endsWith("…") && <button class={card ? "link" : "btn"} onClick={make}>{card ? t("chat.makeItAgain") : t("chat.makeTheCard")}</button>}
    </div>
  );
}

// Book-level podcast generator: strictly covers the entire book (never a single chapter or subchapter).
// Persistent multi-episode IndexedDB store + app-level background generation job manager (survives closing Ask
// or switching screens), real measured audio duration, Play/Pause/Resume, segment skip, speed, and collapsible transcript.
function BookPodcastView(p: { book: BookInfo }) {
  const [style, setStyle] = useState<"solo" | "duo">(() => {
    try { return JSON.parse(localStorage.getItem("vic:pod:prefs") || "{}").style === "duo" ? "duo" : "solo"; } catch { return "solo"; }
  });
  const [tone, setTone] = useState<"analytical" | "conversational" | "narrative">(() => {
    try { const v = JSON.parse(localStorage.getItem("vic:pod:prefs") || "{}").tone; return v === "conversational" || v === "narrative" ? v : "analytical"; } catch { return "analytical"; }
  });
  const [duration, setDuration] = useState<"short" | "medium" | "long">(() => {
    try { const v = JSON.parse(localStorage.getItem("vic:pod:prefs") || "{}").duration; return v === "short" || v === "long" ? v : "medium"; } catch { return "medium"; }
  });
  const [customPrompt, setCustomPrompt] = useState("");
  const [episodes, setEpisodes] = useState<import("../ai/podcast").PodcastEpisode[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [job, setJob] = useState<import("../ai/podcast").PodcastJob | null>(null);
  const [activeTurn, setActiveTurn] = useState<number | null>(null);
  const [pausedAtTurn, setPausedAtTurn] = useState<number | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);
  const [playErr, setPlayErr] = useState("");
  const [mic, setMic] = useState(false);
  const [rate, setRate] = useState(() => getSpeakRate());
  const recRef = useRef<Rec | null>(null);
  const r = activeRoute();

  // Save choices locally as the reader's latest defaults (replaces redundant Settings > Book podcasts)
  useEffect(() => {
    try { localStorage.setItem("vic:pod:prefs", JSON.stringify({ style, tone, duration })); } catch { /* ignore */ }
  }, [style, tone, duration]);

  // Load persisted episodes and subscribe to background generation jobs (never cancel audio/generation on unmount!)
  useEffect(() => {
    let alive = true;
    let off = () => {};
    void import("../ai/podcast").then(async pm => {
      const refresh = async () => {
        const list = await pm.loadBookPodcasts(p.book.id);
        if (!alive) return;
        setEpisodes(list);
        setSelectedId(cur => (cur && list.some(x => x.id === cur) ? cur : list[0]?.id ?? null));
        setJob(pm.getPodcastJob(p.book.id));
      };
      await refresh();
      off = pm.onPodcastJobs(() => { void refresh(); });
    });
    return () => { alive = false; off(); recRef.current?.stop(); };
  }, [p.book.id]);

  const ep = episodes.find(x => x.id === selectedId) ?? episodes[0] ?? null;

  const make = async () => {
    if (!r || job?.status === "generating") return;
    setPlayErr("");
    const [pm, { passages }] = await Promise.all([import("../ai/podcast"), import("../core/read")]);
    const all = (await passages(p.book.id)) ?? [];
    const text = pm.sampleBookText(all);
    if (!text.trim()) { setPlayErr(t("chat.noChapterText")); return; }
    // Fire app-level persistent job; continues even if the Ask drawer closes!
    void pm.startBookPodcastJob(
      r.route, r.key, p.book, text,
      { style, tone, duration, customPrompt },
      navigator.language || "en",
    );
  };

  const removeEpisode = async (epId: string) => {
    const pm = await import("../ai/podcast");
    if (ep?.id === epId) { pm.stopPodcast(); setActiveTurn(null); setPausedAtTurn(null); }
    const next = await pm.deleteBookPodcast(p.book.id, epId);
    setEpisodes(next);
    if (selectedId === epId) setSelectedId(next[0]?.id ?? null);
  };

  const startFrom = async (from: number) => {
    if (!ep) return;
    const pm = await import("../ai/podcast");
    setPlayErr("");
    setPausedAtTurn(null);
    setActiveTurn(from);
    void pm.playPodcast(
      ep,
      from,
      idx => setActiveTurn(idx),
      () => { setActiveTurn(null); setPausedAtTurn(null); },
      msg => setPlayErr(msg),
      sec => setEpisodes(prev => prev.map(x => x.id === ep.id ? { ...x, measuredSeconds: sec } : x)),
    );
  };

  const togglePlayPause = async () => {
    const pm = await import("../ai/podcast");
    if (activeTurn !== null) {
      pm.pausePodcast();
      setPausedAtTurn(activeTurn);
      setActiveTurn(null);
      return;
    }
    await startFrom(pausedAtTurn ?? 0);
  };

  const toggleCustomMic = async () => {
    if (mic) { recRef.current?.stop(); recRef.current = null; setMic(false); return; }
    const voice = await import("../ai/voice");
    const mode = await voice.voiceMode(navigator.language || "en");
    if (mode.kind === "none") { toast(voice.voiceError("service-not-allowed")); return; }
    if (mode.kind === "local" && mode.install) await voice.installVoice(navigator.language || "en");
    const base = customPrompt.trim();
    setMic(true);
    recRef.current = voice.listen(navigator.language || "en", mode, {
      text: txt => setCustomPrompt(base ? `${base} ${txt}` : txt),
      end: () => { recRef.current = null; setMic(false); },
    });
  };

  const curIdx = activeTurn ?? pausedAtTurn ?? 0;
  const estMin = ep ? Math.max(1, Math.round(ep.turns.reduce((n, tr) => n + tr.text.trim().split(/\s+/).length, 0) / 145)) : 0;
  const durLabel = ep?.measuredSeconds
    ? `${Math.floor(ep.measuredSeconds / 60)}:${String(ep.measuredSeconds % 60).padStart(2, "0")} measured`
    : `~${estMin} min est.`;

  return (
    <div class="cardview">
      <p class="small" style="margin:0 0 4px"><b>{p.book.title}</b> <span class="muted">· {t("podcast.wholeBook")}</span></p>
      <p class="muted small" style="margin:0 0 10px">{t("podcast.intro")}</p>
      <div class="row" style="margin:0 0 8px;flex-wrap:wrap">
        <button type="button" class={`chip small ${style === "solo" ? "on" : ""}`} onClick={() => setStyle("solo")}>{t("podcast.styleSolo")}</button>
        <button type="button" class={`chip small ${style === "duo" ? "on" : ""}`} onClick={() => setStyle("duo")}>{t("podcast.styleDuo")}</button>
      </div>
      <div class="row" style="margin:0 0 8px;flex-wrap:wrap">
        <button type="button" class={`chip small ${duration === "short" ? "on" : ""}`} onClick={() => setDuration("short")}>Up to 3 min</button>
        <button type="button" class={`chip small ${duration === "medium" ? "on" : ""}`} onClick={() => setDuration("medium")}>Up to 6 min</button>
        <button type="button" class={`chip small ${duration === "long" ? "on" : ""}`} onClick={() => setDuration("long")}>Up to 12 min</button>
      </div>
      <div class="row" style="margin:0 0 8px;flex-wrap:wrap">
        <button type="button" class={`chip small ${tone === "analytical" ? "on" : ""}`} onClick={() => setTone("analytical")}>{t("podcast.toneAnalytical")}</button>
        <button type="button" class={`chip small ${tone === "conversational" ? "on" : ""}`} onClick={() => setTone("conversational")}>{t("podcast.toneConversational")}</button>
        <button type="button" class={`chip small ${tone === "narrative" ? "on" : ""}`} onClick={() => setTone("narrative")}>{t("podcast.toneNarrative")}</button>
      </div>
      <div class="row" style="margin:0 0 12px;gap:6px;flex-wrap:wrap">
        <input
          type="text"
          style="flex:1 1 180px;min-width:0;padding:7px 10px;border:1px solid var(--line);border-radius:8px;background:var(--paper);color:var(--ink);font:inherit;font-size:13px"
          placeholder={t("podcast.customPlaceholder")}
          aria-label={t("podcast.customLabel")}
          value={customPrompt}
          onInput={e => setCustomPrompt((e.target as HTMLInputElement).value)}
        />
        <button type="button" class={`chip small ${mic ? "on" : ""}`} aria-label={t("chat.dictate")} onClick={() => void toggleCustomMic()}>{mic ? "⏹" : "🎙"}</button>
        <button type="button" class="btn small" disabled={job?.status === "generating"} onClick={() => void make()}>
          {job?.status === "generating" ? t("podcast.generating") : episodes.length ? t("podcast.regenerate") : `🎙️ ${t("podcast.generate")}`}
        </button>
      </div>
      {job?.status === "generating" && <p class="muted thinking small" role="status">{t("podcast.generating")} You can close this panel; it will be saved here when ready.</p>}
      {job?.status === "error" && job.error && <p class="err small" role="status">{job.error}</p>}
      {episodes.length > 1 && (
        <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:8px">
          {episodes.map((item, idx) => (
            <button key={item.id || idx} type="button" class={`chip small ${ep?.id === item.id ? "on" : ""}`} onClick={() => { setSelectedId(item.id || null); setActiveTurn(null); setPausedAtTurn(null); }}>
              #{episodes.length - idx} · {item.title.slice(0, 22)}
            </button>
          ))}
        </div>
      )}
      {ep && (
        <div class="pod-player" style="border:1px solid var(--line);border-radius:14px;padding:14px;margin-top:8px;background:color-mix(in srgb, var(--ink) 3%, var(--paper))">
          <div class="row" style="justify-content:space-between;align-items:flex-start;margin-bottom:10px;gap:8px">
            <div>
              <b style="display:block;font-size:15px">{ep.title}</b>
              <span class="muted small">{durLabel} · {ep.turns.length} segments · {ep.style === "duo" ? "Leo & Sol" : "Solo"}</span>
            </div>
            {ep.id && <button type="button" class="link danger small" onClick={() => void removeEpisode(ep.id!)}>{t("marks.remove")}</button>}
          </div>
          <div style="height:4px;background:var(--line);border-radius:99px;overflow:hidden;margin-bottom:10px">
            <div style={`height:100%;background:var(--accent);width:${Math.round(((curIdx + (activeTurn !== null ? 1 : 0)) / Math.max(1, ep.turns.length)) * 100)}%;transition:width .2s`} />
          </div>
          <div class="row" style="gap:6px;flex-wrap:wrap;align-items:center">
            <button type="button" class="btn small" onClick={() => void togglePlayPause()}>
              {activeTurn !== null ? `⏸ ${t("listen.pause")}` : pausedAtTurn !== null ? `▶ ${t("listen.play")}` : `▶ ${t("podcast.play")}`}
            </button>
            <button type="button" class="chip small" disabled={curIdx <= 0} onClick={() => void startFrom(Math.max(0, curIdx - 1))}>⏮</button>
            <button type="button" class="chip small" disabled={curIdx >= ep.turns.length - 1} onClick={() => void startFrom(Math.min(ep.turns.length - 1, curIdx + 1))}>⏭</button>
            <button type="button" class="chip small" onClick={() => setRate(setSpeakRate(nextRate(rate)))}>{rate}×</button>
            <span class="grow" />
            <span class="muted small">{curIdx + 1} / {ep.turns.length}</span>
          </div>
          {playErr && <p class="err small" style="margin:8px 0 0">{playErr}</p>}
          <div class="row" style="margin-top:10px;gap:10px">
            <button type="button" class="link small" onClick={() => setShowTranscript(s => !s)}>
              {showTranscript ? "Hide transcript" : "Show transcript"}
            </button>
            <button type="button" class="link small" onClick={async () => {
              const pm = await import("../ai/podcast");
              await navigator.clipboard?.writeText(pm.podcastTranscript(ep));
              toast(t("reader.copied"));
            }}>{t("podcast.copyScript")}</button>
          </div>
          {showTranscript && (
            <div class="pod-turns" style="margin-top:10px">
              {ep.turns.map((tr, i) => (
                <div key={i} class={`pod-turn ${activeTurn === i ? "on" : ""}`} onClick={() => void startFrom(i)}>
                  {ep.style === "duo" && <><b class={tr.speaker === "Alex" ? "spk-a" : "spk-b"}>{tr.speaker}:</b> </>}
                  <span>{tr.text}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function AskPanel(p: AskProps) {
  const [mode, setMode] = useState<"chapter" | "book" | "card" | "podcast">("chapter");
  const whole = mode === "book";
  const [useWeb, setUseWeb] = useState(() => { try { return localStorage.getItem("vic:ask:web") === "1"; } catch { return false; } });
  const [sel, setSel] = useState(p.selection ?? null);
  const scope = (): Scope => ({ mode: mode === "book" ? "book" : "chapter", whole, upTo: p.place(), ...(sel ? { selection: sel } : {}) });
  const key = chatKey(p.book.id, scope());
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [imgs, setImgs] = useState<(Part & { type: "image" })[]>([]);
  const [live, setLive] = useState<{ text: string; sent: string[] } | null>(null);
  const [listening, setListening] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(() => { try { return localStorage.getItem("vic:ask:speak") === "1"; } catch { return false; } });
  const [talking, setTalking] = useState(false);
  const [VoiceModal, setVoiceModal] = useState<typeof import("./voice-chat").VoiceChat | null>(null);
  const [speakingTurn, setSpeakingTurn] = useState<number | null>(null);
  const [distilling, setDistilling] = useState(false);
  const [distilled, setDistilled] = useState<(DistilledLesson & { markId?: string; dropMark?: boolean }) | null>(null);
  const [skills, setSkills] = useState<Skill[]>(() => loadSkills(navigator.language || "en"));
  const lastMarkId = useRef<string | undefined>(p.selection?.markId);
  const stop = useRef<AbortController | null>(null);
  const rec = useRef<Rec | null>(null);
  const speechQ = useRef<SpeechQueue | null>(null);
  useEffect(() => onSpeakChange(() => { if (!isSpeaking()) setSpeakingTurn(null); }), []);
  useEffect(() => onSkills(() => setSkills(loadSkills(navigator.language || "en"))), []);
  const lang = navigator.language || "en-US";
  // On native builds, prefer fast Rust multilingual auto-detect Whisper (handles English, Spanish & switching seamlessly).
  // Elsewhere, use Whisper when the browser has no recognizer of its own.
  const nativeStt = isNativeStt() && canRecord();
  const whisper = nativeStt || (voiceSupport() === "none" && canRecord());
  const voice = whisper ? "whisper" : voiceSupport();
  const taking = useRef<Recording | null>(null);
  useEffect(() => {
    if (!nativeStt) return;
    void initNativeStt().then(() => { if (nativeSttProgress().status === "done") warmDictation(); });
  }, [nativeStt]);
  // while search by meaning reads this book in the background: how far it is
  const [reading, setReading] = useState<{ done: number; total: number } | null>(null);
  useEffect(() => {
    if (!localStorage.getItem("vicaria.models.wanted")?.includes('"search"')) return;
    let off = () => {}, gone = false;
    import("../models/search").then(m => {
      if (gone) return;
      const look = () => { const e = m.embedded(p.book.id); setReading(e && e.total ? e : null); };
      off = m.onEmbed(look); look();
    }).catch(() => {});
    return () => { gone = true; off(); };
  }, [p.book.id]);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const r = activeRoute();

  useEffect(() => { setSel(p.selection ?? null); if (p.selection?.markId) lastMarkId.current = p.selection.markId; if (p.selection) input.current?.focus(); }, [p.selection]);
  useEffect(() => { if (p.picture && r?.route.vision) picture(p.picture).then(x => setImgs([x])).catch(() => {}); }, [p.picture]);
  useEffect(() => { let on = true; loadChat(key).then(t => on && setTurns(t)); return () => { on = false; }; }, [key]);
  useEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; }, [turns.length, live?.text]);
  useEffect(() => () => { stop.current?.abort(); rec.current?.stop(); speechQ.current?.cancel(); stopSpeaking(); }, []);

  const label = (id: string) => { const [s] = id.split("."); return p.chapterOf(+s) ? `${p.chapterOf(+s).slice(0, 18)} ¶${id.split(".")[1]}` : id; };
  const cite = (id: string) => { const [s, b] = id.split(".").map(Number); p.onCite(s, b); };

  async function send(text = q.trim()) {
    if (!r || !text || live) return;
    const done = busy("ask");
    const s = scope(), history = turns;
    // passages by meaning, when search by meaning is on this device and the book has been read for it
    const meaning = localStorage.getItem("vicaria.models.wanted")?.includes('"search"') ? await import("../models/search").then(m => m.byMeaning(p.book.id, `${text} ${sel?.text ?? ""}`)).catch(() => []) : [];
    let webContext = "";
    if (useWeb) {
      const wr = await import("../ai/web-rag");
      const hits = await wr.searchWeb(`${text} ${p.book.title}`, lang, 3).catch(() => []);
      webContext = wr.formatWebContext(hits);
    }
    const asked = await prepare(p.book, s, text, history, imgs, undefined, meaning, webContext);
    const ids = asked.sent.map(x => `${x.section}.${x.b0}`);
    const user: Turn = { role: "user", text, at: Date.now(), ...(sel ? { selection: sel.text } : {}), ...(imgs.length ? { images: imgs.length } : {}) };
    const now = [...history, user]; setTurns(now); setQ(""); setImgs([]); setSel(null);
    const ac = new AbortController(); stop.current = ac;
    setLive({ text: "", sent: ids });
    let frame = 0, latest = "";
    const sq = autoSpeak ? createSpeechStream(lang) : null;
    speechQ.current = sq;
    try {
      const res = await askBook(r.route, r.key, asked, { signal: ac.signal, onText: (d, all) => { latest = all; sq?.pushDelta(d); if (!frame) frame = requestAnimationFrame(() => { frame = 0; setLive({ text: latest, sent: ids }); }); } });
      void sq?.finish();
      const next = [...now, { role: "assistant" as const, text: res.text, at: Date.now(), sent: ids }];
      setTurns(next); setLive(null); await saveChat(key, next); // the box takes a new question as soon as the answer shows, not after the save
    } catch (e) {
      sq?.cancel();
      const msg = e instanceof AiError ? e.message : t("chat.somethingWrong");
      const next = [...now, { role: "assistant" as const, text: latest, at: Date.now(), sent: ids, error: msg, errorKind: e instanceof AiError ? e.kind : "provider" }];
      setTurns(next); setLive(null); await saveChat(key, next);
    } finally { cancelAnimationFrame(frame); setLive(null); stop.current = null; speechQ.current = null; done(); }
  }
  async function dictateWhisper() {
    if (taking.current) {
      const rec = taking.current; taking.current = null; setListening(false); toast(t("chat.writingItDown"));
      try { const text = await transcribe(await rec.stop(), "auto"); if (text) setQ(x => (x ? x.replace(/\s*$/, " ") : "") + text); else toast(t("chat.nothingHeard")); }
      catch { toast(t("chat.dictationFailed")); }
      input.current?.focus(); return;
    }
    if (nativeStt) {
      await initNativeStt();
      const m = nativeSttProgress();
      if (m.status !== "done") {
        if (m.status === "downloading") { toast(t("chat.dictationDownloading", { pct: Math.floor(100 * m.got / Math.max(1, m.total)) })); return; }
        void startNativeStt();
        toast(t("chat.dictationGetting")); return;
      }
    } else {
      await checkModels();
      const m = progressOf("speech");
      if (m?.status !== "done") {
        if (m?.status === "downloading" || m?.status === "queued") { toast(t("chat.dictationDownloading", { pct: Math.floor(100 * m.got / Math.max(1, m.total)) })); return; }
        await startModel("speech", true);
        toast(t("chat.dictationGetting")); return;
      }
    }
    try { taking.current = await record(); setListening(true); }
    catch { toast(t("chat.micDenied")); }
  }
  async function dictate() {
    if (whisper) return dictateWhisper();
    if (listening) { rec.current?.stop(); return; }
    let mode = await voiceMode(lang);
    if (mode.kind === "none") { toast(t("chat.dictationUnavailable")); return; }
    if (mode.kind === "local" && mode.install) {
      toast(t("chat.dictationInstalling"));
      if (!(await installVoice(lang))) { toast(t("chat.dictationInstallFailed")); return; }
      mode = { kind: "local", install: false };
    }
    const base = q ? q.replace(/\s*$/, " ") : "";
    rec.current = listen(lang, mode, {
      text: t => setQ(base + t),
      end: err => { setListening(false); rec.current = null; if (err && err !== "aborted") toast(voiceError(err)); input.current?.focus(); },
    });
    setListening(!!rec.current);
  }
  if (!r) return (
    <div class="ask empty">
      <p>{t("chat.noKey")}</p>
      <p class="muted">{t("chat.noKeyHint")}</p>
      <button class="btn" onClick={() => go("/settings#ai")}>{t("chat.openSettings")}</button>
    </div>
  );
  return (
    <div class="ask">
      <div class="askscope" role="radiogroup" aria-label={t("chat.askAbout")}>
        <div class="scope-chips">
          <button role="radio" aria-checked={mode === "chapter"} class={`chip ${mode === "chapter" ? "on" : ""}`} onClick={() => setMode("chapter")}>{t("chat.thisChapter")}</button>
          <button role="radio" aria-checked={mode === "book"} class={`chip ${mode === "book" ? "on" : ""}`} onClick={() => setMode("book")}>{t("chat.entireBook")}</button>
          <button role="radio" aria-checked={mode === "card"} class={`chip ${mode === "card" ? "on" : ""}`} onClick={() => setMode("card")}>{t("chat.chapterCard")}</button>
          <button role="radio" aria-checked={mode === "podcast"} class={`chip ${mode === "podcast" ? "on" : ""}`} onClick={() => setMode("podcast")}>🎙️ {t("podcast.tab")}</button>
        </div>
        {mode !== "card" && mode !== "podcast" && (
          <div class="row whole">
            <label><input type="checkbox" checked={useWeb} onChange={e => { const v = (e.target as HTMLInputElement).checked; setUseWeb(v); try { localStorage.setItem("vic:ask:web", v ? "1" : "0"); } catch { /* ignore */ } }} /> {t("chat.webContext")}</label>
          </div>
        )}
      </div>
      {reading && reading.done < reading.total && mode !== "card" && mode !== "podcast" && <p class="muted small" style="padding:6px 14px 0;margin:0" data-embed={`${reading.done}/${reading.total}`} role="status">{t("chat.readingForMeaning", { pct: Math.floor(100 * reading.done / reading.total) })}</p>}
      {mode === "card" && <ChapterCard book={p.book} toc={p.toc} section={p.place().section} block={p.place().block} chapter={p.chapterOf(p.place().section)} label={label} onCite={cite} onHighlightQuote={p.onHighlightQuote} />}
      {mode === "podcast" && <BookPodcastView book={p.book} />}
      {mode !== "card" && mode !== "podcast" && <>
      <div class="turns" ref={list} aria-live="polite">
        {!turns.length && !live && (
          <div class="ask-empty">
            <p class="muted">{t("chat.emptyTurns", { whole: whole ? t("chat.emptyTurnsWhole") : "" })}</p>
            {skills.length > 0 && (
              <div class="row quickprompts">
                {skills.map(sk => (
                  <button key={sk.id} type="button" class="chip small" onClick={() => void send(sk.prompt)}>{sk.name}</button>
                ))}
                <button type="button" class="link small" onClick={() => go("/settings#skills")}>{t("skills.editLink")}</button>
              </div>
            )}
          </div>
        )}
        {turns.map((turn, i) => turn.role === "user"
          ? <div key={i} class="turn me">{turn.selection && <blockquote>{turn.selection}</blockquote>}<p>{turn.text}</p>{turn.images ? <small class="muted">{t("chat.pictures", { n: turn.images })}</small> : null}</div>
          : <div key={i} class="turn ai">
              {turn.text && <Answer text={turn.text} sent={new Set(turn.sent)} done label={label} onCite={cite} />}
              {turn.text && (
                <div class="row ans-tools">
                  <button type="button" class="link small" onClick={() => {
                    if (speakingTurn === i && isSpeaking()) { stopSpeaking(); setSpeakingTurn(null); return; }
                    setSpeakingTurn(i);
                    void speakMarkdown(turn.text, lang);
                  }}>{speakingTurn === i ? t("voice.stop") : t("voice.listen")}</button>
                  {(() => {
                    const sk = extractInlineSkill(turn.text);
                    if (!sk) return null;
                    return (
                      <button type="button" class="chip small" onClick={() => {
                        addSkill(sk.name, sk.prompt, lang);
                        toast(t("skills.installed", { name: sk.name }));
                      }}>{t("skills.installBtn", { name: sk.name })}</button>
                    );
                  })()}
                </div>
              )}
              {turn.error && <p class={turn.errorKind === "cancelled" ? "muted small" : "err"}>{turn.error}{" "}
                {turn.errorKind === "key" ? <button class="link" onClick={() => go("/settings#ai")}>{t("chat.openSettings")}</button>
                  : i === turns.length - 1 && <button class="link" onClick={() => { const u = turns[i - 1]; setTurns(turns.slice(0, i - 1)); send(u.text); }}>{turn.errorKind === "cancelled" ? t("chat.askAgain") : t("chat.tryAgain")}</button>}</p>}
              {turn.sent?.length ? <details class="sent"><summary>{t("chat.whatWasSent", { n: turn.sent.length })}</summary><ul>{turn.sent.map(id => <li key={id}><button class="link" onClick={() => cite(id)}>{label(id)}</button></li>)}</ul></details> : null}
            </div>)}
        {live && <div class="turn ai">{live.text ? <Answer text={live.text} sent={new Set(live.sent)} done={false} label={label} onCite={cite} /> : <p class="muted thinking">{t("chat.readingPassages", { n: live.sent.length })}</p>}</div>}
      </div>
      {distilled && (
        <div class="distill-card" role="region" aria-label={t("chat.keepLesson")}>
          <div class="row">
            <b>{t("chat.distilledTitle")}</b>
            <span class="grow" />
            <button type="button" class="icon" aria-label={t("reader.close")} onClick={() => setDistilled(null)}>×</button>
          </div>
          <input value={distilled.title} onInput={e => setDistilled({ ...distilled, title: (e.target as HTMLInputElement).value })} aria-label={t("chat.distilledHeading")} />
          <textarea rows={3} value={distilled.lesson} onInput={e => setDistilled({ ...distilled, lesson: (e.target as HTMLTextAreaElement).value })} aria-label={t("chat.distilledBody")} />
          {distilled.markId && (
            <label class="small muted"><input type="checkbox" checked={!!distilled.dropMark} onChange={e => setDistilled({ ...distilled, dropMark: (e.target as HTMLInputElement).checked })} /> {t("chat.dropHighlightToo")}</label>
          )}
          <div class="row">
            <button type="button" class="btn" onClick={async () => {
              const { putLesson } = await import("../wiser/data");
              const id = `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
              await putLesson({
                id,
                title: distilled.title.trim() || p.book.title,
                body: distilled.lesson.trim(),
                summary: distilled.summary.trim() || distilled.lesson.trim().slice(0, 140),
                people: p.book.author ? [p.book.author] : [],
                models: [],
                topics: [p.book.title],
                lang: (navigator.language || "en").slice(0, 2),
                src: "ai",
                made: Date.now(),
              });
              if (distilled.dropMark && distilled.markId) p.onMarkRemoved?.(distilled.markId);
              await clearChat(key);
              setTurns([]);
              setDistilled(null);
              toast(t("chat.lessonSaved"));
            }}>{t("chat.saveLessonClear")}</button>
            {distilled.markId && p.onSaveMarkNote && (
              <button type="button" class="btn ghost" onClick={async () => {
                p.onSaveMarkNote!(distilled.markId!, `${distilled.title}: ${distilled.lesson}`);
                await clearChat(key);
                setTurns([]);
                setDistilled(null);
                toast(t("chat.noteSaved"));
              }}>{t("chat.saveToHighlight")}</button>
            )}
          </div>
        </div>
      )}
      {sel && (
        <div class="asksel">
          <blockquote>{sel.text.length > 220 ? sel.text.slice(0, 220) + "…" : sel.text}</blockquote>
          <button class="icon" aria-label={t("chat.dismissSelection")} onClick={() => setSel(null)}>×</button>
        </div>
      )}
      {sel && skills.length > 0 && !live && (
        <div class="row quickprompts sel-skills">
          {skills.slice(0, 4).map(sk => (
            <button key={sk.id} type="button" class="chip small" onClick={() => void send(sk.prompt)}>{sk.name}</button>
          ))}
        </div>
      )}
      {imgs.length > 0 && <div class="askimgs">{imgs.map((im, i) => <span key={i} class="thumb"><img alt={t("chat.picture", { n: i + 1 })} src={`data:${im.mime};base64,${im.data}`} /><button class="icon" aria-label={t("chat.removePicture", { n: i + 1 })} onClick={() => setImgs(imgs.filter((_, j) => j !== i))}>×</button></span>)}</div>}
      <form class="askbox" onSubmit={e => { e.preventDefault(); send(); }}>
        <textarea ref={input} rows={2} value={q} placeholder={sel ? t("chat.askAboutSelection") : t("chat.askAboutBook")} aria-label={t("chat.question")}
          onInput={e => setQ((e.target as HTMLTextAreaElement).value)}
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } }} />
        <div class="row">
          {r.route.vision && <label class="icon" aria-label={t("chat.addPicture")} title={t("chat.addPicture")}>
            <input type="file" accept="image/*" hidden multiple onChange={async e => { const fs = [...((e.target as HTMLInputElement).files || [])].slice(0, 4); (e.target as HTMLInputElement).value = ""; const got = await Promise.all(fs.map(picture)); setImgs([...imgs, ...got].slice(0, 4)); }} />
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><rect x="1.5" y="3" width="15" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.5" /><circle cx="6" cy="7.5" r="1.5" fill="currentColor" /><path d="M2 14l4.5-4.5 3 3 2.5-2.5 4 4" fill="none" stroke="currentColor" stroke-width="1.5" /></svg>
          </label>}
          {voice !== "none" && <button type="button" class={`icon ${listening ? "on" : ""}`} aria-label={listening ? t("chat.stopDictation") : t("chat.dictate")} aria-pressed={listening} onClick={dictate}>
            <svg width="16" height="18" viewBox="0 0 16 18" aria-hidden="true"><rect x="5" y="1.5" width="6" height="10" rx="3" fill="none" stroke="currentColor" stroke-width="1.5" /><path d="M2.5 8.5a5.5 5.5 0 0011 0M8 14v2.5" fill="none" stroke="currentColor" stroke-width="1.5" /></svg>
          </button>}
          {canRecord() && (
            <button type="button" class="chip small" title={t("voice.talkHint")} onClick={async () => {
              if (!VoiceModal) { const m = await import("./voice-chat"); setVoiceModal(() => m.VoiceChat); }
              setTalking(true);
            }}>{t("voice.talk")}</button>
          )}
          <button type="button" class={`icon ${autoSpeak ? "on" : ""}`} aria-label={t("voice.autoSpeak")} aria-pressed={autoSpeak} title={t("voice.autoSpeak")} onClick={() => {
            const next = !autoSpeak; setAutoSpeak(next);
            try { localStorage.setItem("vic:ask:speak", next ? "1" : "0"); } catch { /* ignore */ }
            if (!next) stopSpeaking();
          }}>
            <svg width="17" height="17" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 7h3l4-3.5v11L6 11H3z" fill="currentColor" /><path d="M12.5 6.2a4 4 0 0 1 0 5.6M14.6 4.1a7 7 0 0 1 0 9.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>
          </button>
          <span class="grow" />
          {turns.length > 0 && !live && <button type="button" class="link" disabled={distilling} onClick={async () => {
            if (!r) return;
            setDistilling(true);
            try {
              const quote = sel?.text || turns.find(x => x.selection)?.selection;
              const d = await distillLesson(r.route, r.key, p.book, turns, quote);
              setDistilled({ ...d, markId: lastMarkId.current, dropMark: false });
            } catch { toast(t("chat.somethingWrong")); }
            finally { setDistilling(false); }
          }}>{distilling ? t("chat.distilling") : t("chat.keepLesson")}</button>}
          {turns.length > 0 && !live && <button type="button" class="link" onClick={async () => { await clearChat(key); setTurns([]); setDistilled(null); }}>{t("chat.clear")}</button>}
          {live ? <button type="button" class="btn ghost" onClick={() => stop.current?.abort()}>{t("chat.stop")}</button> : <button class="btn" disabled={!q.trim()}>{t("chat.ask")}</button>}
        </div>
      </form>
      {talking && VoiceModal && (
        <VoiceModal
          book={p.book}
          scope={scope()}
          history={turns}
          lang={lang}
          onTurns={(u, a) => {
            const next = [...turns, u, a];
            setTurns(next);
            void saveChat(key, next);
          }}
          onClose={() => setTalking(false)}
        />
      )}
      </>}
    </div>
  );
}
