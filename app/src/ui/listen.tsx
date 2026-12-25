// What a book read aloud adds to the player: behind "more", the voice (each one heard before it is chosen), saving
// the sentence just heard and reading along; and one line when the voice is missing or still arriving.
import "../core/i18n-more";
import { useEffect, useState } from "preact/hooks";
import { listen, onListen, setVoice, previewVoice, stop, stopPreview, setSystemVoiceName } from "./player";
import { deviceVoiceName, deviceVoices, hasStudio, studioDone, voiceNote } from "../models/voice";
import { STUDIO_VOICES } from "../models/native-tts";
import { t } from "../core/i18n";
import { change, extras, sound, type Sound } from "../core/sound";
import { Icon, ICON } from "./icons";

function useVoices() {
  const [, tick] = useState(0);
  useEffect(() => onListen(() => tick(n => n + 1)), []);
  useEffect(() => {
    if (typeof speechSynthesis === "undefined") return;
    const on = () => tick(n => n + 1);
    speechSynthesis.addEventListener?.("voiceschanged", on);
    return () => speechSynthesis.removeEventListener?.("voiceschanged", on);
  }, []);
}
const voices = (lang: string) => studioDone() && hasStudio(lang)
  ? STUDIO_VOICES.map(v => ({ id: v.id as string, name: v.name as string, tone: v.tone as string, on: v.id === listen.voice, studio: true }))
  : deviceVoices(lang).map((v, k, all) => ({ id: v.name, name: v.name, tone: v.lang, on: all.some(x => x.name === deviceVoiceName()) ? v.name === deviceVoiceName() : k === 0, studio: false }));

// the voices, each with a sample to hear
function Voices({ lang, close }: { lang: string; close(): void }) {
  useVoices();
  const [trying, setTrying] = useState("");
  useEffect(() => stopPreview, []);
  const hear = (id: string, studio: boolean) => {
    if (trying === id) { stopPreview(); setTrying(""); return; }
    setTrying(id);
    void previewVoice(id, lang, studio ? "studio" : "system").finally(() => setTrying(cur => (cur === id ? "" : cur)));
  };
  return (
    <ul class="voices" role="radiogroup" aria-label={t("listen.chooseVoice")}>
      {voices(lang).map(v => (
        <li key={v.id}>
          <button type="button" class="sh-row" role="radio" aria-checked={v.on} onClick={() => { stopPreview(); if (v.studio) setVoice(v.id); else setSystemVoiceName(v.id); close(); }}>
            <span class="sh-label">{v.name}<small>{v.tone}</small></span>{v.on && <Icon d={ICON.check} />}
          </button>
          <button type="button" class="hear" aria-label={`${t("listen.preview")} ${v.name}`} aria-pressed={trying === v.id} onClick={() => hear(v.id, v.studio)}>
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d={trying === v.id ? "M4 4h8v8H4z" : "M4.6 2.6a.8.8 0 0 1 1.2-.7l8 5.4a.8.8 0 0 1 0 1.4l-8 5.4a.8.8 0 0 1-1.2-.7z"} fill="currentColor" /></svg>
          </button>
        </li>
      ))}
    </ul>
  );
}

// the one line above the controls: only for something to do or to wait for
function note(lang: string): Sound["note"] {
  if (listen.engine === "neural") return null;
  return voiceNote(lang) ?? (listen.engine === "none" && !listen.waiting && listen.on && !studioDone() ? { text: t("listen.noVoice") } : null);
}

export function ListenExtras({ lang, onSave, onReadAlong }: { lang: string; onSave: () => void; onReadAlong: () => void }) {
  useVoices();
  const n = listen.on ? note(lang) : null, all = listen.on ? voices(lang) : [], mine = all.find(v => v.on);
  const said = JSON.stringify([listen.on, n?.text, n?.label, mine?.name, all.length]);
  useEffect(() => {
    if (!listen.on) return;
    if (sound.get()?.note?.text !== n?.text) change("listen", { note: n });
    extras.set([
      { icon: ICON.marks, label: t("listen.saveHint"), run: onSave },
      ...(all.length ? [{ icon: ICON.voice, label: t("listen.voice"), value: mine?.name.split(/[\s(]/)[0], body: ({ close }: { close(): void }) => <Voices lang={lang} close={close} /> }] : []),
      { icon: ICON.mic, label: t("readAlong.label"), run: onReadAlong },
      { icon: ICON.close, label: t("listen.stop"), run: stop },
    ]);
  }, [said, lang]);
  useEffect(() => () => extras.set([]), []);
  return null;
}
export * as player from "./player";
