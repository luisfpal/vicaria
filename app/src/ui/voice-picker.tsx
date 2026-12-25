// Compact on-the-spot Voice Picker for Chat, Studio, Ask, and Talk: lets readers switch between
// Natural AI voices (OpenAI gpt-4o-mini-tts & Google Gemini 2.5 Flash TTS, seamless English/Spanish code-switching),
// offline Studio voices (Supertonic 3), and neutral device voices, plus playback speed.
import "../core/i18n-more";
import { useEffect, useRef, useState } from "preact/hooks";
import { t } from "../core/i18n";
import {
  CLOUD_VOICES,
  GEMINI_VOICES,
  getCloudVoice,
  getGeminiVoice,
  getVoiceEngine,
  hasCloudTtsKey,
  hasGeminiTtsKey,
  onVoicePref,
  setCloudVoice,
  setGeminiVoice,
  setVoiceEngine,
} from "../ai/cloud-tts";
import {
  STUDIO_VOICES,
  getStudioVoice,
  isNativeTts,
  nativeTtsProgress,
  onNativeTts,
  setStudioVoice,
} from "../models/native-tts";
import { activeVoiceLabel, speakMarkdown } from "../ai/speak";
import { MAX_RATE, MIN_RATE, setVoiceRate, voiceRate } from "../models/voice";
import { fmtRate } from "../core/sound";
import { use } from "./state";

export function VoicePickerButton({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [, bump] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const u1 = onVoicePref(() => bump(n => n + 1));
    const u2 = onNativeTts(() => bump(n => n + 1));
    return () => { u1(); u2(); };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    addEventListener("mousedown", onDown);
    addEventListener("keydown", onKey);
    return () => { removeEventListener("mousedown", onDown); removeEventListener("keydown", onKey); };
  }, [open]);

  const hasOpenAi = hasCloudTtsKey();
  const hasGemini = hasGeminiTtsKey();
  const hasStudio = isNativeTts() && nativeTtsProgress().status === "done";
  const engine = getVoiceEngine();
  const cloudVoice = getCloudVoice();
  const geminiVoice = getGeminiVoice();
  const studioVoice = getStudioVoice();
  const rate = use(voiceRate);
  const label = activeVoiceLabel();

  const pickOpenAi = (id: string) => {
    setCloudVoice(id);
    setVoiceEngine("openai");
    bump(n => n + 1);
  };
  const pickGemini = (id: string) => {
    setGeminiVoice(id);
    setVoiceEngine("gemini");
    bump(n => n + 1);
  };
  const pickStudio = (id: string) => {
    setStudioVoice(id);
    setVoiceEngine("studio");
    bump(n => n + 1);
  };
  const pickDevice = () => {
    setVoiceEngine("device");
    bump(n => n + 1);
  };
  const preview = (e: Event, fn: () => void) => {
    e.stopPropagation();
    fn();
    void speakMarkdown(t("studio.voiceSample"), "en");
  };

  const deviceSelected = engine === "device" || (!hasStudio && engine !== "openai" && engine !== "gemini");

  return (
    <div class="vpick-wrap" ref={wrapRef}>
      <button
        type="button"
        class={`chip small vpick-btn ${open ? "on" : ""}`}
        aria-expanded={open}
        aria-haspopup="menu"
        title={t("studio.voiceChoose")}
        onClick={() => setOpen(o => !o)}
      >
        <svg width="14" height="14" viewBox="0 0 18 18" aria-hidden="true">
          <path d="M2.5 7.5v3M5.8 5v8M9 2.5v13M12.2 5v8M15.5 7.5v3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
        </svg>
        {!compact && <span>{label}</span>}
      </button>

      {open && (
        <div class="vpick-pop" role="menu" aria-label={t("studio.voiceChoose")}>
          <div class="vpick-head">
            <b>{t("studio.voiceChoose")}</b>
            <div class="vpick-rate" role="group" aria-label={t("listen.speed")}>
              <button type="button" class="icon" aria-label={t("sound.slower")} disabled={rate <= MIN_RATE} onClick={() => setVoiceRate(rate - 0.05)}>−</button>
              <output>{fmtRate(rate)}×</output>
              <button type="button" class="icon" aria-label={t("sound.faster")} disabled={rate >= MAX_RATE} onClick={() => setVoiceRate(rate + 0.05)}>+</button>
            </div>
          </div>

          {hasOpenAi && (
            <div class="vpick-sec">
              <div class="vpick-sec-h">
                <span>{t("studio.voiceCloud")}</span>
                <small class="muted">EN · ES</small>
              </div>
              {CLOUD_VOICES.map(v => {
                const on = engine === "openai" && cloudVoice === v.id;
                return (
                  <div key={v.id} class={`vpick-row ${on ? "on" : ""}`}>
                    <button type="button" class="vpick-main" role="menuitemradio" aria-checked={on} onClick={() => pickOpenAi(v.id)}>
                      <b>{v.name}</b>
                      <span class="muted small">{v.tone}</span>
                    </button>
                    <button type="button" class="vpick-play" aria-label={t("studio.voicePreview")} onClick={e => preview(e, () => pickOpenAi(v.id))}>▶</button>
                  </div>
                );
              })}
            </div>
          )}

          {hasGemini && (
            <div class="vpick-sec">
              <div class="vpick-sec-h">
                <span>{t("studio.voiceGemini")}</span>
                <small class="muted">EN · ES</small>
              </div>
              {GEMINI_VOICES.map(v => {
                const on = engine === "gemini" && geminiVoice === v.id;
                return (
                  <div key={v.id} class={`vpick-row ${on ? "on" : ""}`}>
                    <button type="button" class="vpick-main" role="menuitemradio" aria-checked={on} onClick={() => pickGemini(v.id)}>
                      <b>{v.name}</b>
                      <span class="muted small">{v.tone}</span>
                    </button>
                    <button type="button" class="vpick-play" aria-label={t("studio.voicePreview")} onClick={e => preview(e, () => pickGemini(v.id))}>▶</button>
                  </div>
                );
              })}
            </div>
          )}

          {hasStudio && (
            <div class="vpick-sec">
              <div class="vpick-sec-h">
                <span>{t("studio.voiceStudio")}</span>
                <small class="muted">{t("studio.voiceOffline")}</small>
              </div>
              {STUDIO_VOICES.map(v => {
                const on = (engine === "studio" || engine === "auto") && studioVoice === v.id;
                return (
                  <div key={v.id} class={`vpick-row ${on ? "on" : ""}`}>
                    <button type="button" class="vpick-main" role="menuitemradio" aria-checked={on} onClick={() => pickStudio(v.id)}>
                      <b>{v.name}</b>
                      <span class="muted small">{v.tone}</span>
                    </button>
                    <button type="button" class="vpick-play" aria-label={t("studio.voicePreview")} onClick={e => preview(e, () => pickStudio(v.id))}>▶</button>
                  </div>
                );
              })}
            </div>
          )}

          <div class="vpick-sec">
            <div class={`vpick-row ${deviceSelected ? "on" : ""}`}>
              <button
                type="button"
                class="vpick-main"
                role="menuitemradio"
                aria-checked={deviceSelected}
                onClick={pickDevice}
              >
                <b>{t("studio.voiceDevice")}</b>
                <span class="muted small">{t("studio.voiceDeviceHint")}</span>
              </button>
              <button type="button" class="vpick-play" aria-label={t("studio.voicePreview")} onClick={e => preview(e, pickDevice)}>▶</button>
            </div>
          </div>

          {!hasOpenAi && !hasGemini && (
            <p class="muted small" style="margin:4px 6px 2px;line-height:1.35">{t("studio.voiceCloudHint")}</p>
          )}
        </div>
      )}
    </div>
  );
}
