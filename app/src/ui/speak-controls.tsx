// Compact inline audio controls for any AI reply (YouTube summaries, Book Ask, Chapter Cards,
// Library Brain, Model Studio, and Wiser follow-up chats). Idle shows one quiet Listen button;
// active expands to Pause/Resume, speed cycle, Stop, and progress while keeping audio alive
// across drawer closes and lock-screen controls via speakMarkdown's MediaSession bridge.
import "../core/i18n-more";
import { useEffect, useRef, useState } from "preact/hooks";
import { t } from "../core/i18n";
import type { SpeakPlaybackState } from "../ai/speak";

type SpeakMod = typeof import("../ai/speak");

export function SpeakControls({
  text,
  lang,
  title,
  sourceId,
  chip,
}: {
  text: string;
  lang: string;
  title?: string;
  sourceId: string;
  chip?: boolean;
}) {
  const modRef = useRef<SpeakMod | null>(null);
  const [st, setSt] = useState<SpeakPlaybackState>({
    active: false,
    paused: false,
    index: 0,
    total: 0,
    rate: 1,
    sourceId: "",
    error: "",
  });

  useEffect(() => {
    let live = true;
    let off = () => {};
    void import("../ai/speak").then(sp => {
      if (!live) return;
      modRef.current = sp;
      sp.prewarmSpeech();
      const sync = () => { if (live) setSt(sp.getSpeakState()); };
      sync();
      off = sp.onSpeakChange(sync);
    }).catch(() => {});
    return () => { live = false; off(); };
  }, []);

  const isThis = st.active && st.sourceId === sourceId;

  async function togglePlay() {
    const sp = modRef.current ?? await import("../ai/speak");
    modRef.current = sp;
    const cur = sp.getSpeakState();
    if (!cur.active || cur.sourceId !== sourceId) {
      void sp.speakMarkdown(text, lang, { title: title || "Vicaria", sourceId });
    } else if (cur.paused) {
      sp.resumeSpeaking();
    } else {
      sp.pauseSpeaking();
    }
  }

  async function cycleRate() {
    const sp = modRef.current ?? await import("../ai/speak");
    modRef.current = sp;
    const rates = sp.SPEAK_RATES;
    const idx = rates.findIndex(r => r > st.rate + 0.01);
    const next = idx >= 0 ? rates[idx] : rates[0];
    sp.setSpeakRate(next);
  }

  if (!isThis) {
    return (
      <button
        type="button"
        class={chip ? "chip small ico-inline" : "link small ico-inline"}
        onClick={() => void togglePlay()}
      >
        <svg width="14" height="14" viewBox="0 0 18 18" aria-hidden="true">
          <path d="M3 7h3l4-3.5v11L6 11H3z" fill="currentColor" />
          <path d="M12.5 6.2a4 4 0 0 1 0 5.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        </svg>
        <span>{t("voice.listen")}</span>
      </button>
    );
  }

  const pct = st.total > 1 ? Math.min(100, Math.max(0, Math.round(((st.index + 1) / st.total) * 100))) : 0;

  return (
    <span class="speak-inline" role="group" aria-label={t("voice.listen")}>
      <button type="button" class="chip small on ico-inline" onClick={() => void togglePlay()}>
        {st.paused
          ? <><svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 2.7a.8.8 0 0 1 1.2-.7l8.2 5.3a.8.8 0 0 1 0 1.4L5.4 14a.8.8 0 0 1-1.2-.7V2.7z" fill="currentColor" /></svg><span>{t("listen.play")}</span></>
          : <><svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><rect x="3.2" y="2.5" width="3.4" height="11" rx="1.2" fill="currentColor" /><rect x="9.4" y="2.5" width="3.4" height="11" rx="1.2" fill="currentColor" /></svg><span>{t("listen.pause")}</span></>}
      </button>
      <button type="button" class="chip small" aria-label={t("listen.speed")} onClick={() => void cycleRate()}>
        {st.rate}×
      </button>
      <button type="button" class="link small" onClick={() => modRef.current?.stopSpeaking()}>
        {t("voice.stop")}
      </button>
      {st.total > 1 && <span class="muted small speak-pct">{pct}%</span>}
    </span>
  );
}
