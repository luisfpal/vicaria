// Spoken AI playback and hands-free Voice Activity Detection (VAD).
// Strips markdown/LaTeX/diagram blocks into natural spoken prose, streams sentences directly into
// native Supertonic 3 studio voice (or system voice fallback) as LLM tokens arrive, and provides
// low-latency VAD recording for real-time voice conversations with a book.
import { encodeWav } from "../core/wav";
import { claimSound } from "../core/one-sound";
import { rankVoices, detectTextLang, quickStart, speechLang } from "../core/speech";
import { normalizeForSpeech } from "../core/tts-normalize";
import { isNativeTts, initNativeTts, nativeTtsProgress, speakNativeTts, warmNativeTts, getStudioVoice, STUDIO_VOICES, supportsNativeLang } from "../models/native-tts";
import { activeCloudProvider, shouldUseCloudTts, synthesizeActiveCloudTts, getCloudVoice, getGeminiVoice, CLOUD_VOICES, GEMINI_VOICES, getVoiceEngine } from "./cloud-tts";

interface NativeMediaBridge { update(title: string, chapter: string, playing: boolean): void; stop(): void }
const androidMedia = (): NativeMediaBridge | undefined =>
  typeof window !== "undefined" ? (window as unknown as { VicariaMedia?: NativeMediaBridge }).VicariaMedia : undefined;

// Shared background-audio session helper used by YouTube, Lessons, Summaries, and Book Podcasts so Android
// MediaPlaybackService + browser MediaSession keep audio alive when switching apps or locking screen.
export function updateBackgroundMedia(
  meta: { title: string; subtitle: string; playing: boolean; artwork?: string } | null,
  handlers?: { onPlay?: () => void; onPause?: () => void; onStop?: () => void; onBack?: () => void; onFwd?: () => void },
): void {
  const bridge = androidMedia();
  if (!meta) {
    try { bridge?.stop(); } catch { /* ignore */ }
    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      try { navigator.mediaSession.playbackState = "none"; } catch { /* ignore */ }
    }
    return;
  }
  // a one-part item's chapter is its title: the lock screen said "Starship flight videos" twice
  if (meta.subtitle.trim() === meta.title.trim()) meta = { ...meta, subtitle: "" };
  try { bridge?.update(meta.title, meta.subtitle, meta.playing); } catch { /* ignore */ }
  if (typeof window !== "undefined" && handlers) {
    (window as unknown as { __vicMediaAction?: (cmd: string) => void }).__vicMediaAction = (cmd: string) => {
      if (cmd === "pause") handlers.onPause?.();
      else if (cmd === "play") handlers.onPlay?.();
      else if (cmd === "toggle") (meta.playing ? handlers.onPause : handlers.onPlay)?.();
      else if (cmd === "back") handlers.onBack?.();
      else if (cmd === "fwd" || cmd === "forward") handlers.onFwd?.();
      else if (cmd === "stop") handlers.onStop?.();
    };
  }
  if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: meta.title,
        artist: meta.subtitle || "Vicaria",
        ...(meta.artwork ? { artwork: [{ src: meta.artwork }] } : {}),
      });
      navigator.mediaSession.playbackState = meta.playing ? "playing" : "paused";
      if (handlers?.onPlay) navigator.mediaSession.setActionHandler("play", handlers.onPlay);
      if (handlers?.onPause) navigator.mediaSession.setActionHandler("pause", handlers.onPause);
      if (handlers?.onStop) navigator.mediaSession.setActionHandler("stop", handlers.onStop);
      if (handlers?.onBack) navigator.mediaSession.setActionHandler("seekbackward", handlers.onBack);
      if (handlers?.onFwd) navigator.mediaSession.setActionHandler("seekforward", handlers.onFwd);
    } catch { /* ignore */ }
  }
}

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

function splitSentencesSafe(prose: string): string[] {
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
const cloudPrefetchCache = new Map<number, Promise<Blob | null>>();
let streamAbort: AbortController | null = null;
const subs = new Set<() => void>();
const notify = () => { for (const s of subs) s(); };

export function activeVoiceLabel(): string {
  const cloud = activeCloudProvider();
  if (cloud === "openai") {
    const v = CLOUD_VOICES.find(x => x.id === getCloudVoice());
    return v ? `${v.name} · AI` : "Marin · AI";
  }
  if (cloud === "gemini") {
    const v = GEMINI_VOICES.find(x => x.id === getGeminiVoice());
    return v ? `${v.name} · Gemini` : "Kore · Gemini";
  }
  if (getVoiceEngine() !== "device" && isNativeTts() && nativeTtsProgress().status === "done") {
    const v = STUDIO_VOICES.find(x => x.id === getStudioVoice());
    return v ? v.name : "Sol";
  }
  return "Voice";
}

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
  cloudPrefetchCache.clear();
  streamAbort?.abort();
  streamAbort = null;
  haltAudio();
  updateBackgroundMedia(null);
  notify();
}

export function pauseSpeaking(): void {
  if (!speaking || paused) return;
  activeToken++;
  paused = true;
  streamAbort?.abort();
  streamAbort = null;
  haltAudio();
  updateBackgroundMedia({ title: curTitle, subtitle: `${curIndex + 1} / ${Math.max(1, curSegments.length)}`, playing: false }, {
    onPlay: resumeSpeaking,
    onPause: pauseSpeaking,
    onStop: stopSpeaking,
  });
  notify();
}

// A Listen button on screen means sound may be asked for: load the on-device voice now, once, so the first Listen does
// not wait on the model (an Ask answer took 1.1 s cold and 0.3 s warm on a phone).
let warming: Promise<unknown> | null = null;
export function prewarmSpeech(): void {
  if (warming || shouldUseCloudTts() || getVoiceEngine() === "device" || !isNativeTts()) return;
  warming = initNativeTts().then(() => nativeTtsProgress().status === "done" ? warmNativeTts() : (warming = null)).catch(() => { warming = null; });
}

async function ensureStudioReady(): Promise<boolean> {
  if (getVoiceEngine() === "device" || !isNativeTts()) return false;
  if (nativeTtsProgress().status === "idle") {
    await initNativeTts().catch(() => {});
  }
  return nativeTtsProgress().status === "done";
}

function spokenText(text: string, lang: string): string {
  return normalizeForSpeech(text, lang || "en") || text;
}

function prefetchStudio(idx: number, lang: string): Promise<{ pcm: Float32Array; sampleRate: number } | null> {
  if (prefetchCache.has(idx)) return prefetchCache.get(idx)!;
  const seg = curSegments[idx];
  if (!seg) return Promise.resolve(null);
  const segLang = detectTextLang(seg.text, lang || "en").toLowerCase().slice(0, 2);
  const p = speakNativeTts(spokenText(seg.text, segLang), segLang, getRate(), getStudioVoice())
    .then(r => (r.pcm.length ? r : null))
    .catch(() => null);
  prefetchCache.set(idx, p);
  return p;
}

function prefetchCloud(idx: number, signal?: AbortSignal): Promise<Blob | null> {
  if (cloudPrefetchCache.has(idx)) return cloudPrefetchCache.get(idx)!;
  const seg = curSegments[idx];
  if (!seg) return Promise.resolve(null);
  const segLang = detectTextLang(seg.text, curLang || "en").toLowerCase().slice(0, 2);
  const p = synthesizeActiveCloudTts(spokenText(seg.text, segLang), getRate(), signal).catch(() => null);
  cloudPrefetchCache.set(idx, p);
  return p;
}

async function playBlob(blob: Blob, myToken: number): Promise<boolean> {
  if (myToken !== activeToken || !blob.size) return false;
  return new Promise<boolean>(resolve => {
    if (myToken !== activeToken) { resolve(true); return; }
    if (!audioEl) {
      audioEl = new Audio();
      audioEl.preload = "auto";
      audioEl.setAttribute("playsinline", "true");
    }
    const url = URL.createObjectURL(blob);
    if (activeUrl) URL.revokeObjectURL(activeUrl);
    activeUrl = url;
    let settled = false;
    const done = (ok: boolean) => { if (!settled) { settled = true; clearTimeout(timer); resolve(ok); } };
    const timer = window.setTimeout(() => done(true), 45_000);
    audioEl.src = url;
    audioEl.onended = () => done(true);
    audioEl.onerror = () => done(false);
    audioEl.play().catch(() => done(false));
  });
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
  const cloud = shouldUseCloudTts();
  const studio = !cloud && supportsNativeLang(lang) && await ensureStudioReady();
  if (my !== activeToken) return;
  if (!cloud && !studio && typeof speechSynthesis === "undefined") {
    curError = "Download Studio Voices in Settings > On-Device Models to listen on this device.";
    speaking = false;
    paused = false;
    updateBackgroundMedia(null);
    notify();
    return;
  }

  streamAbort?.abort();
  const ac = new AbortController();
  streamAbort = ac;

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
    const segLang = detectTextLang(seg.text, lang);
    if (cloud) {
      const curP = prefetchCloud(i, ac.signal);
      if (i + 1 < curSegments.length) void prefetchCloud(i + 1, ac.signal);
      cloudPrefetchCache.delete(i - 1);
      const blob = await curP;
      if (my !== activeToken) return;
      const ok = blob ? await playBlob(blob, my) : false;
      if (!ok && my === activeToken) await playOneSentence(seg.text, segLang, my);
    } else if (studio && supportsNativeLang(segLang)) {
      // Prefetch next 2 segments so transitions are smooth and never stall
      const curP = prefetchStudio(i, segLang);
      if (i + 1 < curSegments.length) void prefetchStudio(i + 1, lang);
      if (i + 2 < curSegments.length) void prefetchStudio(i + 2, lang);
      prefetchCache.delete(i - 1);
      const res = await curP;
      if (my !== activeToken) return;
      if (res) await playPcm(res.pcm, res.sampleRate, my);
      else await playOneSentence(seg.text, segLang, my);
    } else {
      await playOneSentence(seg.text, segLang, my);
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
    cloudPrefetchCache.clear();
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
  const clamped = Math.max(0.5, Math.min(2.5, Math.round(rate * 100) / 100));
  try { localStorage.setItem("vicaria.rate", String(clamped)); } catch { /* ignore */ }
  notify();
  return clamped;
}

function getRate(): number { return getSpeakRate(); }

function canUseStudio(lang: string): boolean {
  return getVoiceEngine() !== "device" && isNativeTts() && supportsNativeLang(lang) && nativeTtsProgress().status === "done";
}

function playOneSentence(sentence: string, lang: string, myToken: number): Promise<void> {
  if (myToken !== activeToken || !sentence.trim()) return Promise.resolve();
  const baseLang = detectTextLang(sentence, lang || "en").toLowerCase().slice(0, 2);
  const text = spokenText(sentence, baseLang);
  if (!text) return Promise.resolve();
  if (canUseStudio(baseLang)) {
    return speakNativeTts(text, baseLang, getRate(), getStudioVoice()).then(({ pcm, sampleRate }) => {
      if (myToken !== activeToken || !pcm.length) return;
      return playPcm(pcm, sampleRate, myToken);
    }).catch(() => {});
  }
  return new Promise<void>(resolve => {
    if (typeof speechSynthesis === "undefined" || myToken !== activeToken) { resolve(); return; }
    const u = new SpeechSynthesisUtterance(text);
    const v = rankVoices(speechSynthesis.getVoices(), baseLang || "en")[0];
    if (v) u.voice = v;
    u.lang = v?.lang || speechLang(baseLang || "en");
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
// Automatically detects English/Spanish per sentence and prefetches the next sentence for zero-gap flow.
export function createSpeechStream(lang: string): SpeechQueue {
  stopSpeaking();
  const my = ++activeToken;
  speaking = true;
  claimSound("speak", () => { if (speaking && !paused) pauseSpeaking(); });
  notify();
  const ac = new AbortController();
  streamAbort = ac;
  const splitter = new SentenceStream();
  type QueueItem = { text: string; lang: string; cloud?: Promise<Blob | null>; studio?: Promise<{ pcm: Float32Array; sampleRate: number } | null> };
  const queue: QueueItem[] = [];
  let running = false;
  let ended = false;
  let doneResolve: (() => void) | null = null;
  const donePromise = new Promise<void>(r => { doneResolve = r; });

  const startPrefetch = (item: QueueItem) => {
    const clean = spokenText(item.text, item.lang);
    if (!clean) return;
    if (shouldUseCloudTts()) {
      if (!item.cloud) item.cloud = synthesizeActiveCloudTts(clean, getRate(), ac.signal).catch(() => null);
    } else if (canUseStudio(item.lang)) {
      if (!item.studio) item.studio = speakNativeTts(clean, item.lang, getRate(), getStudioVoice()).then(r => (r.pcm.length ? r : null)).catch(() => null);
    }
  };

  const pump = async () => {
    if (running) return;
    running = true;
    while (my === activeToken) {
      const next = queue.shift();
      if (next) {
        startPrefetch(next);
        if (queue[0]) startPrefetch(queue[0]);
        if (next.cloud) {
          const blob = await next.cloud;
          if (my !== activeToken) break;
          const ok = blob ? await playBlob(blob, my) : false;
          if (!ok && my === activeToken) await playOneSentence(next.text, next.lang, my);
        } else if (next.studio) {
          const res = await next.studio;
          if (my !== activeToken) break;
          if (res) await playPcm(res.pcm, res.sampleRate, my);
          else await playOneSentence(next.text, next.lang, my);
        } else {
          await playOneSentence(next.text, next.lang, my);
        }
        if (my !== activeToken) break;
        // Subtle natural breath between spoken sentences; shorter after an opening clause comma
        if (queue.length > 0 || !ended) {
          const isSoft = /[,;:]$/.test(next.text.trim());
          const breathMs = Math.round((isSoft ? 35 : 115) / Math.max(0.75, Math.min(1.5, getSpeakRate())));
          await new Promise(r => setTimeout(r, breathMs));
        }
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
    for (const text of items) {
      const segLang = detectTextLang(text, lang || "en").toLowerCase().slice(0, 2);
      const item: QueueItem = { text, lang: segLang };
      queue.push(item);
      if (queue.length <= 2) startPrefetch(item);
    }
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
    cancel() { ac.abort(); if (my === activeToken) stopSpeaking(); ended = true; doneResolve?.(); },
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
  claimSound("speak", () => { if (speaking && !paused) pauseSpeaking(); });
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
