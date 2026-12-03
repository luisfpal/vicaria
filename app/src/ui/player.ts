// Reading aloud with lock-screen continuity and smart 10-second rewind resume.
// Uses an HTML <audio> element fed by fast in-memory WAV blobs so iOS, iPadOS, Android, macOS,
// and Linux keep reading through screen lock with native MediaSession controls. On Android, also
// drives MediaPlaybackService (foreground service + wake lock + lock-screen notification).
import { normalizeForSpeech } from "../core/tts-normalize";
import { sentences, rankVoices } from "../core/speech";
import { encodeWav } from "../core/wav";
import { saveListenMark, loadListenMark, computeSmartRewind, skipBySeconds } from "../core/listen-state";
import { client } from "../workers/rpc";
import { progressOf, startModel, isWanted, onProgress, checkModels } from "../models/client";
import { VOICES } from "../models/catalog";
import {
  isNativeTts,
  initNativeTts,
  nativeTtsProgress,
  onNativeTts,
  startNativeTts,
  warmNativeTts,
  speakNativeTts,
  getStudioVoice,
  setStudioVoice,
  isStudioWanted,
  supportsNativeLang,
} from "../models/native-tts";
import { toast } from "./state";
import { t } from "../core/i18n";

export interface Utt { block: number; text: string; speech: string; nodes: { node: Text; at: number }[]; start: number; end: number; heading?: boolean }
export interface ListenState { on: boolean; playing: boolean; engine: "system" | "neural" | "none"; rate: number; block: number; voice: string }
type Meta = { bookId?: string; section?: number; title: string; author: string; chapter: string; lang: string; cover?: string };
interface NativeMediaBridge { update(title: string, chapter: string, playing: boolean): void; stop(): void }
type PcmChunk = { pcm: Float32Array; sampleRate: number; url?: string };

const voiceWorker = client(() => new Worker(new URL("../workers/voice.worker.ts", import.meta.url), { type: "module" }));
const subs = new Set<() => void>();
export const listen: ListenState = { on: false, playing: false, engine: "none", rate: +(localStorage.getItem("vicaria.rate") || 1), block: 0, voice: getStudioVoice() };
const emit = () => { for (const s of subs) s(); };
export function onListen(f: () => void) { subs.add(f); return () => subs.delete(f); }

const warmed = new Set<string>(); let broken = false;
// One failed synthesis is not the end of the neural voice. It is given up only after several in a row, and a new
// start() or a successful sentence clears the count.
const MAX_FAILURES = 3;
let failures = 0;
const noteFailure = () => { if (++failures >= MAX_FAILURES) broken = true; };
const noteSuccess = () => { failures = 0; broken = false; };
let waitingForVoice = false; // the device could not speak: reading waits for the neural voice

if (isNativeTts()) {
  void initNativeTts().then(() => {
    if (nativeTtsProgress().status === "done") {
      warmed.add("studio");
      void warmNativeTts().catch(() => {});
    }
  });
  onNativeTts(() => {
    listen.voice = getStudioVoice();
    if (nativeTtsProgress().status === "done" && !warmed.has("studio")) {
      warmed.add("studio");
      void warmNativeTts().catch(noteFailure);
      if (listen.on && listen.engine !== "neural" && (listen.playing || waitingForVoice)) {
        waitingForVoice = false;
        void play(i);
      }
    }
    emit();
  });
} else {
  void checkModels();
  onProgress(() => {
    for (const l of Object.keys(VOICES)) if (progressOf(`voice-${l}`)?.status === "done" && !warmed.has(l)) {
      warmed.add(l);
      void voiceWorker.call("warm", [l]).catch(noteFailure);
      // the neural voice is ready: it takes over now, from the start of the sentence being read
      if (listen.on && base(meta.lang) === l && (listen.engine !== "neural") && (listen.playing || waitingForVoice)) { waitingForVoice = false; void play(i); }
    }
    emit();
  });
}

// What the voice says for a piece of text: stray note numbers like [1] or [20], raw URLs, arrows, and runs of spaces
// are dropped so the voice reads clean prose. The on-screen text, and so every highlight range, is left as it is.
export function speechText(text: string): string {
  return text
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[↗→←]/g, " ")
    .replace(/\[\s*\d{1,3}(?:\s*[,\u2013-]\s*\d{1,3})*\s*\]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
}

const SKIP_SPEECH_BLOCK = /^(?:https?:\/\/\S+|[^.\n]{1,60}\s*·\s*Open original\s*↗?)$/i;

// the readable text of each block from a starting block, skipping note numbers and raw URL source lines, split into sentences
export function utterances(el: HTMLElement, fromBlock: number, lang: string): Utt[] {
  const out: Utt[] = [];
  for (const b of el.querySelectorAll<HTMLElement>("[data-b]")) {
    const block = +b.dataset.b!; if (block < fromBlock || b.parentElement?.closest("[data-b]")) continue;
    if (b.classList?.contains("src")) continue;
    const nodes: { node: Text; at: number }[] = []; let text = "";
    const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
      const p = n.parentElement; if (p?.closest("a.nref, sup.nref, .katex-mathml, script, style, rt")) continue;
      nodes.push({ node: n, at: text.length }); text += n.data;
    }
    if (SKIP_SPEECH_BLOCK.test(text.trim())) continue;
    const heading = /^H[1-6]$/.test(b.tagName);
    for (const s of sentences(text, lang)) {
      const spoken = speechText(s.text);
      if (!spoken || !/[\p{L}\p{N}]/u.test(spoken)) continue;
      out.push({ block, text: s.text, speech: spoken, nodes, start: s.start, end: s.end, heading });
    }
  }
  return out;
}
function rangeOf(u: Utt): Range | null {
  const at = (off: number): [Text, number] | null => { for (let idx = u.nodes.length - 1; idx >= 0; idx--) if (u.nodes[idx].at <= off) return [u.nodes[idx].node, Math.min(off - u.nodes[idx].at, u.nodes[idx].node.length)]; return null; };
  const a = at(u.start), z = at(u.end); if (!a || !z) return null;
  const r = document.createRange(); r.setStart(a[0], a[1]); r.setEnd(z[0], z[1]); return r;
}

const base = (lang: string) => lang.toLowerCase().slice(0, 2);
export const neuralFor = (lang: string) => isNativeTts() ? (supportsNativeLang(lang) ? "studio" : null) : (VOICES[base(lang)] ? `voice-${base(lang)}` : null);
const neuralReady = (lang: string) => {
  if (broken) return false;
  if (isNativeTts()) return supportsNativeLang(lang) && nativeTtsProgress().status === "done";
  const id = neuralFor(lang);
  return !!id && progressOf(id)?.status === "done";
};
const synth = () => (typeof speechSynthesis !== "undefined" ? speechSynthesis : null);
function systemVoice(lang: string): SpeechSynthesisVoice | null { const s = synth(); return s ? rankVoices(s.getVoices(), lang)[0] ?? null : null; }

let list: Utt[] = [], i = 0, meta: Meta = { title: "", author: "", chapter: "", lang: "en" };
let onEnd: (() => void) | null = null, token = 0, userScrolled = 0, pausedAt = 0, pauseTimer = 0;
let audioEl: HTMLAudioElement | null = null, activeChunk: PcmChunk | null = null, watchdog = 0;
let ctx: AudioContext | null = null, source: AudioBufferSourceNode | null = null;
const ahead = new Map<number, Promise<PcmChunk | null>>();

function persistMark() {
  if (!meta.bookId || !list.length) return;
  const u = list[Math.min(i, list.length - 1)];
  if (!u) return;
  saveListenMark({
    bookId: meta.bookId,
    section: meta.section ?? 0,
    block: u.block,
    sentence: i,
    snippet: u.text.slice(0, 80),
    updatedAt: Date.now(),
  });
}

if (typeof addEventListener !== "undefined") {
  for (const ev of ["wheel", "touchmove"]) addEventListener(ev, () => { userScrolled = Date.now(); }, { passive: true });
  addEventListener("pagehide", persistMark);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") persistMark(); });
  }
}

// Android foreground MediaPlaybackService bridge
const androidMedia = (): NativeMediaBridge | undefined => (window as unknown as { VicariaMedia?: NativeMediaBridge }).VicariaMedia;
if (typeof window !== "undefined") {
  (window as unknown as { __vicMediaAction?: (cmd: string) => void }).__vicMediaAction = (cmd: string) => {
    if (cmd === "pause") pause();
    else if (cmd === "play") resume();
    else if (cmd === "back") skipSeconds(-10);
    else if (cmd === "fwd") skipSeconds(15);
    else if (cmd === "stop") stop();
  };
}

// A chunk's blob URL is revoked only once nothing plays from it. The chunk on the speaker keeps its URL until the
// next chunk replaces it; a chunk whose URL is gone plays from its samples through WebAudio instead.
function release(c: PcmChunk | null | undefined) {
  if (!c || c === activeChunk || !c.url) return;
  try { URL.revokeObjectURL(c.url); } catch { /* already gone */ }
  c.url = undefined;
}
function clearAhead() {
  for (const p of ahead.values()) void p.then(release);
  ahead.clear();
}

function getAudio(): HTMLAudioElement {
  if (!audioEl) {
    audioEl = new Audio();
    audioEl.preload = "auto";
    audioEl.setAttribute("playsinline", "true");
  }
  return audioEl;
}

function show(u: Utt | undefined) {
  const H = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight, reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
  if (!u) { reg?.delete("vic-speaking"); return; }
  const r = rangeOf(u); if (!r) return;
  if (H && reg) reg.set("vic-speaking", new H(r));
  listen.block = u.block;
  const box = r.getBoundingClientRect();
  const bar = document.querySelector(".listenbar")?.getBoundingClientRect().height ?? 60;
  if (Date.now() - userScrolled > 4000 && (box.top < 70 || box.bottom > innerHeight - bar - 30)) scrollBy({ top: box.top - innerHeight * 0.35, behavior: "smooth" });
}

function neuralChunk(k: number): Promise<PcmChunk | null> {
  let p = ahead.get(k);
  if (!p) {
    const u = list[k]; if (!u) return Promise.resolve(null);
    if (!u.speech) return Promise.resolve(null);
    const lang = base(meta.lang), rate = listen.rate, voice = listen.voice;
    const run = () => isNativeTts()
      ? speakNativeTts(u.speech, lang, rate, voice)
      : voiceWorker.call<{ pcm: Float32Array; sampleRate: number }>("speak", [lang, normalizeForSpeech(u.speech, lang), rate]);
    // a transient error gets one more try before it counts as a failure
    p = run().catch(() => run()).then(r => {
      if (!r.pcm.length) return null;
      noteSuccess();
      const url = typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
        ? URL.createObjectURL(encodeWav(r.pcm, r.sampleRate))
        : undefined;
      return { pcm: r.pcm, sampleRate: r.sampleRate, url };
    }).catch(() => { noteFailure(); if (ahead.get(k) === p) ahead.delete(k); return null; });
    ahead.set(k, p);
  }
  return p;
}

// Plays one chunk and calls onDone once when it ends. A watchdog calls it anyway if the end event never arrives
// (Android WebView drops it on screen lock or a fast track switch), so reading can never stall silently.
async function playChunk(chunk: PcmChunk, my: number, onDone: () => void) {
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true; clearTimeout(watchdog); watchdog = 0;
    if (my === token) onDone();
  };
  const seconds = chunk.pcm.length / Math.max(1, chunk.sampleRate);
  const arm = () => { clearTimeout(watchdog); watchdog = window.setTimeout(finish, Math.round(seconds * 1000) + 4000); };
  if (chunk.url) {
    const el = getAudio();
    try {
      el.onended = null; el.onerror = null;
      el.src = chunk.url;
      const old = activeChunk; activeChunk = chunk; release(old);
      el.onended = finish;
      el.onerror = finish;
      arm();
      // a play() that never settles must not hang the reader: give it a few seconds, then use WebAudio
      await Promise.race([el.play(), new Promise<never>((_, no) => setTimeout(() => no(new Error("play timeout")), 4000))]);
      return;
    } catch {
      // <audio> is blocked or unavailable here: fall back to WebAudio below
      el.onended = null; el.onerror = null;
      try { el.pause(); } catch { /* ignore */ }
      if (my !== token) return;
    }
  }
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") await ctx.resume();
    if (my !== token) return;
    const b = ctx.createBuffer(1, chunk.pcm.length, chunk.sampleRate);
    b.copyToChannel(chunk.pcm as Float32Array<ArrayBuffer>, 0);
    source = ctx.createBufferSource();
    source.buffer = b;
    source.connect(ctx.destination);
    source.onended = finish;
    arm();
    source.start();
  } catch {
    finish();
  }
}

// The device voice reads one sentence. Returns false when this device has no speech engine at all.
function speakSystem(u: Utt, my: number, next: () => void): boolean {
  const s = synth(); if (!s) return false;
  const ut = new SpeechSynthesisUtterance(u.speech); const v = systemVoice(meta.lang);
  if (v) ut.voice = v; ut.lang = v?.lang || meta.lang; ut.rate = listen.rate;
  ut.onend = next;
  // a device that cannot speak (no voice for the language, speech blocked) stops here rather than racing through
  // the book in silence; the neural voice, once downloaded, picks up from this sentence
  ut.onerror = e => { if (my !== token || e.error === "interrupted" || e.error === "canceled") return; listen.playing = false; listen.engine = "none"; waitingForVoice = true; emit(); media(); };
  s.speak(ut);
  return true;
}

async function play(k: number) {
  const my = ++token; stopSound();
  if (k >= list.length) { show(undefined); if (onEnd) { onEnd(); return; } stop(); return; }
  i = k; const u = list[k]; show(u); persistMark(); media();
  const useNeural = neuralReady(meta.lang);
  listen.engine = useNeural ? "neural" : synth() ? "system" : "none"; listen.playing = true; emit();
  media();
  const next = () => {
    if (my !== token || !listen.playing) return;
    const nxt = list[i + 1];
    // Natural cadence pauses: longer breath after headings and paragraph breaks, gentle pause between sentences
    const rawPause = !nxt ? 0 : u.heading ? 480 : nxt.block !== u.block ? 340 : 140;
    const delay = rawPause ? Math.round(rawPause / Math.max(0.75, Math.min(1.5, listen.rate))) : 0;
    if (delay > 0) {
      clearTimeout(pauseTimer);
      pauseTimer = window.setTimeout(() => { if (my === token && listen.playing) void play(i + 1); }, delay);
    } else {
      void play(i + 1);
    }
  };
  // nothing to say (only a note number, say): go straight on
  if (!u.speech) { next(); return; }
  if (useNeural) {
    const chunk = await neuralChunk(k);
    const prefetch = isNativeTts() ? 3 : 2;
    for (let n = 1; n <= prefetch; n++) void neuralChunk(k + n);
    if (my !== token) return;
    if (!chunk) {
      // the voice gave up for good: this sentence is read again by the device voice. One failed sentence is read by
      // the device voice too, rather than skipped.
      if (broken) { void play(k); return; }
      if (!speakSystem(u, my, next)) next();
      return;
    }
    await playChunk(chunk, my, next);
    const prev = ahead.get(k - 1);
    if (prev) { ahead.delete(k - 1); void prev.then(release); }
  } else {
    // the neural voice downloads in the background after the first listen, and takes over when it is ready
    const fetchNeural = () => {
      if (isNativeTts()) {
        if (!isStudioWanted() && nativeTtsProgress().status !== "done") void startNativeTts();
        return;
      }
      const id = neuralFor(meta.lang); if (id && !isWanted(id) && progressOf(id)?.status !== "done") void startModel(id);
    };
    // no speech engine at all (Android's WebView has none): wait for the neural voice, which picks up from this sentence
    if (!speakSystem(u, my, next)) { listen.playing = false; listen.engine = "none"; waitingForVoice = true; emit(); media(); fetchNeural(); return; }
    fetchNeural();
  }
}

function stopSound() {
  clearTimeout(pauseTimer);
  pauseTimer = 0;
  clearTimeout(watchdog);
  watchdog = 0;
  if (audioEl) {
    audioEl.onended = null;
    audioEl.onerror = null;
    try { audioEl.pause(); } catch { /* ignore */ }
  }
  if (source) { source.onended = null; try { source.stop(); } catch { /* already over */ } source = null; }
  synth()?.cancel();
}

// Where reading begins: the top of the chapter when the reader is at the top (or asks for block 0), otherwise the
// first sentence at or after the block on screen. A block past the end falls back to the start, never to the middle.
export function startIndex(full: Utt[], block: number, scrollY: number): number {
  if (block <= 0 || scrollY < 40) return 0;
  const k = full.findIndex(u => u.block >= block);
  return k < 0 ? 0 : k;
}

// Start reading in an element from a block. If the reader was listening to this section before
// and returns after being away, automatically rewind ~10 seconds so they reconnect seamlessly.
// m.lang is the language of the text on screen: the target language while a chapter is translated.
export async function start(el: HTMLElement, block: number, m: Meta, onSectionEnd: (() => void) | null): Promise<void> {
  meta = m; onEnd = onSectionEnd; clearAhead();
  failures = 0; broken = false;
  const my = ++token; stopSound();
  const full = utterances(el, 0, m.lang);
  const y = typeof window !== "undefined" ? window.scrollY : 0;
  let startIdx = startIndex(full, block, y);

  let rewound = false;
  if (m.bookId && m.section !== undefined && full.length) {
    const saved = loadListenMark(m.bookId);
    if (saved && saved.section === m.section && Math.abs(saved.block - block) <= 2) {
      const candidate = Math.min(saved.sentence, full.length - 1);
      // the mark counts only if it still points at the same block (a translated chapter splits sentences differently)
      if (full[candidate]?.block === saved.block) {
        const awayMs = Date.now() - saved.updatedAt;
        const r = computeSmartRewind(full, candidate, listen.rate, awayMs);
        startIdx = r.index;
        rewound = r.rewound;
      }
    }
  }

  list = full;
  listen.on = true;
  emit();
  // on the phone the Studio voice must know whether it is installed before the engine is chosen
  if (isNativeTts() && nativeTtsProgress().status !== "done") {
    try { await initNativeTts(); } catch { /* the device voice reads instead */ }
    if (my !== token) return;
    if (nativeTtsProgress().status === "done") warmed.add("studio");
  }
  if (rewound) toast(t("listen.rewound"));
  if (neuralReady(m.lang)) {
    if (isNativeTts()) void warmNativeTts().catch(noteFailure);
    else void voiceWorker.call("warm", [base(m.lang)]).catch(noteFailure);
  }
  void play(startIdx);
}

export function continueIn(el: HTMLElement, m: Meta, onSectionEnd: (() => void) | null) {
  if (!listen.on) return;
  meta = m; onEnd = onSectionEnd; clearAhead();
  failures = 0; broken = false;
  list = utterances(el, 0, m.lang);
  void play(0);
}

export function pause() {
  token++;
  stopSound();
  pausedAt = Date.now();
  listen.playing = false;
  waitingForVoice = false;
  persistMark();
  emit();
  media();
}

export function resume() {
  if (!listen.on) return;
  if (pausedAt > 0 && list.length) {
    const r = computeSmartRewind(list, i, listen.rate, Date.now() - pausedAt);
    pausedAt = 0;
    if (r.rewound) toast(t("listen.rewound"));
    void play(r.index);
    return;
  }
  void play(i);
}

export function toggle() { if (listen.playing) pause(); else resume(); }
export function skip(n: number) { if (listen.on) void play(Math.max(0, Math.min(list.length - 1, i + n))); }
export function skipSeconds(delta: number) {
  if (!listen.on || !list.length) return;
  void play(skipBySeconds(list, i, listen.rate, delta));
}
export function setRate(r: number) { listen.rate = r; localStorage.setItem("vicaria.rate", String(r)); clearAhead(); if (listen.playing) void play(i); else emit(); }
export function setVoice(id: string) { listen.voice = id; setStudioVoice(id); clearAhead(); if (listen.playing && listen.engine === "neural") void play(i); else emit(); }
export function stop() {
  persistMark();
  waitingForVoice = false;
  pausedAt = 0;
  token++;
  stopSound();
  clearAhead();
  { const c = activeChunk; activeChunk = null; release(c); }
  show(undefined);
  list = [];
  listen.on = false;
  listen.playing = false;
  listen.engine = "none";
  onEnd = null;
  emit();
  media();
}

function media() {
  const am = androidMedia();
  if (am) {
    if (!listen.on) am.stop();
    else am.update(meta.title || "Vicaria", meta.chapter || meta.author || "", listen.playing);
  }
  const ms = (navigator as Navigator & { mediaSession?: MediaSession }).mediaSession; if (!ms || typeof MediaMetadata === "undefined") return;
  if (!listen.on) { ms.metadata = null; ms.playbackState = "none"; return; }
  ms.metadata = new MediaMetadata({ title: meta.chapter || meta.title, artist: meta.author, album: meta.title, artwork: meta.cover ? [{ src: meta.cover }] : [] });
  ms.playbackState = listen.playing ? "playing" : "paused";
  const set = (a: MediaSessionAction, f: () => void) => { try { ms.setActionHandler(a, f); } catch { /* not supported here */ } };
  set("play", resume);
  set("pause", pause);
  set("stop", stop);
  set("seekbackward", () => skipSeconds(-10));
  set("seekforward", () => skipSeconds(15));
  set("previoustrack", () => skip(-1));
  set("nexttrack", () => skip(1));
}
