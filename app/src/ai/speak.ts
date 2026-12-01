// Spoken AI playback and hands-free Voice Activity Detection (VAD).
// Strips markdown/LaTeX/diagram blocks into natural spoken prose, streams sentences directly into
// native Supertonic 3 studio voice (or system voice fallback) as LLM tokens arrive, and provides
// low-latency VAD recording for real-time voice conversations with a book.
import { encodeWav } from "../core/wav";
import { rankVoices } from "../core/speech";
import { isNativeTts, nativeTtsProgress, speakNativeTts, getStudioVoice } from "../models/native-tts";

// Convert markdown / LaTeX / diagram answers into clean spoken prose.
export function proseForSpeech(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")              // drop fenced diagrams / code blocks
    .replace(/\$\$[\s\S]*?\$\$/g, " ")            // drop display math blocks
    .replace(/\$([^$\n]+)\$/g, "$1")              // keep inline math readable
    .replace(/\[(\d+\.\d+)\]/g, "")               // drop passage citation tags like [12.4]
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")         // drop images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")      // markdown links -> label
    .replace(/^#{1,6}\s+/gm, "")                  // headings
    .replace(/^\s*[-*+]\s+/gm, "")                // list bullets
    .replace(/^\s*\d+\.\s+/gm, "")                // numbered list markers
    .replace(/[*_`~>|]/g, "")                     // inline emphasis/code/quotes
    .replace(/\s+/g, " ")
    .trim();
}

export interface SpeechSegment {
  text: string;
  pauseAfterMs: number;
}

// Split markdown into natural spoken segments preserving pauses after headings, paragraphs, and sentences.
export function segmentsForSpeech(md: string): SpeechSegment[] {
  const cleaned = md
    .replace(/```[\s\S]*?```/g, "\n\n")
    .replace(/\$\$[\s\S]*?\$\$/g, "\n\n")
    .replace(/\r\n/g, "\n");
  const blocks = cleaned.split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  const out: SpeechSegment[] = [];
  for (const raw of blocks) {
    const isHeading = /^#{1,6}\s+/.test(raw) || (/^\*\*[^*]{2,80}\*\*[:.]?$/.test(raw));
    const prose = proseForSpeech(raw);
    if (!prose) continue;
    const sents = prose.match(/[^.!?…]+(?:[.!?…]+["”’)]*|$)/g)?.map(s => s.trim()).filter(s => s.length >= 2) || [prose];
    sents.forEach((s, idx) => {
      const isLastInBlock = idx === sents.length - 1;
      const pauseAfterMs = isHeading ? 580 : isLastInBlock ? 440 : 160;
      out.push({ text: s, pauseAfterMs });
    });
  }
  if (out.length) out[out.length - 1].pauseAfterMs = 0;
  return out;
}

// Incremental sentence splitter for streaming LLM tokens.
// Emits completed sentences as soon as punctuation arrives so TTS starts speaking within ~1s.
export class SentenceStream {
  private buf = "";
  private inFence = false;

  push(delta: string): string[] {
    this.buf += delta;
    const out: string[] = [];
    for (;;) {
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
        if (clean) out.push(clean);
        continue;
      }
      const m = /([.!?…]["”’)]?(?:\s+|\n+)|\n\n)/.exec(this.buf);
      if (!m || m.index < 0) break;
      const cut = m.index + m[0].length;
      const chunk = proseForSpeech(this.buf.slice(0, cut));
      this.buf = this.buf.slice(cut);
      if (chunk.length >= 2) out.push(chunk);
    }
    return out;
  }

  flush(): string[] {
    if (this.inFence) { this.buf = ""; this.inFence = false; return []; }
    const clean = proseForSpeech(this.buf);
    this.buf = "";
    return clean.length >= 2 ? [clean] : [];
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
  private elapsedMs = 0;
  public spoke = false;
  private readonly cfg: Required<VadConfig>;

  constructor(cfg: VadConfig = {}) {
    this.cfg = {
      frameMs: cfg.frameMs ?? 64,
      minSpeechMs: cfg.minSpeechMs ?? 240,
      silenceHangMs: cfg.silenceHangMs ?? 1100,
      maxRecordMs: cfg.maxRecordMs ?? 25_000,
      minRms: cfg.minRms ?? 0.015,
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

// ---- Playback queue for AI answers, lessons & live voice replies ----

export interface SpeakPlaybackState {
  active: boolean;
  paused: boolean;
  index: number;
  total: number;
  rate: number;
}

let activeToken = 0;
let speaking = false;
let paused = false;
let curSegments: SpeechSegment[] = [];
let curIndex = 0;
let curLang = "en";
let audioEl: HTMLAudioElement | null = null;
let activeUrl: string | null = null;
const subs = new Set<() => void>();
const notify = () => { for (const s of subs) s(); };

export const isSpeaking = () => speaking && !paused;
export const getSpeakState = (): SpeakPlaybackState => ({
  active: speaking,
  paused,
  index: curIndex,
  total: curSegments.length,
  rate: getSpeakRate(),
});
export function onSpeakChange(f: () => void) { subs.add(f); return () => subs.delete(f); }

function haltAudio() {
  if (audioEl) {
    audioEl.onended = null;
    audioEl.onerror = null;
    try { audioEl.pause(); } catch { /* ignore */ }
  }
  if (activeUrl) { URL.revokeObjectURL(activeUrl); activeUrl = null; }
  if (typeof speechSynthesis !== "undefined") {
    try { speechSynthesis.cancel(); } catch { /* ignore */ }
  }
}

export function stopSpeaking(): void {
  activeToken++;
  speaking = false;
  paused = false;
  curSegments = [];
  curIndex = 0;
  haltAudio();
  notify();
}

export function pauseSpeaking(): void {
  if (!speaking || paused) return;
  activeToken++;
  paused = true;
  haltAudio();
  notify();
}

async function runSegmentsFrom(startIdx: number, lang: string, my: number): Promise<void> {
  for (let i = startIdx; i < curSegments.length; i++) {
    if (my !== activeToken) return;
    curIndex = i;
    notify();
    const seg = curSegments[i];
    await playOneSentence(seg.text, lang, my);
    if (my !== activeToken) return;
    if (seg.pauseAfterMs > 0) {
      const scaled = Math.round(seg.pauseAfterMs / Math.max(0.75, Math.min(1.5, getSpeakRate())));
      await new Promise(r => setTimeout(r, scaled));
    }
  }
  if (my === activeToken) {
    speaking = false;
    paused = false;
    curIndex = 0;
    notify();
  }
}

export function resumeSpeaking(): void {
  if (!speaking || !paused || !curSegments.length) return;
  paused = false;
  const my = ++activeToken;
  notify();
  void runSegmentsFrom(curIndex, curLang, my);
}

export const SPEAK_RATES = [0.8, 0.9, 1.0, 1.15, 1.25, 1.5] as const;

export function getSpeakRate(): number {
  try {
    const raw = localStorage.getItem("vicaria.rate");
    if (raw === null) return 0.95; // calm, natural default pace (Android WebView TTS tends to rush at >= 1.0)
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0.7 && n <= 2 ? n : 0.95;
  } catch { return 0.95; }
}

export function setSpeakRate(rate: number): number {
  const clamped = Math.max(0.7, Math.min(2, Math.round(rate * 100) / 100));
  try { localStorage.setItem("vicaria.rate", String(clamped)); } catch { /* ignore */ }
  return clamped;
}

function getRate(): number { return getSpeakRate(); }

function canUseStudio(): boolean {
  return isNativeTts() && nativeTtsProgress().status === "done";
}

function playOneSentence(sentence: string, lang: string, myToken: number): Promise<void> {
  if (myToken !== activeToken || !sentence.trim()) return Promise.resolve();
  const baseLang = (lang || "en").toLowerCase().slice(0, 2);
  if (canUseStudio()) {
    return speakNativeTts(sentence, baseLang, getRate(), getStudioVoice()).then(({ pcm, sampleRate }) => {
      if (myToken !== activeToken || !pcm.length) return;
      return new Promise<void>(resolve => {
        if (!audioEl) {
          audioEl = new Audio();
          audioEl.preload = "auto";
          audioEl.setAttribute("playsinline", "true");
        }
        const url = URL.createObjectURL(encodeWav(pcm, sampleRate));
        if (activeUrl) URL.revokeObjectURL(activeUrl);
        activeUrl = url;
        audioEl.src = url;
        audioEl.onended = () => resolve();
        audioEl.onerror = () => resolve();
        audioEl.play().catch(() => resolve());
      });
    }).catch(() => {});
  }
  return new Promise<void>(resolve => {
    if (typeof speechSynthesis === "undefined" || myToken !== activeToken) { resolve(); return; }
    const u = new SpeechSynthesisUtterance(sentence);
    const v = rankVoices(speechSynthesis.getVoices(), lang || "en")[0];
    if (v) u.voice = v;
    u.lang = v?.lang || lang || "en";
    u.rate = getRate();
    u.onend = () => resolve();
    u.onerror = () => resolve();
    speechSynthesis.speak(u);
  });
}

export interface SpeechQueue {
  pushDelta(delta: string): void;
  finish(): Promise<void>;
  cancel(): void;
}

// Create a streaming speech queue: call pushDelta() on every LLM token and finish() at stream end.
export function createSpeechStream(lang: string): SpeechQueue {
  stopSpeaking();
  const my = ++activeToken;
  speaking = true;
  notify();
  const splitter = new SentenceStream();
  const queue: string[] = [];
  let running = false;
  let ended = false;
  let doneResolve: (() => void) | null = null;
  const donePromise = new Promise<void>(r => { doneResolve = r; });

  const pump = async () => {
    if (running) return;
    running = true;
    while (my === activeToken) {
      const next = queue.shift();
      if (next) {
        await playOneSentence(next, lang, my);
        continue;
      }
      if (ended) break;
      await new Promise(r => setTimeout(r, 40));
    }
    running = false;
    if (my === activeToken && ended) {
      speaking = false;
      notify();
    }
    doneResolve?.();
  };

  const enqueue = (items: string[]) => {
    if (!items.length || my !== activeToken) return;
    queue.push(...items);
    void pump();
  };

  return {
    pushDelta(delta: string) { enqueue(splitter.push(delta)); },
    finish() {
      enqueue(splitter.flush());
      ended = true;
      if (!running) void pump();
      return donePromise;
    },
    cancel() { if (my === activeToken) stopSpeaking(); ended = true; doneResolve?.(); },
  };
}

// Speak a completed markdown text block (reply, chapter card, or Wiser lesson) with natural pauses and pause/resume.
export function speakMarkdown(md: string, lang: string): Promise<void> {
  stopSpeaking();
  const segs = segmentsForSpeech(md);
  if (!segs.length) return Promise.resolve();
  const my = ++activeToken;
  speaking = true;
  paused = false;
  curSegments = segs;
  curIndex = 0;
  curLang = lang || "en";
  notify();
  return runSegmentsFrom(0, curLang, my);
}

// Hands-free microphone capture with live RMS level callback and automatic silence-end detection.
export async function recordUtteranceVad(
  onLevel: (rms: number) => void,
  signal?: AbortSignal,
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

  return new Promise<{ samples: Float32Array; spoke: boolean }>((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      proc.disconnect();
      src.disconnect();
      for (const tr of stream.getTracks()) tr.stop();
      void ac.close();
      const total = chunks.reduce((n, c) => n + c.length, 0);
      const raw = new Float32Array(total);
      let off = 0;
      for (const c of chunks) { raw.set(c, off); off += c.length; }
      // Downsample to 16 kHz mono for Whisper
      const outLen = Math.max(1, Math.round(raw.length * 16000 / rate));
      const out = new Float32Array(outLen);
      const ratio = rate / 16000;
      for (let i = 0; i < outLen; i++) out[i] = raw[Math.min(raw.length - 1, Math.round(i * ratio))];
      // Trim leading/trailing silence while keeping ~200 ms padding so Whisper transcribes fast
      const pad = 3200;
      let start = 0, end = out.length;
      while (start < end && Math.abs(out[start]) < 0.012) start++;
      while (end > start && Math.abs(out[end - 1]) < 0.012) end--;
      const trimmed = start >= end ? out : out.slice(Math.max(0, start - pad), Math.min(out.length, end + pad));
      resolve({ samples: trimmed, spoke: vad.spoke });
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
      if (vad.step(rms) === "done") finish();
    };
    src.connect(proc);
    proc.connect(ac.destination);
  });
}
