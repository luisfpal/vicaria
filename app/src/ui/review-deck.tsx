// Shared calm Daily Review & Serendipity deck used in Wiser > Today and Places > Clips ("Revisit").
// Direct-first (Readwise / mymind) with opt-in Recall mode (Bjork), visual photo cards with blob-existence
// guards, collapsed Gollwitzer If/Then "Apply" reflection ("Learning is changing behavior"), and Undo on Done.
import "../core/i18n-more";
import { useEffect, useState } from "preact/hooks";
import { t, lang } from "../core/i18n";
import { kindOf } from "../core/kinds";
import { go, library, toast } from "./state";
import {
  nextIntervalDays,
  recallCue,
  type ReviewGrade,
  type ReviewItem,
  type ReviewState,
} from "../wiser/review";
import { acquireClipImageUrl, peekClipImageUrl, releaseClipImageUrl } from "../wiser/clips";
import { MicButton, useDictation } from "./mic";

const RECALL_KEY = "vic:review:recall";
const kindIn = (id: string) => kindOf(library.get().find(b => b.id === id) ?? {});

function readRecallPref(): boolean {
  try { return localStorage.getItem(RECALL_KEY) === "1"; } catch { return false; }
}

export interface ReviewDeckProps {
  items: ReviewItem[];
  revState: ReviewState;
  doneInSession: number;
  sessionGoal: number;
  title?: string;
  onGrade: (item: ReviewItem, action: ReviewGrade | "snooze") => void;
  onApply: (item: ReviewItem, intention: string) => Promise<void>;
  onMore?: () => void;
  hasMore?: boolean;
  onClose?: () => void;
}

export function ReviewDeck({
  items,
  revState,
  doneInSession,
  sessionGoal,
  title,
  onGrade,
  onApply,
  onMore,
  hasMore,
  onClose,
}: ReviewDeckProps) {
  const [skippedIds, setSkippedIds] = useState<Set<string>>(() => new Set());
  const [recallMode, setRecallMode] = useState<boolean>(readRecallPref);
  const [revealed, setRevealed] = useState(false);
  const [recalled, setRecalled] = useState("");
  const [applyOpen, setApplyOpen] = useState(false);
  const [applyText, setApplyText] = useState("");
  const [savingApply, setSavingApply] = useState(false);
  const [savedApply, setSavedApply] = useState<string | null>(null);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [imgReady, setImgReady] = useState(true);
  const [speaking, setSpeaking] = useState(false);

  const visibleItems = items.filter(it => !skippedIds.has(it.id));
  const current = visibleItems[0] ?? null;

  const recallMic = useDictation({ text: recalled, setText: setRecalled });
  const applyMic = useDictation({ text: applyText, setText: setApplyText });

  const canRecall = !!current && !current.img && (
    current.kind === "model"
    || !!recallCue(current.text)
    || !!(current.by || current.from || current.tags.length)
  );
  const showRecallGate = recallMode && canRecall && !revealed;

  // Reset per-card UI state when advancing
  useEffect(() => {
    setRevealed(false);
    setRecalled("");
    setApplyOpen(false);
    setApplyText(current?.note || "");
    setSavedApply(null);
    setSpeaking(false);
  }, [current?.id]);

  // Load visual photo card blob & silently skip without grading if blob is absent on this device
  useEffect(() => {
    if (!current?.img) {
      setImgUrl(null);
      setImgReady(true);
      return;
    }
    const imgKey = current.img;
    const cached = peekClipImageUrl(imgKey, "full") ?? peekClipImageUrl(imgKey, "thumb");
    setImgUrl(cached);
    setImgReady(!!cached);
    let live = true;
    let acqFull = false;
    acquireClipImageUrl(imgKey, "full")
      .then(u => {
        if (!live) {
          if (u) releaseClipImageUrl(imgKey, "full");
          return;
        }
        if (u) {
          acqFull = true;
          setImgUrl(u);
          setImgReady(true);
        } else {
          // Blob missing on this device: skip cleanly without penalizing spaced repetition
          setSkippedIds(prev => {
            const next = new Set(prev);
            next.add(current.id);
            return next;
          });
        }
      })
      .catch(() => {
        if (!live) return;
        setSkippedIds(prev => {
          const next = new Set(prev);
          next.add(current.id);
          return next;
        });
      });
    return () => {
      live = false;
      if (acqFull) releaseClipImageUrl(imgKey, "full");
    };
  }, [current?.id, current?.img]);

  useEffect(() => () => {
    void import("../ai/speak").then(s => s.stopSpeaking()).catch(() => {});
  }, []);

  function toggleRecallMode() {
    const next = !recallMode;
    setRecallMode(next);
    setRevealed(false);
    try { localStorage.setItem(RECALL_KEY, next ? "1" : "0"); } catch { /* ignore */ }
  }

  async function saveApply(e: Event) {
    e.preventDefault();
    const clean = applyText.trim();
    if (!current || !clean || savingApply) return;
    setSavingApply(true);
    try {
      await onApply(current, clean);
      setSavedApply(clean);
      setApplyOpen(false);
      toast(t("wiser.applySaved"));
    } catch {
      toast(t("reader.saveFailed"));
    } finally {
      setSavingApply(false);
    }
  }

  const keepDays = current ? nextIntervalDays(revState[current.id], "keep") : 1;
  const totalInRun = Math.max(sessionGoal, doneInSession + visibleItems.length);
  const progressPct = Math.min(100, Math.round((doneInSession / Math.max(1, Math.min(sessionGoal, totalInRun))) * 100));
  const shownNote = savedApply ?? current?.note;
  const metaLine = current ? [current.by, current.from].filter(Boolean).join(" · ") : "";

  return (
    <div class="revbox">
      <div class="row revhead">
        <h2>{title || t("wiser.reviewTitle")}</h2>
        <span class="grow" />
        {current && (
          <span class="muted small rev-count">
            {Math.min(doneInSession + 1, sessionGoal)} / {Math.min(sessionGoal, totalInRun)}
          </span>
        )}
        {current && canRecall && (
          <button
            type="button"
            class={`chip small ${recallMode ? "on" : ""}`}
            aria-pressed={recallMode}
            onClick={toggleRecallMode}
          >
            {t("wiser.recallToggle")}
          </button>
        )}
        {onClose && (
          <button type="button" class="icon" aria-label={t("reader.close")} onClick={onClose}>×</button>
        )}
      </div>

      <div class="rev-prog" aria-hidden="true">
        <div style={{ width: `${current ? progressPct : 100}%` }} />
      </div>

      {current ? (
        showRecallGate ? (
          <article class="revcard recall">
            {current.kind === "model" ? (
              <>
                <p class="muted small">{t("wiser.modelBadge")} · {current.discipline}</p>
                <h3 style="margin:6px 0 8px">{current.modelName}</h3>
                <p class="small">{t("wiser.modelRecallAsk")}</p>
              </>
            ) : (
              <>
                <p class="muted small">
                  {metaLine}
                  {current.tags.length ? ` · ${current.tags.join(", ")}` : ""}
                </p>
                {recallCue(current.text) && <blockquote class="wtext cue">{recallCue(current.text)}…</blockquote>}
                <p class="small">{t("wiser.recallAsk")}</p>
              </>
            )}
            <div class="saybox">
              <textarea
                rows={1}
                value={recalled}
                placeholder={recallMic.available ? t("wiser.recallSay") : t("wiser.recallType")}
                aria-label={t("wiser.recallAsk")}
                maxLength={600}
                onInput={e => setRecalled((e.target as HTMLTextAreaElement).value)}
              />
              <MicButton d={recallMic} label={t("close.say")} />
            </div>
            <div class="row revact">
              <button type="button" class="btn small" onClick={() => setRevealed(true)}>{t("wiser.recallShow")}</button>
            </div>
          </article>
        ) : (
          <article class="revcard">
            {recalled.trim() && (
              <p class="small muted">{t("close.yours")} <i>{recalled.trim()}</i></p>
            )}
            {current.kind === "model" && <h3 style="margin:0 0 6px">{current.modelName}</h3>}
            {current.tags.length > 0 && (
              <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:6px">
                {current.tags.map(x => <span key={x} class="revdom">{x}</span>)}
              </div>
            )}
            {current.img && (
              <div class="rev-img-wrap">
                {imgUrl && imgReady
                  ? <img src={imgUrl} alt={current.text || t("clips.photoAlt")} />
                  : <div class="clip-thumb-ph" style="height:220px" />}
              </div>
            )}
            {current.text.trim() && <blockquote class="wtext">{current.text}</blockquote>}
            {current.examples && current.examples.length > 0 && (
              <ul class="small muted" style="margin:8px 0;padding-left:18px">
                {current.examples.map((ex, ei) => <li key={ei}>{ex}</li>)}
              </ul>
            )}
            {shownNote && <p class="wact">{t("wiser.try", { act: shownNote })}</p>}
            {metaLine && <p class="muted small" style="margin:4px 0 0">{metaLine}</p>}

            {applyOpen && (
              <form class="rev-apply" onSubmit={e => void saveApply(e)}>
                <div class="saybox">
                  <input
                    type="text"
                    class="grow"
                    maxLength={300}
                    value={applyText}
                    placeholder={t("wiser.applyPlaceholder")}
                    aria-label={t("wiser.applyPlaceholder")}
                    onInput={e => setApplyText((e.target as HTMLInputElement).value)}
                  />
                  <MicButton d={applyMic} label={t("close.say")} />
                </div>
                <div class="row" style="gap:8px;justify-content:flex-end">
                  <button type="button" class="link small" onClick={() => setApplyOpen(false)}>{t("reader.close")}</button>
                  <button type="submit" class="btn small" disabled={savingApply || !applyText.trim()}>{t("clips.save")}</button>
                </div>
              </form>
            )}

            <div class="row revact rev-grade-row">
              <button type="button" class="btn ghost small" onClick={() => onGrade(current, "soon")}>{t("wiser.reviewSoon")}</button>
              <button type="button" class="btn small" onClick={() => onGrade(current, "keep")}>{t("wiser.reviewKeep", { n: keepDays })}</button>
              <button type="button" class="btn ghost small" onClick={() => onGrade(current, "mastered")}>{t("wiser.reviewMastered")}</button>
            </div>

            <div class="row rev-tools">
              <button
                type="button"
                class={`link small ${applyOpen || shownNote ? "on" : ""}`}
                onClick={() => setApplyOpen(o => !o)}
              >
                {t("wiser.applyBtn")}
              </button>
              <button type="button" class="link small" onClick={() => onGrade(current, "snooze")}>
                {t("wiser.reviewSnooze")}
              </button>
              {current.text.trim() && (
                <button
                  type="button"
                  class="link small"
                  onClick={async () => {
                    const sp = await import("../ai/speak");
                    if (speaking && sp.isSpeaking()) {
                      sp.stopSpeaking();
                      setSpeaking(false);
                    } else {
                      setSpeaking(true);
                      try { await sp.speakMarkdown(current.text, lang); }
                      finally { setSpeaking(false); }
                    }
                  }}
                >
                  {speaking ? t("voice.stop") : t("voice.listen")}
                </button>
              )}
              {current.text.trim() && (
                <button
                  type="button"
                  class="link small"
                  onClick={() => import("./share").then(m => m.openShare({
                    text: current.text,
                    note: shownNote,
                    author: current.by,
                    source: current.from,
                    domain: current.domain,
                  }))}
                >
                  {t("clips.shareCard")}
                </button>
              )}
              {current.text.trim() && (
                <button
                  type="button"
                  class="link small"
                  onClick={() => {
                    const prompt = t("clips.explorePrompt", { text: current.text.slice(0, 380) });
                    onClose?.();
                    go(`/ideas?tab=chat&ask=${encodeURIComponent(prompt)}`);
                  }}
                >
                  {t("clips.askBrain")}
                </button>
              )}
              {current.book && (
                <button
                  type="button"
                  class="link small"
                  onClick={() => {
                    onClose?.();
                    go(`/book/${current.book}`);
                  }}
                >
                  {t("wiser.reviewOpenBook", { k: kindIn(current.book) })}
                </button>
              )}
            </div>
          </article>
        )
      ) : (
        <div class="revcard rev-done">
          <p class="wtext" style="margin:0 0 8px">{t("wiser.reviewDone")}</p>
          <p class="muted small" style="margin:0 0 12px">{t("wiser.reviewDoneSub")}</p>
          <div class="row" style="gap:10px">
            {hasMore && onMore && (
              <button type="button" class="btn small" onClick={onMore}>{t("wiser.reviewMore")}</button>
            )}
            {onClose && (
              <button type="button" class="btn ghost small" onClick={onClose}>{t("reader.close")}</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
