// Read along: the reader reads the highlighted sentence aloud and the app listens (on-device Whisper), then shows the
// words it heard. A sentence read well moves on by itself; a stumble shows the word, with Hear it, Again and Next.
// For a child learning to read and an adult who reads poorly, the telephone principle at its fullest: the voice they
// already have is the way in. After CMU's Project LISTEN Reading Tutor. The matching is src/core/read-along.ts.
import "../core/i18n-more";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { utterances, startIndex, rangeOfPart, type Utt } from "./player";
import { alignReading, type ReadResult } from "../core/read-along";
import { recordUtteranceVad, speakMarkdown, stopSpeaking } from "../ai/speak";
import { transcribe, canRecord } from "../ai/whisper";
import { listeningReady } from "./mic";
import { t } from "../core/i18n";

const GOOD = 0.85; // share of words heard for a sentence to count as read
type Phase = "starting" | "listening" | "checking" | "good" | "stumble" | "error";
const H = (globalThis as unknown as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights;
const Hl = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
const paint = (name: string, ranges: (Range | null)[]) => { if (!H || !Hl) return; const rs = ranges.filter((r): r is Range => !!r); if (rs.length) H.set(name, new Hl(...rs)); else H.delete(name); };

export function ReadAlongBar(p: { prose: HTMLElement; startBlock: number; lang: string; author?: string; onClose: () => void }) {
  const list = useMemo<Utt[]>(() => utterances(p.prose, 0, p.lang, p.author).filter(u => !u.heading) /* the title and the byline are not for reading practice */, []);
  const [k, setK] = useState(() => startIndex(list, p.startBlock, scrollY));
  const [phase, setPhase] = useState<Phase>("starting");
  const [level, setLevel] = useState(0);
  const [result, setResult] = useState<ReadResult | null>(null);
  const [heardText, setHeardText] = useState(""); // what the recognizer heard (kept on the bar for checks)
  const [round, setRound] = useState(0); // bumps to listen again to the same sentence
  const stop = useRef<AbortController | null>(null);
  const u = list[k];

  useEffect(() => () => { stop.current?.abort(); stopSpeaking(); paint("vic-reading", []); paint("vic-missed", []); }, []);
  useEffect(() => {
    if (!u) return;
    let live = true;
    const ac = new AbortController(); stop.current = ac;
    paint("vic-missed", []); setResult(null);
    const whole = rangeOfPart(u, 0, u.text.length); paint("vic-reading", [whole]);
    whole?.startContainer.parentElement?.closest("[data-b]")?.scrollIntoView({ block: "center", behavior: "smooth" });
    (async () => {
      if (!canRecord()) { setPhase("error"); return; }
      if (!(await listeningReady())) { if (live) { setPhase("error"); } return; }
      if (!live) return;
      setPhase("listening");
      let rec: { samples: Float32Array; spoke: boolean };
      try { rec = await recordUtteranceVad(rms => live && setLevel(Math.min(1, rms * 10)), ac.signal); }
      catch { if (live) setPhase("error"); return; }
      if (!live || ac.signal.aborted) return;
      setLevel(0); setPhase("checking");
      const heard = rec.spoke ? await transcribe(rec.samples, p.lang).catch(() => "") : "";
      if (!live) return;
      setHeardText(`${rec.spoke ? "spoke" : "silent"}:${rec.samples.length}:${heard}`);
      const r = alignReading(u.text, heard, p.lang.slice(0, 2));
      setResult(r);
      paint("vic-missed", r.words.filter(w => w.state === "missed").map(w => rangeOfPart(u, w.start, w.end)));
      if (r.accuracy >= GOOD) { setPhase("good"); setTimeout(() => { if (live) setK(x => Math.min(list.length - 1, x + 1)); }, 900); }
      else setPhase("stumble");
    })();
    return () => { live = false; ac.abort(); };
  }, [k, round]);

  if (!u) return null;
  const missed = result?.words.filter(w => w.state === "missed") ?? [];
  const status = phase === "listening" ? t("readAlong.listening") : phase === "checking" ? t("readAlong.checking")
    : phase === "good" ? t("readAlong.good") : phase === "stumble" ? (missed.length ? t("readAlong.stumble", { word: missed[0].word }) : t("readAlong.notHeard"))
    : phase === "error" ? t("readAlong.needsMic") : t("readAlong.starting");
  return (
    <div class="listenbar readalong" dir="ltr" role="toolbar" aria-label={t("readAlong.label")} data-heard={heardText}>
      <span class="lstatus msg" aria-live="polite">{status}</span>
      <span class={`ralevel ${phase === "listening" ? "on" : ""}`} aria-hidden="true"><i style={{ transform: `scaleY(${0.2 + level * 0.8})` }} /></span>
      {phase === "stumble" && <>
        <button class="chip" onClick={() => void speakMarkdown(missed.length ? missed[0].word : u.speech, p.lang)}>{t("readAlong.hearWord")}</button>
        <button class="chip" onClick={() => void speakMarkdown(u.speech, p.lang)}>{t("readAlong.hearSentence")}</button>
        <button class="chip" onClick={() => { stopSpeaking(); setRound(n => n + 1); }}>{t("readAlong.again")}</button>
      </>}
      <button class="chip" onClick={() => { stopSpeaking(); setK(x => Math.min(list.length - 1, x + 1)); }}>{t("readAlong.next")}</button>
      <span class="lleft">{k + 1}/{list.length}</span>
      <button class="icon close" aria-label={t("readAlong.stop")} onClick={p.onClose}>×</button>
    </div>
  );
}
