// Reading aloud with lock-screen continuity and smart 10-second rewind resume.
// Uses an HTML <audio> element fed by fast in-memory WAV blobs so iOS, iPadOS, Android, macOS,
// and Linux keep reading through screen lock with native MediaSession controls. On Android, also
// drives MediaPlaybackService (foreground service + wake lock + lock-screen notification).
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
} from "../models/native-tts";
import { toast } from "./state";
import { t } from "../core/i18n";

export interface Utt { block: number; text: string; nodes: { node: Text; at: number }[]; start: number; end: number; heading?: boolean }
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
      void warmNativeTts().catch(() => { broken = true; });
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
      void voiceWorker.call("warm", [l]).catch(() => { broken = true; });
      // the neural voice is ready: it takes over now, from the start of the sentence being read
      if (listen.on && base(meta.lang) === l && (listen.engine !== "neural") && (listen.playing || waitingForVoice)) { waitingForVoice = false; void play(i); }
    }
    emit();
  });
}

// the readable text of each block from a starting block, skipping note numbers, split into sentences
export function utterances(el: HTMLElement, fromBlock: number, lang: string): Utt[] {
  const out: Utt[] = [];
  for (const b of el.querySelectorAll<HTMLElement>("[data-b]")) {
    const block = +b.dataset.b!; if (block < fromBlock || b.parentElement?.closest("[data-b]")) continue;
    const nodes: { node: Text; at: number }[] = []; let text = "";
    const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
      const p = n.parentElement; if (p?.closest("a.nref, sup.nref, .katex-mathml, script, style, rt")) continue;
      nodes.push({ node: n, at: text.length }); text += n.data;
    }
    const heading = /^H[1-6]$/.test(b.tagName);
    for (const s of sentences(text, lang)) out.push({ block, text: s.text, nodes, start: s.start, end: s.end, heading });
  }
  return out;
}
function rangeOf(u: Utt): Range | null {
  const at = (off: number): [Text, number] | null => { for (let idx = u.nodes.length - 1; idx >= 0; idx--) if (u.nodes[idx].at <= off) return [u.nodes[idx].node, Math.min(off - u.nodes[idx].at, u.nodes[idx].node.length)]; return null; };
  const a = at(u.start), z = at(u.end); if (!a || !z) return null;
  const r = document.createRange(); r.setStart(a[0], a[1]); r.setEnd(z[0], z[1]); return r;
}

const base = (lang: string) => lang.toLowerCase().slice(0, 2);
export const neuralFor = (lang: string) => isNativeTts() ? "studio" : (VOICES[base(lang)] ? `voice-${base(lang)}` : null);
const neuralReady = (lang: string) => {
  if (broken) return false;
  if (isNativeTts()) return nativeTtsProgress().status === "done";
  const id = neuralFor(lang);
  return !!id && progressOf(id)?.status === "done";
};
const synth = () => (typeof speechSynthesis !== "undefined" ? speechSynthesis : null);
function systemVoice(lang: string): SpeechSynthesisVoice | null { const s = synth(); return s ? rankVoices(s.getVoices(), lang)[0] ?? null : null; }

let list: Utt[] = [], i = 0, meta: Meta = { title: "", author: "", chapter: "", lang: "en" };
let onEnd: (() => void) | null = null, token = 0, userScrolled = 0, pausedAt = 0, pauseTimer = 0;
let audioEl: HTMLAudioElement | null = null, activeUrl: string | null = null;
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

function clearAhead() {
  for (const p of ahead.values()) {
    void p.then(c => { if (c?.url) URL.revokeObjectURL(c.url); });
  }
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
    const req = isNativeTts()
      ? speakNativeTts(u.text, base(meta.lang), listen.rate, listen.voice)
      : voiceWorker.call<{ pcm: Float32Array; sampleRate: number }>("speak", [base(meta.lang), u.text, listen.rate]);
    p = req.then(r => {
      if (!r.pcm.length) return null;
      const url = typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
        ? URL.createObjectURL(encodeWav(r.pcm, r.sampleRate))
        : undefined;
      return { pcm: r.pcm, sampleRate: r.sampleRate, url };
    }).catch(() => { broken = true; return null; });
    ahead.set(k, p);
  }
  return p;
}

async function playChunk(chunk: PcmChunk, my: number, onDone: () => void) {
  if (chunk.url) {
    try {
      const el = getAudio();
      el.onended = null;
      el.onerror = null;
      if (activeUrl && activeUrl !== chunk.url) URL.revokeObjectURL(activeUrl);
      activeUrl = chunk.url;
      el.src = chunk.url;
      el.onended = () => { if (my === token) onDone(); };
      el.onerror = () => { if (my === token) onDone(); };
      await el.play();
      return;
    } catch {
      // Fallback to WebAudio if <audio> playback is blocked or unavailable in this environment
    }
  }
  ctx ??= new AudioContext();
  if (ctx.state === "suspended") await ctx.resume();
  const b = ctx.createBuffer(1, chunk.pcm.length, chunk.sampleRate);
  b.copyToChannel(chunk.pcm as Float32Array<ArrayBuffer>, 0);
  source = ctx.createBufferSource();
  source.buffer = b;
  source.connect(ctx.destination);
  source.onended = () => { if (my === token) onDone(); };
  source.start();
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
  if (useNeural) {
    const chunk = await neuralChunk(k);
    const prefetch = isNativeTts() ? 3 : 2;
    for (let n = 1; n <= prefetch; n++) void neuralChunk(k + n);
    if (my !== token) return;
    if (!chunk) { if (broken) void play(k); else next(); return; }
    await playChunk(chunk, my, next);
    const prev = ahead.get(k - 1);
    if (prev) {
      ahead.delete(k - 1);
      void prev.then(c => { if (c?.url && c.url !== activeUrl) URL.revokeObjectURL(c.url); });
    }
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
    const s = synth(); if (!s) { listen.playing = false; listen.engine = "none"; waitingForVoice = true; emit(); media(); fetchNeural(); return; }
    const ut = new SpeechSynthesisUtterance(u.text); const v = systemVoice(meta.lang);
    if (v) ut.voice = v; ut.lang = v?.lang || meta.lang; ut.rate = listen.rate;
    ut.onend = next;
    // a device that cannot speak (no voice for the language, speech blocked) stops here rather than racing through
    // the book in silence; the neural voice, once downloaded, picks up from this sentence
    ut.onerror = e => { if (my !== token || e.error === "interrupted" || e.error === "canceled") return; listen.playing = false; listen.engine = "none"; waitingForVoice = true; emit(); media(); };
    s.speak(ut);
    fetchNeural();
  }
}

function stopSound() {
  clearTimeout(pauseTimer);
  pauseTimer = 0;
  if (audioEl) {
    audioEl.onended = null;
    audioEl.onerror = null;
    try { audioEl.pause(); } catch { /* ignore */ }
  }
  if (source) { source.onended = null; try { source.stop(); } catch { /* already over */ } source = null; }
  synth()?.cancel();
}

// Start reading in an element from a block. If the reader was listening to this section before
// and returns after being away, automatically rewind ~10 seconds so they reconnect seamlessly.
export function start(el: HTMLElement, block: number, m: Meta, onSectionEnd: (() => void) | null) {
  meta = m; onEnd = onSectionEnd; clearAhead();
  const full = utterances(el, 0, m.lang);
  let startIdx = full.findIndex(u => u.block >= block);
  if (startIdx < 0) startIdx = 0;

  let rewound = false;
  if (m.bookId && m.section !== undefined) {
    const saved = loadListenMark(m.bookId);
    if (saved && saved.section === m.section && Math.abs(saved.block - block) <= 2) {
      const candidate = Math.min(saved.sentence, full.length - 1);
      const awayMs = Date.now() - saved.updatedAt;
      const r = computeSmartRewind(full, candidate, listen.rate, awayMs);
      startIdx = r.index;
      rewound = r.rewound;
    }
  }

  list = full;
  listen.on = true;
  if (rewound) toast(t("listen.rewound"));
  if (neuralReady(m.lang)) {
    if (isNativeTts()) void warmNativeTts().catch(() => {});
    else void voiceWorker.call("warm", [base(m.lang)]).catch(() => {});
  }
  void play(startIdx);
}

export function continueIn(el: HTMLElement, m: Meta, onSectionEnd: (() => void) | null) {
  if (!listen.on) return;
  meta = m; onEnd = onSectionEnd; clearAhead();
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
  if (activeUrl) { URL.revokeObjectURL(activeUrl); activeUrl = null; }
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
