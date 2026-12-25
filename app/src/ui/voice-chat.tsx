// Live Voice Conversation ("Talk to the book"): hands-free, bilingual (auto-detect en/es/90+),
// low-latency voice chat powered by native Whisper STT + book-grounded LLM streaming + Supertonic 3 studio voice.
// Tap the orb at any time to interrupt (barge-in) or send early.
import "../core/i18n-more";
import { Icon, ICON } from "./icons";
import { kindOf } from "../core/kinds";
import { useEffect, useRef, useState } from "preact/hooks";
import { activeRoute, AiError } from "../ai/providers";
import { prepare, askBook, type Turn, type BookInfo } from "../ai/ask";
import { passages as readPassages } from "../core/read";
import type { Scope } from "../ai/retrieve";
import { transcribe, warmDictation } from "../ai/whisper";
import { createSpeechStream, recordUtteranceVad, stopSpeaking, type SpeechQueue } from "../ai/speak";
import { hush } from "../core/sound";
import { t } from "../core/i18n";
import { VoicePickerButton } from "./voice-picker";

export interface CustomVoiceTarget {
  title: string;
  subtitle?: string;
  history: { role: "user" | "assistant"; content: string }[];
  onAsk: (
    question: string,
    history: { role: "user" | "assistant"; content: string }[],
    onDelta: (delta: string) => void,
    signal: AbortSignal,
  ) => Promise<string>;
  onTurn: (userText: string, assistantText: string) => void;
}

export interface VoiceChatProps {
  book?: BookInfo;
  scope?: Scope;
  history?: Turn[];
  lang: string;
  onTurns?: (user: Turn, assistant: Turn) => void;
  custom?: CustomVoiceTarget;
  onClose: () => void;
}

type Phase = "listening" | "transcribing" | "thinking" | "speaking" | "error";

const cleanSpokenDisplay = (s: string) =>
  s
    .replace(/\n?\s*FOLLOW[_ ]?UPS\s*:[\s\S]*$/i, "")
    .replace(/\s*\[\s*\d+\.\d+(?:\s*,\s*\d+\.\d+)*\s*\]/g, "")
    .replace(/\[([^\]\n]{2,80})\]/g, "$1")
    .trim();

// Spoken replies ran 70 to 100 s with a soft hint (measured 2026-12-07): this is a conversation, so the reply is a
// few sentences said aloud, and the output limit holds it there even when the model forgets.
const SPOKEN_HINT = [
  "THIS IS A LIVE SPOKEN CONVERSATION. Your reply is read aloud immediately as you speak, to someone listening rather than reading.",
  "Sound like a sharp, warm human thinking partner: use natural spoken phrasing and contractions, get straight to the point in 2 to 4 crisp sentences (~55-80 words), and weave book or author references naturally into speech instead of bracket tags.",
  "Never use bullet lists, headings, markdown symbols, citation brackets, follow-up tags, diagrams, or em dashes. Reply in the same language the person just spoke.",
  "These spoken rules override any length or formatting rule above.",
].join(" ");

export function VoiceChat(p: VoiceChatProps) {
  const [phase, setPhase] = useState<Phase>("listening");
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState("");
  const [reply, setReply] = useState("");
  const [err, setErr] = useState("");
  const alive = useRef(true);
  const recAbort = useRef<AbortController | null>(null);
  const reqAbort = useRef<AbortController | null>(null);
  const speechQ = useRef<SpeechQueue | null>(null);
  const histRef = useRef<Turn[]>(p.history ?? []);
  histRef.current = p.history ?? [];
  const customHistRef = useRef<{ role: "user" | "assistant"; content: string }[]>(p.custom?.history ?? []);
  if (p.custom) customHistRef.current = p.custom.history;

  const stopAll = () => {
    recAbort.current?.abort();
    reqAbort.current?.abort();
    speechQ.current?.cancel();
    stopSpeaking();
  };

  async function loop() {
    warmDictation();
    // the book's passages once per conversation, not once per question
    const book = p.book ? readPassages(p.book.id).catch(() => null) : Promise.resolve(null);
    while (alive.current) {
      const r = activeRoute();
      if (!r) { setPhase("error"); setErr(p.book ? t("chat.noKey", { k: kindOf(p.book) }) : t("ideas.aiNeedKey")); return; }
      setPhase("listening");
      setErr("");
      const rac = new AbortController();
      recAbort.current = rac;
      let samples: Float32Array;
      let spoke = false;
      // transcribe during the pause that may end the turn: if no more speech comes, the text is ready when the turn ends
      let early: { len: number; text: Promise<string> } | null = null;
      try {
        const res = await recordUtteranceVad(rms => { if (alive.current) setLevel(Math.min(1, rms * 10)); }, rac.signal,
          snap => { early = { len: snap.length, text: transcribe(snap, "auto", p.lang).catch(() => "") }; });
        samples = res.samples;
        spoke = res.spoke;
      } catch {
        if (!alive.current) return;
        setPhase("error");
        setErr(t("chat.micDenied"));
        return;
      }
      setLevel(0);
      if (!alive.current) return;
      if (!spoke && samples.length < 4800) continue;

      setPhase("transcribing");
      let text = "";
      try {
        // the early text holds if nothing but the closing silence came after it (at most the 1.6 s hang plus a frame)
        const e = early as { len: number; text: Promise<string> } | null;
        text = (e && samples.length - e.len <= 16000 * 1.8 ? await e.text : await transcribe(samples, "auto", p.lang)).trim();
      } catch {
        if (!alive.current) return;
        setPhase("error");
        setErr(t("chat.dictationFailed"));
        return;
      }
      if (!alive.current) return;
      if (!text) continue;
      setHeard(text);
      setReply("");

      setPhase("thinking");
      const aac = new AbortController();
      reqAbort.current = aac;
      const sq = createSpeechStream(p.lang);
      speechQ.current = sq;
      let full = "";
      try {
        if (p.custom) {
          full = await p.custom.onAsk(
            text,
            customHistRef.current,
            delta => {
              if (!alive.current) return;
              full += delta;
              setReply(cleanSpokenDisplay(full));
              setPhase("speaking");
              sq.pushDelta(delta);
            },
            aac.signal,
          );
          setReply(cleanSpokenDisplay(full));
          customHistRef.current = [...customHistRef.current, { role: "user", content: text }, { role: "assistant", content: full }];
          p.custom.onTurn(text, full);
          await sq.finish();
        } else if (p.book && p.scope && p.onTurns) {
          const asked = await prepare(p.book, p.scope, text, histRef.current, [], (await book) ?? undefined);
          // Append spoken-style instruction cleanly to the system prompt for natural voice turns
          if (asked.msgs[0]?.role === "system" && typeof asked.msgs[0].content === "string") {
            asked.msgs[0] = { role: "system", content: `${asked.msgs[0].content}\n- ${SPOKEN_HINT}` };
          }
          const ids = asked.sent.map(x => `${x.section}.${x.b0}`);
          const res = await askBook(r.route, r.key, asked, {
            signal: aac.signal,
            maxTokens: 360,
            onText: (delta, all) => {
              if (!alive.current) return;
              full = all;
              setReply(cleanSpokenDisplay(all));
              setPhase("speaking");
              sq.pushDelta(delta);
            },
          });
          full = res.text;
          setReply(cleanSpokenDisplay(full));
          const uTurn: Turn = { role: "user", text, at: Date.now() };
          const aTurn: Turn = { role: "assistant", text: full, at: Date.now(), sent: ids };
          histRef.current = [...histRef.current, uTurn, aTurn];
          p.onTurns(uTurn, aTurn);
          await sq.finish();
        }
      } catch (e) {
        sq.cancel();
        if (!alive.current) return;
        if (e instanceof AiError && e.kind === "cancelled") continue;
        if (aac.signal.aborted) continue;
        setPhase("error");
        setErr(e instanceof AiError ? e.message : t("chat.somethingWrong"));
        return;
      }
    }
  }

  useEffect(() => {
    alive.current = true;
    const back = hush(); // an episode in the background would be heard as the reader's question
    void loop();
    return () => { alive.current = false; stopAll(); back(); };
  }, []);

  // Tap orb: while listening -> finish turn immediately; while speaking/thinking -> barge in and listen now
  const onOrb = () => {
    if (phase === "listening") { recAbort.current?.abort(); return; }
    if (phase === "speaking" || phase === "thinking") {
      reqAbort.current?.abort();
      speechQ.current?.cancel();
      stopSpeaking();
      return;
    }
    if (phase === "error") { setErr(""); void loop(); }
  };

  const scale = phase === "listening" ? 1 + level * 0.28 : phase === "speaking" ? 1.08 : 1;
  const label = phase === "listening" ? t("voice.listening")
    : phase === "transcribing" ? t("voice.transcribing")
    : phase === "thinking" ? t("voice.thinking")
    : phase === "speaking" ? t("voice.speaking")
    : err || t("voice.error");

  const dialogTitle = p.custom ? p.custom.title : t("voice.title", { k: kindOf(p.book!) });
  return (
    <div class="vchat" role="dialog" aria-label={dialogTitle}>
      <div class="vchat-top">
        <div class="vchat-title">
          <b>{dialogTitle}</b>
          {p.custom?.subtitle && <span class="muted small">{p.custom.subtitle}</span>}
        </div>
        <div class="row" style="gap:6px;flex-wrap:nowrap">
          <VoicePickerButton />
          <button type="button" class="icon" aria-label={t("reader.close")} onClick={() => { stopAll(); p.onClose(); }}><Icon d={ICON.close} size={20} /></button>
        </div>
      </div>
      <div class="vchat-body">
        <button
          type="button"
          class={`vorb ${phase}`}
          style={{ transform: `scale(${scale.toFixed(3)})` }}
          aria-label={label}
          onClick={onOrb}
        />
        <p class="vchat-phase" role="status">{label}</p>
        <p class="muted small">{phase === "speaking" ? t("voice.tapInterrupt") : t("voice.tapHint")}</p>
        {heard && <p class="vchat-heard">“{heard}”</p>}
        {reply && <p class="vchat-reply">{reply}</p>}
      </div>
      <div class="vchat-foot">
        <button type="button" class="btn ghost" onClick={() => { stopAll(); p.onClose(); }}>{t("voice.end")}</button>
      </div>
    </div>
  );
}
