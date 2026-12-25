// Hear it: one button for an answer, a lesson, a chapter card, a saved thought or a generated podcast. Pressed again it
// pauses; speed, position and stop are the app's player at the bottom, as for everything that sounds.
import "../core/i18n-more";
import { wakeVoice } from "../core/wake";
import { useEffect } from "preact/hooks";
import { t } from "../core/i18n";
import { sound } from "../core/sound";
import type { Said } from "../ai/speak";
import { use } from "./state";

export function useSpeech(sourceId: string, start: () => unknown): [boolean, () => void] {
  const s = use(sound), mine = s?.id === `speech:${sourceId}`, playing = mine && s!.playing;
  return [playing, () => { if (mine) (playing ? s!.act.pause : s!.act.play)(); else void start(); }];
}

const HEAR = <><path d="M3 7h3l4-3.5v11L6 11H3z" fill="currentColor" /><path d="M12.5 6.2a4 4 0 0 1 0 5.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></>;
const PAUSE = <path d="M5 3.8h2.6v10.4H5zM10.4 3.8H13v10.4h-2.6z" fill="currentColor" />;
export const HearIcon = ({ playing, size = 14 }: { playing: boolean; size?: number }) => <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden="true">{playing ? PAUSE : HEAR}</svg>;

// bare: only the drawing, for a small card
export function SpeakButton({ text, lang, sourceId, cls = "link small", bare, ...said }: Said & { text: string; lang: string; sourceId: string; cls?: string; bare?: boolean }) {
  const speak = () => (wakeVoice(), import("../ai/speak")).then(m => m.speakMarkdown(text, lang, { ...said, title: said.title || "Vicaria", sourceId }));
  const [playing, toggle] = useSpeech(sourceId, speak);
  useEffect(() => { if (!bare) void import("../ai/speak").then(m => m.prewarmSpeech()).catch(() => { /* loaded again by the tap */ }); }, []);
  const label = playing ? t("listen.pause") : t("voice.listen");
  return <button type="button" class={`${cls} hear-it${bare ? "" : " ico-inline"}`} aria-pressed={playing} {...(bare ? { "aria-label": label, title: label } : {})} onClick={toggle}><HearIcon playing={playing} />{!bare && <span>{label}</span>}</button>;
}
