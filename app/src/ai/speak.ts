// Spoken AI playback and hands-free Voice Activity Detection (VAD).
// Strips markdown/LaTeX/diagram blocks into natural spoken prose, streams sentences directly into
// native Supertonic 3 studio voice (or system voice fallback) as LLM tokens arrive, and provides
// low-latency VAD recording for real-time voice conversations with a book.
import { encodeWav } from "../core/wav";
import { rankVoices, detectTextLang, speechLang } from "../core/speech";
import { isNativeTts, initNativeTts, nativeTtsProgress, speakNativeTts, getStudioVoice, supportsNativeLang } from "../models/native-tts";

interface NativeMediaBridge { update(title: string, chapter: string, playing: boolean): void; stop(): void }
const androidMedia = (): NativeMediaBridge | undefined =>
  typeof window !== "undefined" ? (window as unknown as { VicariaMedia?: NativeMediaBridge }).VicariaMedia : undefined;

// Shared background-audio session helper used by Lessons, Summaries, and Book Podcasts so Android
// MediaPlaybackService + browser MediaSession keep audio alive when switching apps or locking screen.
export function updateBackgroundMedia(
  meta: { title: string; subtitle: string; playing: boolean } | null,
  handlers?: { onPlay?: () => void; onPause?: () => void; onStop?: () => void },
): void {
  const bridge = androidMedia();
  if (!meta) {
    try { bridge?.stop(); } catch { /* ignore */ }
    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      try { navigator.mediaSession.playbackState = "none"; } catch { /* ignore */ }
    }
    return;
  }
  try { bridge?.update(meta.title, meta.subtitle, meta.playing); } catch { /* ignore */ }
  if (typeof window !== "undefined" && handlers) {
    (window as unknown as { __vicMediaAction?: (cmd: string) => void }).__vicMediaAction = (cmd: string) => {
      if (cmd === "pause") handlers.onPause?.();
      else if (cmd === "play") handlers.onPlay?.();
      else if (cmd === "toggle") (meta.playing ? handlers.onPause : handlers.onPlay)?.();
      else if (cmd === "stop") handlers.onStop?.();
    };
  }
  if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: meta.title, artist: meta.subtitle || "Vicaria" });
      navigator.mediaSession.playbackState = meta.playing ? "playing" : "paused";
      if (handlers?.onPlay) navigator.mediaSession.setActionHandler("play", handlers.onPlay);
      if (handlers?.onPause) navigator.mediaSession.setActionHandler("pause", handlers.onPause);
      if (handlers?.onStop) navigator.mediaSession.setActionHandler("stop", handlers.onStop);
    } catch { /* ignore */ }
  }
}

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
      const pauseAfterMs = isHeading ? 480 : isLastInBlock ? 340 : 140;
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

// ---- Playback queue for AI answers, lessons & live voice replies ----

export interface SpeakPlaybackState {
  active: boolean;
  paused: boolean;
  index: number;
  total: number;
  rate: number;
  sourceId: string;
  error: string;
}

let activeToken = 0;
let speaking = false;
let paused = false;
let curSegments: SpeechSegment[] = [];
let curIndex = 0;
let curLang = "en";
let curSourceId = "";
let curTitle = "Vicaria";
let curError = "";
let audioEl: HTMLAudioElement | null = null;
let activeUrl: string | null = null;
let webAudioCtx: AudioContext | null = null;
let webAudioSrc: AudioBufferSourceNode | null = null;
const prefetchCache = new Map<number, Promise<{ pcm: Float32Array; sampleRate: number } | null>>();
const subs = new Set<() => void>();
const notify = () => { for (const s of subs) s(); };

export const isSpeaking = () => speaking && !paused;
export const getSpeakState = (): SpeakPlaybackState => ({
  active: speaking,
  paused,
  index: curIndex,
  total: curSegments.length,
  rate: getSpeakRate(),
  sourceId: curSourceId,
  error: curError,
});
export function onSpeakChange(f: () => void) { subs.add(f); return () => subs.delete(f); }

function haltAudio() {
  if (audioEl) {
    audioEl.onended = null;
    audioEl.onerror = null;
    try { audioEl.pause(); } catch { /* ignore */ }
  }
  if (webAudioSrc) {
    webAudioSrc.onended = null;
    try { webAudioSrc.stop(); } catch { /* ignore */ }
    webAudioSrc = null;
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
  curSourceId = "";
  curError = "";
  prefetchCache.clear();
  haltAudio();
  updateBackgroundMedia(null);
  notify();
}

export function pauseSpeaking(): void {
  if (!speaking || paused) return;
  activeToken++;
  paused = true;
  haltAudio();
  updateBackgroundMedia({ title: curTitle, subtitle: `${curIndex + 1} / ${Math.max(1, curSegments.length)}`, playing: false }, {
    onPlay: resumeSpeaking,
    onPause: pauseSpeaking,
    onStop: stopSpeaking,
  });
  notify();
}

async function ensureStudioReady(): Promise<boolean> {
  if (!isNativeTts()) return false;
  if (nativeTtsProgress().status === "idle") {
    await initNativeTts().catch(() => {});
  }
  return nativeTtsProgress().status === "done";
}

function prefetchStudio(idx: number, lang: string): Promise<{ pcm: Float32Array; sampleRate: number } | null> {
  if (prefetchCache.has(idx)) return prefetchCache.get(idx)!;
  const seg = curSegments[idx];
  if (!seg) return Promise.resolve(null);
  const baseLang = (lang || "en").toLowerCase().slice(0, 2);
  const p = speakNativeTts(seg.text, baseLang, getRate(), getStudioVoice())
    .then(r => (r.pcm.length ? r : null))
    .catch(() => null);
  prefetchCache.set(idx, p);
  return p;
}

async function playPcm(pcm: Float32Array, sampleRate: number, myToken: number): Promise<void> {
  if (myToken !== activeToken || !pcm.length) return;
  const maxMs = Math.max(8000, Math.round((pcm.length / Math.max(8000, sampleRate)) * 1000) + 6000);
  const played = await new Promise<boolean>(resolve => {
    if (myToken !== activeToken) { resolve(true); return; }
    if (!audioEl) {
      audioEl = new Audio();
      audioEl.preload = "auto";
      audioEl.setAttribute("playsinline", "true");
    }
    const url = URL.createObjectURL(encodeWav(pcm, sampleRate));
    if (activeUrl) URL.revokeObjectURL(activeUrl);
    activeUrl = url;
    let settled = false;
    const done = (ok: boolean) => { if (!settled) { settled = true; clearTimeout(timer); resolve(ok); } };
    const timer = window.setTimeout(() => done(true), maxMs);
    audioEl.src = url;
    audioEl.onended = () => done(true);
    audioEl.onerror = () => done(false);
    audioEl.play().catch(() => done(false));
  });
  if (played || myToken !== activeToken) return;
  // Fallback to WebAudio AudioContext if HTMLAudioElement is blocked
  try {
    webAudioCtx ??= new AudioContext();
    if (webAudioCtx.state === "suspended") await webAudioCtx.resume();
    const buf = webAudioCtx.createBuffer(1, pcm.length, sampleRate);
    buf.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);
    await new Promise<void>(resolve => {
      if (myToken !== activeToken) { resolve(); return; }
      const src = webAudioCtx!.createBufferSource();
      webAudioSrc = src;
      src.buffer = buf;
      src.connect(webAudioCtx!.destination);
      src.onended = () => { if (webAudioSrc === src) webAudioSrc = null; resolve(); };
      src.start();
    });
  } catch { /* ignore */ }
}

async function runSegmentsFrom(startIdx: number, lang: string, my: number): Promise<void> {
  const studio = supportsNativeLang(lang) && await ensureStudioReady();
  if (my !== activeToken) return;
  if (!studio && typeof speechSynthesis === "undefined") {
    curError = "Download Studio Voices in Settings > On-Device Models to listen on this device.";
    speaking = false;
    paused = false;
    updateBackgroundMedia(null);
    notify();
    return;
  }

  for (let i = startIdx; i < curSegments.length; i++) {
    if (my !== activeToken) return;
    curIndex = i;
    updateBackgroundMedia({ title: curTitle, subtitle: `${i + 1} / ${curSegments.length}`, playing: true }, {
      onPlay: resumeSpeaking,
      onPause: pauseSpeaking,
      onStop: stopSpeaking,
    });
    notify();
    const seg = curSegments[i];
    if (studio) {
      // Prefetch next 2 segments so transitions are smooth and never stall
      const curP = prefetchStudio(i, lang);
      if (i + 1 < curSegments.length) void prefetchStudio(i + 1, lang);
      if (i + 2 < curSegments.length) void prefetchStudio(i + 2, lang);
      prefetchCache.delete(i - 1);
      const res = await curP;
      if (my !== activeToken) return;
      if (res) await playPcm(res.pcm, res.sampleRate, my);
    } else {
      await playOneSentence(seg.text, lang, my);
    }
    if (my !== activeToken) return;
    if (seg.pauseAfterMs > 0 && i < curSegments.length - 1) {
      const scaled = Math.round(seg.pauseAfterMs / Math.max(0.75, Math.min(1.5, getSpeakRate())));
      await new Promise(r => setTimeout(r, scaled));
    }
  }
  if (my === activeToken) {
    speaking = false;
    paused = false;
    curIndex = 0;
    prefetchCache.clear();
    updateBackgroundMedia(null);
    notify();
  }
}

export function resumeSpeaking(): void {
  if (!speaking || !paused || !curSegments.length) return;
  paused = false;
  curError = "";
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

function canUseStudio(lang: string): boolean {
  return isNativeTts() && supportsNativeLang(lang) && nativeTtsProgress().status === "done";
}

function playOneSentence(sentence: string, lang: string, myToken: number): Promise<void> {
  if (myToken !== activeToken || !sentence.trim()) return Promise.resolve();
  const baseLang = (lang || "en").toLowerCase().slice(0, 2);
  if (canUseStudio(baseLang)) {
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
    u.lang = v?.lang || speechLang(lang || "en");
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

// Speak a completed markdown text block (reply, chapter card, or Wiser lesson) with natural pauses,
// Studio Voice prefetching, Android background playback, and pause/resume.
export function speakMarkdown(md: string, lang: string, opts?: { title?: string; sourceId?: string }): Promise<void> {
  stopSpeaking();
  const segs = segmentsForSpeech(md);
  if (!segs.length) return Promise.resolve();
  const my = ++activeToken;
  speaking = true;
  paused = false;
  curSegments = segs;
  curIndex = 0;
  curLang = detectTextLang(segs.map(s => s.text).join(" "), lang || "en");
  curTitle = (opts?.title || "Vicaria").slice(0, 120);
  curSourceId = opts?.sourceId || "";
  curError = "";
  prefetchCache.clear();
  notify();
  return runSegmentsFrom(0, curLang, my);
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
