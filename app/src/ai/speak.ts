// What the app says besides a book: an answer, a lesson, a saved thought, a generated podcast. Markdown, mathematics and
// diagrams become spoken prose; an answer still being written is read as its sentences arrive. The voice comes from
// models/voice.ts and the sound goes out through core/speaker.ts, as for Listen; the player shows it (core/sound.ts).
// Also here: the microphone's side of a spoken conversation (when a turn begins and when it ends).
import "../core/i18n-more";
import { t } from "../core/i18n";
import { path } from "../core/path";
import { mouth, type Clip } from "../core/speaker";
import { change, drawLine, hush, report, silence, sound, tick, type Sound } from "../core/sound";
import { estimateSeconds, skipBySeconds } from "../core/listen-state";
import { detectTextLang, quickStart } from "../core/speech";
import { normalizeForSpeech } from "../core/tts-normalize";
import { fetchStudio, hasStudio, hushDevice, initVoices, MAX_RATE, MIN_RATE, onVoices, sayOnDevice, setVoiceRate, speakStudio, studioDone, voiceNote, voiceRate, warmStudio } from "../models/voice";
import { getStudioVoice, STUDIO_VOICES } from "../models/native-tts";
import { activeCloudProvider, shouldUseCloudTts, synthesizeCloudTts, synthesizeGeminiTts, getCloudVoice, getGeminiVoice, CLOUD_VOICES, GEMINI_VOICES, getVoiceEngine } from "./cloud-tts";

// Convert markdown / LaTeX / diagram answers into clean spoken prose.
export function proseForSpeech(md: string, lang?: string): string {
  const stripped = md
    .replace(/\n?\s*FOLLOW[_ ]?UPS\s*:[\s\S]*$/i, "") // never read follow-up suggestion prompts aloud
    .replace(/```[\s\S]*?```/g, " ")                 // drop fenced diagrams / code blocks
    .replace(/\$\$[\s\S]*?\$\$/g, " ")               // drop display math blocks
    .replace(/\$([^$\n]+)\$/g, "$1")                 // keep inline math readable
    .replace(/\[\s*\d+\.\d+(?:\s*,\s*\d+\.\d+)*\s*\]/g, "") // drop passage citation tags like [12.4]
    .replace(/\[\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[-–]\s*\d{1,2}:\d{2}(?::\d{2})?)?\s*\]/g, "") // drop video timestamp citations like [12:34] or [1:02:15]
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")            // drop images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")         // markdown links -> label
    .replace(/\[([^\]\n]{2,80})\]/g, "$1")           // inline book citations [Meditations] -> Meditations
    .replace(/^#{1,6}\s+/gm, "")                     // headings
    .replace(/^\s*[-*+]\s+/gm, "")                   // list bullets
    .replace(/^\s*\d+\.\s+/gm, "")                   // numbered list markers
    .replace(/[*_`~>|]/g, "")                        // inline emphasis/code/quotes
    .replace(/\s+/g, " ")
    .trim();
  if (!stripped) return "";
  return lang ? normalizeForSpeech(stripped, lang) : stripped;
}

export interface SpeechSegment {
  text: string;
  pauseAfterMs: number;
  second?: boolean; // the other voice of a dialogue
}

// Common English & Spanish abbreviations whose trailing period must NOT end a spoken sentence.
const ABBR_RE = /(?:^|\s)(?:mr|mrs|ms|dr|prof|sr|sra|srta|jr|st|vs|etc|approx|aprox|fig|vol|no|ch|cap|ed|cf|ud|uds|p|pp|e\.g|i\.e|u\.s|u\.k|a\.m|p\.m|p\.ej|[a-z])\.$/i;
const LIST_NUM_RE = /(?:^|\n)\s*\d+\.$/;

function isFalsePeriod(before: string, after: string): boolean {
  const trimmed = before.trimEnd();
  if (ABBR_RE.test(trimmed)) return true;
  if (LIST_NUM_RE.test(trimmed)) return true;
  // Decimal numbers like 3.14 or 1.5
  if (/\d\.$/.test(trimmed) && /^\d/.test(after)) return true;
  return false;
}

export function splitSentencesSafe(prose: string): string[] {
  const out: string[] = [];
  let start = 0;
  const re = /([.!?…]["”’)]?)(?:\s+|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(prose)) !== null) {
    const end = m.index + m[1].length;
    const before = prose.slice(start, end);
    const after = prose.slice(m.index + m[0].length);
    if (m[1].startsWith(".") && isFalsePeriod(before, after)) continue;
    const chunk = before.trim();
    if (chunk.length >= 2) out.push(chunk);
    start = m.index + m[0].length;
  }
  const tail = prose.slice(start).trim();
  if (tail.length >= 2) out.push(tail);
  return out.length ? out : prose.trim() ? [prose.trim()] : [];
}

// Split markdown into natural spoken segments preserving pauses after headings, paragraphs, and sentences.
export function segmentsForSpeech(md: string): SpeechSegment[] {
  const cleaned = md
    .replace(/\n?\s*FOLLOW[_ ]?UPS\s*:[\s\S]*$/i, "")
    .replace(/```[\s\S]*?```/g, "\n\n")
    .replace(/\$\$[\s\S]*?\$\$/g, "\n\n")
    .replace(/\r\n/g, "\n");
  const blocks = cleaned.split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  const out: SpeechSegment[] = [];
  for (const raw of blocks) {
    const isHeading = /^#{1,6}\s+/.test(raw) || (/^\*\*[^*]{2,80}\*\*[:.]?$/.test(raw));
    const prose = proseForSpeech(raw);
    if (!prose) continue;
    const sents = splitSentencesSafe(prose);
    sents.forEach((s, idx) => {
      const isLastInBlock = idx === sents.length - 1;
      const pauseAfterMs = isHeading ? 480 : isLastInBlock ? 340 : 140;
      out.push({ text: s, pauseAfterMs });
    });
  }
  if (out.length) out[out.length - 1].pauseAfterMs = 0;
  // start speaking after a few words, not after the whole first sentence is synthesised (speech.ts quickStart)
  const first = out[0], parts = first ? quickStart(first.text) : [];
  if (parts.length > 1) out.splice(0, 1, ...parts.map((text, i) => ({ text, pauseAfterMs: i === parts.length - 1 ? first.pauseAfterMs : 90 })));
  return out;
}

// Incremental sentence/clause splitter for streaming LLM tokens (Pipecat/LiveKit pattern):
// - Guards against false splits on abbreviations (Dr., e.g., U.S., 3.14, 1.)
// - Cuts off immediately if a FOLLOWUPS: block begins streaming
// - Releases the opening clause early (speech.ts quickStart) to slash time-to-first-audio
export class SentenceStream {
  private buf = "";
  private inFence = false;
  private stopped = false;
  private emitted = 0;

  push(delta: string): string[] {
    if (this.stopped) return [];
    this.buf += delta;
    const out: string[] = [];
    for (;;) {
      const fu = /(?:^|\n)\s*FOLLOW[_ ]?UPS\s*:/i.exec(this.buf);
      if (fu) {
        const before = proseForSpeech(this.buf.slice(0, fu.index));
        for (const piece of splitSentencesSafe(before)) {
          out.push(piece);
          this.emitted++;
        }
        this.buf = "";
        this.stopped = true;
        break;
      }
      const fenceIdx = this.buf.indexOf("```");
      if (this.inFence) {
        if (fenceIdx < 0) { this.buf = this.buf.slice(-2); break; }
        this.buf = this.buf.slice(fenceIdx + 3);
        this.inFence = false;
        continue;
      }
      if (fenceIdx >= 0) {
        const before = this.buf.slice(0, fenceIdx);
        this.buf = this.buf.slice(fenceIdx + 3);
        this.inFence = true;
        const clean = proseForSpeech(before);
        if (clean.length >= 2) { out.push(clean); this.emitted++; }
        continue;
      }

      // Scan for a true sentence boundary (. ! ? … followed by whitespace, or paragraph break)
      const re = /([.!?…]["”’)]?(?:\s+|\n+)|\n\n)/g;
      let hitCut = -1;
      let m: RegExpExecArray | null;
      while ((m = re.exec(this.buf)) !== null) {
        const cut = m.index + m[0].length;
        const candidate = this.buf.slice(0, cut);
        const after = this.buf.slice(cut);
        if (m[0].startsWith(".") && isFalsePeriod(candidate.trimEnd(), after)) continue;
        hitCut = cut;
        break;
      }
      if (hitCut > 0) {
        const chunk = proseForSpeech(this.buf.slice(0, hitCut));
        this.buf = this.buf.slice(hitCut);
        if (chunk.length >= 2) { out.push(chunk); this.emitted++; }
        continue;
      }

      // the opening sentence starts at its first natural pause, as for a finished answer (speech.ts quickStart)
      if (this.emitted === 0 && this.buf.length > 70) {
        const head = quickStart(this.buf, 0)[0];
        if (head.length < this.buf.length) {
          const chunk = proseForSpeech(head);
          if (chunk.length >= 2) {
            this.buf = this.buf.slice(this.buf.indexOf(head) + head.length);
            out.push(chunk);
            this.emitted++;
            continue;
          }
        }
      }
      break;
    }
    return out;
  }

  flush(): string[] {
    if (this.stopped || this.inFence) { this.buf = ""; this.inFence = false; return []; }
    const clean = proseForSpeech(this.buf);
    this.buf = "";
    if (clean.length >= 2) { this.emitted++; return [clean]; }
    return [];
  }
}

// Pure VAD state machine for deterministic testing and live microphone turn-taking.
export interface VadConfig {
  frameMs?: number;
  minSpeechMs?: number;
  silenceHangMs?: number;
  maxRecordMs?: number;
  minRms?: number;
  ratio?: number;
}

export class VadDetector {
  private floor = 0.008;
  private speechMs = 0;
  private silenceMs = 0;
  /** how long the speaker has been quiet after speaking, in ms (0 while speaking or before any speech) */
  get quietMs() { return this.spoke ? this.silenceMs : 0; }
  private elapsedMs = 0;
  public spoke = false;
  private readonly cfg: Required<VadConfig>;

  constructor(cfg: VadConfig = {}) {
    this.cfg = {
      frameMs: cfg.frameMs ?? 64,
      minSpeechMs: cfg.minSpeechMs ?? 240,
      silenceHangMs: cfg.silenceHangMs ?? 1600, // a thinking pause runs 1 to 1.5 s; 1.1 s ended turns mid-question
      maxRecordMs: cfg.maxRecordMs ?? 25_000,
      minRms: cfg.minRms ?? 0.004, // -48 dBFS: a soft voice still counts; the room's own floor (ratio) does the rest
      ratio: cfg.ratio ?? 2.6,
    };
  }

  // Returns "continue" while still recording, or "done" once the speaker finishes an utterance.
  step(rms: number): "continue" | "done" {
    this.elapsedMs += this.cfg.frameMs;
    const thresh = Math.max(this.cfg.minRms, this.floor * this.cfg.ratio);
    if (rms >= thresh) {
      this.speechMs += this.cfg.frameMs;
      this.silenceMs = 0;
      if (this.speechMs >= this.cfg.minSpeechMs) this.spoke = true;
    } else {
      // Adapt noise floor smoothly during non-speech
      if (!this.spoke) this.floor = this.floor * 0.9 + rms * 0.1;
      if (this.spoke) this.silenceMs += this.cfg.frameMs;
    }
    if (this.spoke && this.silenceMs >= this.cfg.silenceHangMs) return "done";
    if (this.elapsedMs >= this.cfg.maxRecordMs) return "done";
    return "continue";
  }
}

// ---- saying it ----

// title: it shows in the player under this name. Without one (a word being looked up, the talk screen, which has its own
// controls) it is only said.
export interface Said { title?: string; author?: string; sourceId?: string; book?: string; duo?: boolean; at?: number } // at: seconds to start from
interface Talk extends Said { id: string; to: string; lang: string; pieces: SpeechSegment[]; open: boolean; done: () => void; wake?: () => void; back?: () => void }

const BY = "speech", out = mouth(() => { pauseSpeaking(); return resumeSpeaking; });
export const speechId = (sourceId: string) => `speech:${sourceId}`;
let talk: Talk | null = null, i = 0, turn = 0, playing = false, waiting = false; // waiting: for a voice to arrive
let mid = 0; // paused: the seconds of its sentence that were heard, where it goes on
let heardAt = 0, starts: number[] = [], total = 0, timer = 0, rateTimer = 0, cut = new AbortController();
const ahead = new Map<number, Promise<Clip | null>>();
const paid = new Map<string, Blob>(); // what a cloud voice said lately: heard again without paying again

export function activeVoiceLabel(): string {
  const cloud = activeCloudProvider();
  if (cloud === "openai") return `${CLOUD_VOICES.find(x => x.id === getCloudVoice())?.name ?? "Marin"} · AI`;
  if (cloud === "gemini") return `${GEMINI_VOICES.find(x => x.id === getGeminiVoice())?.name ?? "Kore"} · Gemini`;
  if (getVoiceEngine() !== "device" && studioDone()) return STUDIO_VOICES.find(x => x.id === getStudioVoice())?.name ?? "Sol";
  return "Voice";
}

// A Listen button on screen means sound may be asked for: load the on-device voice now, once, so the first Listen does
// not wait on the model (an Ask answer took 1.1 s cold and 0.3 s warm on a phone).
let warming: Promise<unknown> | null = null;
export function prewarmSpeech(): void {
  if (warming || shouldUseCloudTts() || getVoiceEngine() === "device") return;
  warming = initVoices().then(() => studioDone() ? warmStudio() : (warming = null)).catch(() => { warming = null; });
}

function measure(k: Talk) {
  total = 0; starts = k.pieces.map(p => { const at = total; total += estimateSeconds(p.text); return at; });
  if (k.title && !k.open) drawLine(k.id, k.pieces.map((p, n) => ({ at: starts[n], weight: p.text.length })));
}
function place() {
  const at = starts[i] ?? total, end = starts[i + 1] ?? total;
  return playing && heardAt ? Math.min(end, at + (out.at() || (Date.now() - heardAt) / 1000 * voiceRate.get())) : Math.min(end, at + mid);
}
const about = (k: Talk): Sound => ({
  kind: "speech", id: k.id, to: k.to, title: k.title!, author: k.author ?? "", book: k.book, playing, busy: playing && !heardAt, rate: voiceRate.get(), min: MIN_RATE, max: MAX_RATE,
  note: waiting ? voiceNote(k.lang) ?? { text: t("listen.noVoice") } : null,
  act: { play: resumeSpeaking, pause: pauseSpeaking, stop: stopSpeaking, seek, skip: sec => jump(skipBySeconds(k.pieces, i, voiceRate.get(), sec)), rate: pace },
});
function tell() {
  clearInterval(timer);
  const k = talk; if (!k?.title) return;
  const len = () => (k.open ? 0 : total);
  if (sound.get()?.id === k.id) { sound.set(about(k)); tick(k.id, place(), len()); }
  else if (playing || waiting) report(about(k), { at: place(), len: len() });
  if (playing) timer = window.setInterval(() => tick(k.id, place(), len()), 1000);
}

// one sentence, ready to play: a cloud voice when one is chosen, else the Studio voice, else null (the device says it)
function clipFor(k: Talk, n: number): Promise<Clip | null> {
  const p = k.pieces[n]; if (!p) return Promise.resolve(null);
  let c = ahead.get(n); if (c) return c;
  const lang = detectTextLang(p.text, k.lang).toLowerCase().slice(0, 2), cloud = activeCloudProvider(), rate = voiceRate.get(), signal = cut.signal;
  c = (async () => {
    if (cloud) {
      // spoken once at normal speed and stretched by the speaker: another speed never pays for the same words
      const words = normalizeForSpeech(p.text, lang) || p.text, open = cloud === "openai";
      const voice = k.duo ? (open ? (p.second ? "marin" : "cedar") : (p.second ? "Kore" : "Charon")) : open ? getCloudVoice() : getGeminiVoice(), key = `${voice}|${words}`;
      const blob = paid.get(key) ?? (open ? await synthesizeCloudTts(words, voice, signal) : await synthesizeGeminiTts(words, voice, signal));
      if (blob) { paid.set(key, blob); if (paid.size > 80) paid.delete(paid.keys().next().value!); return { blob, sec: 0, spoken: 1 }; }
    }
    if (getVoiceEngine() === "device" || !hasStudio(lang) || !studioDone()) return null;
    const say = () => speakStudio(p.text, lang, rate, k.duo ? (p.second ? "F5" : "M5") : getStudioVoice(), breath(p));
    return say().catch(say);
  })().catch(() => null);
  ahead.set(n, c); return c;
}
const breath = (p: SpeechSegment) => Math.round(p.pauseAfterMs / Math.max(0.75, Math.min(1.5, voiceRate.get())));

// says one sentence; false when nothing on this device can say it yet
async function sayPiece(k: Talk, n: number, my: number, at: number): Promise<boolean> {
  const p = k.pieces[n], c = await clipFor(k, n);
  if (my !== turn) return true;
  for (let m = 1; m <= (activeCloudProvider() ? 1 : 2); m++) void clipFor(k, n + m);
  ahead.delete(n - 1);
  const heard = () => { if (my === turn) { heardAt = Date.now(); tell(); } };
  const ok = await new Promise<boolean>(r => {
    if (c) { void out.play(c, voiceRate.get(), () => r(true), heard, at); return; }
    const lang = detectTextLang(p.text, k.lang).toLowerCase().slice(0, 2);
    if (sayOnDevice(normalizeForSpeech(p.text, lang) || p.text, lang, voiceRate.get(), { by: BY, done: () => r(true), failed: () => r(false), second: p.second })) heard(); else r(false);
  });
  // the Studio voice carries its own silence; the others are given it here
  const gap = c?.sec ? 0 : breath(p);
  if (ok && gap && my === turn) await new Promise(r => setTimeout(r, gap));
  return ok;
}

async function from(n: number, at = 0) {
  const my = ++turn, k = talk; if (!k) return;
  out.stop(); hushDevice(BY); i = n; heardAt = 0; mid = at; waiting = false; playing = true;
  if (k.pieces.length) tell();
  for (;; i++, heardAt = 0) {
    // an answer still being written: its next sentence is on its way
    while (i >= k.pieces.length && k.open) { await new Promise<void>(r => { k.wake = r; }); if (my !== turn) return; tell(); }
    if (i >= k.pieces.length) break;
    const ok = await sayPiece(k, i, my, i === n ? at : 0);
    if (my !== turn) return;
    if (!ok && k.title) { playing = false; waiting = true; fetchStudio(k.lang); tell(); return; }
  }
  end(true);
}

// over: heard to its end. next: another text takes its place at once
function end(over: boolean, next = false) {
  const k = talk; if (!k) return;
  turn++; talk = null; playing = waiting = false; heardAt = 0; i = mid = 0;
  clearInterval(timer); clearTimeout(rateTimer); ahead.clear(); cut.abort(); cut = new AbortController();
  out.stop(); hushDevice(BY);
  k.open = false;
  if (!k.title) { if (over) k.back?.(); } else if (next) change(k.id, { playing: false, busy: false }); else silence(k.id, over);
  k.done();
}

let watching = false;
function begin(pieces: SpeechSegment[], lang: string, o: Said, open: boolean): Talk {
  end(false, !!o.title);
  if (!watching) { watching = true; onVoices(() => { if (talk && waiting) { if (studioDone() && hasStudio(talk.lang)) void from(i); else tell(); } }); }
  const k: Talk = { ...o, title: o.title?.slice(0, 120), id: speechId(o.sourceId || pieces[0]?.text.slice(0, 40) || "answer"), to: path(), lang, pieces, open, done: () => {} };
  talk = k; measure(k); out.prime();
  if (!k.title) k.back = hush();
  return k;
}
async function start(k: Talk) {
  if (!shouldUseCloudTts() && getVoiceEngine() !== "device" && !studioDone()) await initVoices().catch(() => { /* the device's voice says it */ });
  if (talk === k) void from(k.at ? pieceAt(k.at) : 0);
}

// a sentence chosen by hand: said from there when it is speaking, waiting there when it is paused
function jump(n: number) {
  if (!talk) return;
  n = Math.max(0, Math.min(talk.pieces.length - 1, n));
  if (playing) { void from(n); return; }
  i = n; mid = 0; tell();
}
function pieceAt(sec: number) { let n = 0; while (n + 1 < starts.length && starts[n + 1] <= sec) n++; return n; }
const seek = (sec: number) => jump(pieceAt(sec));
// a new speed is heard at once; a device's voice starts the sentence again once the finger rests
function pace(r: number) {
  setVoiceRate(r); if (talk) change(talk.id, { rate: voiceRate.get() });
  const live = out.pace(voiceRate.get());
  clearTimeout(rateTimer);
  rateTimer = window.setTimeout(() => {
    if (!activeCloudProvider()) for (const n of [...ahead.keys()]) if (n > i + 1) ahead.delete(n);
    if (playing && !live) void from(i);
  }, 300);
}

export const isSpeaking = () => playing;
export const stopSpeaking = () => end(false);
export function pauseSpeaking(): void {
  if (!talk || !playing) return;
  turn++; mid = out.at() || mid; playing = false; heardAt = 0; out.stop(); hushDevice(BY); tell();
}
export function resumeSpeaking(): void {
  if (!talk || playing) return;
  void from(i, mid);
}

// Says finished text. The promise ends with it, whether it was heard to the end or stopped. The same text asked for
// again while it is paused goes on from where it was.
export function say(pieces: SpeechSegment[], lang: string, o: Said = {}): Promise<void> {
  if (!pieces.length) return Promise.resolve();
  if (talk && o.sourceId && talk.id === speechId(o.sourceId) && !talk.open && talk.pieces.length === pieces.length && talk.pieces[0].text === pieces[0].text) { resumeSpeaking(); return Promise.resolve(); }
  const k = begin(pieces, detectTextLang(pieces.map(p => p.text).join(" "), lang || "en"), o, false);
  return new Promise<void>(r => { k.done = r; void start(k); });
}
export const speakMarkdown = (md: string, lang: string, o: Said = {}): Promise<void> => say(segmentsForSpeech(md), lang, o);

export interface SpeechQueue {
  pushDelta(delta: string): void;
  finish(): Promise<void>;
  cancel(): void;
}

// An answer read while it is written: pushDelta() with every piece of text that arrives, finish() when it is complete.
export function createSpeechStream(lang: string, o: Said = {}): SpeechQueue {
  const k = begin([], lang || "en", o, true), text = new SentenceStream();
  const ended = new Promise<void>(r => { k.done = r; });
  const add = (xs: string[]) => {
    if (talk !== k || !xs.length) return;
    for (const x of xs) k.pieces.push({ text: x, pauseAfterMs: /[,;:]$/.test(x.trim()) ? 35 : 115 });
    measure(k); k.wake?.();
  };
  void start(k);
  return {
    pushDelta: d => add(text.push(d)),
    finish() { add(text.flush()); k.open = false; if (talk === k) { measure(k); tell(); } k.wake?.(); return ended; },
    cancel() { if (talk === k) end(false); },
  };
}

// Hands-free microphone capture with live RMS level callback and automatic silence-end detection.
// 16 kHz mono for Whisper, averaging each step's samples (a simple low-pass: picking one sample in three folds the
// voice's high frequencies back into the speech band). Silence at the ends is trimmed by transcribe(), relative to
// the recording's own level.
function to16k(chunks: Float32Array[], rate: number): Float32Array {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const raw = new Float32Array(total);
  let off = 0;
  for (const c of chunks) { raw.set(c, off); off += c.length; }
  const outLen = Math.max(1, Math.floor(raw.length * 16000 / rate)), out = new Float32Array(outLen), ratio = rate / 16000;
  for (let i = 0; i < outLen; i++) {
    const a = Math.floor(i * ratio), z = Math.max(a + 1, Math.min(raw.length, Math.floor((i + 1) * ratio)));
    let sum = 0; for (let j = a; j < z; j++) sum += raw[j];
    out[i] = sum / (z - a);
  }
  return out;
}

// Records one spoken turn. `onPause` gets the recording so far each time the speaker has been quiet for 400 ms, so
// the caller can start transcribing while the turn may still go on (the turn only ends after 1.6 s of quiet).
export async function recordUtteranceVad(
  onLevel: (rms: number) => void,
  signal?: AbortSignal,
  onPause?: (samples: Float32Array) => void,
): Promise<{ samples: Float32Array; spoke: boolean }> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const ac = new AudioContext();
  const src = ac.createMediaStreamSource(stream);
  const proc = ac.createScriptProcessor(2048, 1, 1);
  const chunks: Float32Array[] = [];
  const rate = ac.sampleRate;
  const vad = new VadDetector({ frameMs: Math.round((2048 / rate) * 1000) });
  let pausedAt = -1;

  return new Promise<{ samples: Float32Array; spoke: boolean }>((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      proc.disconnect();
      src.disconnect();
      for (const tr of stream.getTracks()) tr.stop();
      void ac.close();
      resolve({ samples: to16k(chunks, rate), spoke: vad.spoke });
    };

    if (signal?.aborted) { finish(); return; }
    signal?.addEventListener("abort", finish, { once: true });

    proc.onaudioprocess = (e) => {
      if (finished) return;
      const ch = e.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(ch));
      let sum = 0;
      for (let i = 0; i < ch.length; i++) sum += ch[i] * ch[i];
      const rms = Math.sqrt(sum / Math.max(1, ch.length));
      onLevel(rms);
      const state = vad.step(rms);
      if (vad.quietMs === 0) pausedAt = -1;
      else if (vad.quietMs >= 400 && pausedAt < 0 && onPause) { pausedAt = chunks.length; onPause(to16k(chunks, rate)); }
      if (state === "done") finish();
    };
    src.connect(proc);
    proc.connect(ac.destination);
  });
}
