// Reading aloud with lock-screen continuity and smart 10-second rewind resume.
// Uses an HTML <audio> element fed by fast in-memory WAV blobs so iOS, iPadOS, Android, macOS,
// and Linux keep reading through screen lock with native MediaSession controls. On Android, also
// drives MediaPlaybackService (foreground service + wake lock + lock-screen notification).
import "../core/i18n-more";
import { normalizeForSpeech, tidyPunctuation } from "../core/tts-normalize";
import { sentences, rankVoices, speechLang } from "../core/speech";
import { encodeWav } from "../core/wav";
import { claimSound } from "../core/one-sound";
import { saveListenMark, loadListenMark, computeSmartRewind, skipBySeconds, type ListenMark } from "../core/listen-state";
import { client } from "../workers/rpc";
import { progressOf, startModel, isWanted, onProgress, checkModels, metered } from "../models/client";
import { studioLang } from "../models/supertonic-text";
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
  supportsNativeLang,
} from "../models/native-tts";
import { toast } from "./state";
import { t } from "../core/i18n";

export interface Utt { block: number; text: string; speech: string; nodes: { node: Text; at: number }[]; start: number; end: number; heading?: boolean; cont?: boolean }
// waiting: sound was asked for and none is heard yet (the voice is loading or writing its first sentence)
export interface ListenState { on: boolean; playing: boolean; waiting: boolean; engine: "system" | "neural" | "none"; rate: number; block: number; voice: string }
type Meta = { bookId?: string; section?: number; title: string; author: string; chapter: string; lang: string; cover?: string };
interface NativeMediaBridge { update(title: string, chapter: string, playing: boolean): void; stop(): void }
type PcmChunk = { pcm: Float32Array; sampleRate: number; url?: string };

const voiceWorker = client(() => new Worker(new URL("../workers/voice.worker.ts", import.meta.url), { type: "module" }));
const subs = new Set<() => void>();
export const listen: ListenState = { on: false, playing: false, waiting: false, engine: "none", rate: +(localStorage.getItem("vicaria.rate") || 1), block: 0, voice: getStudioVoice() };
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
let askedForVoice = false;
// Pressing Listen used to show a pause button and then about 3 s of nothing while the voice loaded. When no sound
// starts within half a second of being asked for, the bar says the voice is being prepared, until it is heard.
let waitTimer = 0;
function expectSound(my: number) { clearTimeout(waitTimer); waitTimer = window.setTimeout(() => { if (my === token && listen.on && !waitingForVoice) { listen.waiting = true; emit(); } }, 500); }
function settle() { clearTimeout(waitTimer); waitTimer = 0; if (listen.waiting) { listen.waiting = false; emit(); } }

// The Studio voice has just arrived. With nothing being read (a device with no voice of its own) it starts at once,
// from this sentence. While the device voice reads, it finishes its sentence and the Studio voice writes the next ones
// meanwhile, taking over at the next sentence: cutting in mid-sentence meant a pause of 1 to 1.8 s while the first
// sentence was written, and no lead for the long sentences right after (a second pause on a page without threads).
function takeOver() {
  if (!listen.on || listen.engine === "neural" || !neuralFor(meta.lang)) return;
  if (waitingForVoice) { waitingForVoice = false; void play(i); return; }
  if (listen.playing) for (let n = 1; n <= 3; n++) void neuralChunk(i + n);
}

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
      takeOver();
    }
    emit();
  });
} else {
  void checkModels();
  onProgress(() => {
    if (progressOf("voice")?.status === "done" && !warmed.has("studio")) {
      warmed.add("studio");
      void voiceWorker.call("warm", []).catch(noteFailure);
      takeOver();
    }
    emit();
  });
}

// What the voice says for a piece of text: stray note numbers like [1] or [20], raw URLs, arrows, and runs of spaces
// are dropped so the voice reads clean prose. The on-screen text, and so every highlight range, is left as it is.
const NOTE_MARK = /\[\s*\d{1,3}(?:\s*[,\u2013-]\s*\d{1,3})*\s*\]/g;
export function speechText(text: string): string {
  return tidyPunctuation(text
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[↗→←]/g, " ")
    .replace(NOTE_MARK, " ")
    .replace(/\[\d{1,2}:\d{2}(?::\d{2})?\]/g, " ")
    .replace(/\s*\|\s*/g, ", ")
    // a sentence glued to the last in the source ("pandering.The audience"): the voice gets the space
    .replace(/(\p{Ll}{2}[.!?])(\p{Lu}\p{Ll})/gu, "$1 $2"));
}

// a saved article's source line ("waitbutwhy.com · Open original"): the old pattern forbade dots, so every domain
// slipped through and was read aloud
const SKIP_SPEECH_BLOCK = /^(?:https?:\/\/\S+|[^\n]{1,80}?\s*·\s*Open original\s*↗?)$/i;

// a saved post's "▶ Video · 2:30" link to a video the EPUB cannot hold: shown, never read aloud
const VIDEO_LINK = /^▶ (?:Video|GIF)(?: · [\d:]+)?$/;
const LINE_BREAK = /^(?:BR|P|DIV|H[1-6]|LI|UL|OL|BLOCKQUOTE|ASIDE|FIGURE|FIGCAPTION|SECTION|ARTICLE|TABLE|TR|TD|TH|PRE|DT|DD|HR)$/;
const BLOCK_SEL = "p, div, h1, h2, h3, h4, h5, h6, li, blockquote, aside, figure, figcaption, section, article, td, th, pre, dt, dd";

// the readable text of each block from a starting block, skipping note numbers and raw URL source lines, split into sentences
// "By" in the languages the app speaks: an essay opens the way an audiobook does, "Title. By Author."
const BY: Record<string, string> = { en: "By", es: "Por", fr: "Par", de: "Von", it: "Di", pt: "Por" };
export function utterances(el: HTMLElement, fromBlock: number, lang: string, author = ""): Utt[] {
  const out: Utt[] = [];
  const byline = author.trim().toLowerCase();
  for (const b of el.querySelectorAll<HTMLElement>("[data-b]")) {
    const block = +b.dataset.b!; if (block < fromBlock || b.parentElement?.closest("[data-b]")) continue;
    // the voice reads what the screen shows: a footnote's text waits, hidden, in its aside until the number is tapped
    if (b.classList?.contains("src") || b.closest("[hidden]")) continue;
    const nodes: { node: Text; at: number }[] = []; let text = "";
    // a <br>, or a block inside the block (an inline subheading, a sidenote), adds no character of its own: without
    // a line break here "like.<br>The test" was read as "like.The test" and a subheading ran into its paragraph.
    // The break sits between two nodes, so every offset still maps to the node it came from.
    const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let brk = false, inBlock: Element | null = null;
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === 1) { if (LINE_BREAK.test((n as Element).tagName)) brk = true; continue; }
      const t = n as Text, p = t.parentElement; if (p?.closest("a.nref, sup.nref, .katex-mathml, script, style, rt") || VIDEO_LINK.test(t.data.trim())) continue;
      const blk = p?.closest(BLOCK_SEL) ?? null;
      if (blk !== inBlock) { if (inBlock) brk = true; inBlock = blk; }
      if (brk && text && !/\s$/.test(text)) text += "\n";
      brk = false;
      nodes.push({ node: t, at: text.length }); text += t.data;
    }
    if (SKIP_SPEECH_BLOCK.test(text.trim())) continue;
    // the author's name on its own line right under the title is the byline: said as "By ..." with a heading's pause
    if (byline && out.length && out.length <= 2 && out[out.length - 1].heading && text.trim().toLowerCase() === byline) {
      const t0 = text.indexOf(text.trim());
      out.push({ block, text: text.trim(), speech: `${BY[lang.slice(0, 2).toLowerCase()] ?? BY.en} ${text.trim()}.`, nodes, start: t0, end: t0 + text.trim().length, heading: true });
      continue;
    }
    const heading = /^H[1-6]$/.test(b.tagName);
    // note numbers become spaces of the same length before the split: "about it.[2] Faced" was cut at "it.[" and
    // read as "about it," and "two, Faced"; same length, so every offset still points at the screen text
    // A line break ends a sentence only when the line ends in punctuation or the next starts with a capital: a speech
    // transcript with hard breaks inside sentences ("compensation arrangements<br>in the sales function") was read
    // as two sentences. Same length, so offsets hold.
    const view = text.replace(NOTE_MARK, m => " ".repeat(m.length)).replace(/([^.!?:;…"”’)\s])([ \t]*)\n(?=[ \t]*\p{Ll})/gu, "$1$2 ");
    for (const s of sentences(view, lang)) {
      const spoken = speechText(s.text);
      if (!spoken || !/[\p{L}\p{N}]/u.test(spoken)) continue;
      out.push({ block, text: text.slice(s.start, s.end), speech: spoken, nodes, start: s.start, end: s.end, heading, cont: s.cont });
    }
  }
  return out;
}
// the on-screen range of part of a sentence (offsets inside u.text): read along marks single words with it
export function rangeOfPart(u: Utt, a: number, b: number): Range | null {
  const at = (off: number): [Text, number] | null => { for (let idx = u.nodes.length - 1; idx >= 0; idx--) if (u.nodes[idx].at <= off) return [u.nodes[idx].node, Math.min(off - u.nodes[idx].at, u.nodes[idx].node.length)]; return null; };
  const x = at(u.start + a), y = at(u.start + b); if (!x || !y) return null;
  const r = document.createRange(); r.setStart(x[0], x[1]); r.setEnd(y[0], y[1]); return r;
}
function rangeOf(u: Utt): Range | null {
  const at = (off: number): [Text, number] | null => { for (let idx = u.nodes.length - 1; idx >= 0; idx--) if (u.nodes[idx].at <= off) return [u.nodes[idx].node, Math.min(off - u.nodes[idx].at, u.nodes[idx].node.length)]; return null; };
  const a = at(u.start), z = at(u.end); if (!a || !z) return null;
  const r = document.createRange(); r.setStart(a[0], a[1]); r.setEnd(z[0], z[1]); return r;
}

const base = (lang: string) => lang.toLowerCase().slice(0, 2);
// The Studio voice (Supertonic 3): the desktop and Android apps run it natively, a browser in the voice worker
export const neuralFor = (lang: string) => isNativeTts() ? (supportsNativeLang(lang) ? "studio" : null) : (studioLang(lang) ? "voice" : null);
export const studioDone = () => isNativeTts() ? nativeTtsProgress().status === "done" : progressOf("voice")?.status === "done";
const neuralReady = (lang: string) => !broken && !!neuralFor(lang) && studioDone();
const speakStudio = (text: string, lang: string, rate: number, voice: string) => isNativeTts()
  ? speakNativeTts(text, lang, rate, voice)
  : voiceWorker.call<{ pcm: Float32Array; sampleRate: number }>("speak", [lang, normalizeForSpeech(text, lang), rate, voice]);
const synth = () => (typeof speechSynthesis !== "undefined" ? speechSynthesis : null);
const SYS_VOICE_KEY = "vicaria.sys.voice";
let preferredSysVoice = (() => { try { return localStorage.getItem(SYS_VOICE_KEY) || ""; } catch { return ""; } })();
export function getSystemVoiceName(): string { return preferredSysVoice; }
export function setSystemVoiceName(name: string) {
  preferredSysVoice = name;
  try { if (name) localStorage.setItem(SYS_VOICE_KEY, name); else localStorage.removeItem(SYS_VOICE_KEY); } catch { /* ignore */ }
  if (listen.playing && listen.engine === "system") void play(i); else emit();
}
export function listSystemVoices(lang: string): SpeechSynthesisVoice[] {
  const s = synth(); if (!s) return [];
  return rankVoices(s.getVoices(), lang).slice(0, 12);
}
function systemVoice(lang: string): SpeechSynthesisVoice | null {
  const s = synth(); if (!s) return null;
  const ranked = rankVoices(s.getVoices(), lang);
  if (preferredSysVoice) {
    const picked = ranked.find(v => v.name === preferredSysVoice) || s.getVoices().find(v => v.name === preferredSysVoice);
    if (picked) return picked;
  }
  return ranked[0] ?? null;
}

const PREVIEW_SAMPLE: Record<string, string> = {
  es: "Los mejores libros te acompañan mucho después de la última página.",
  fr: "Les meilleurs livres vous accompagnent bien après la dernière page.",
  de: "Die besten Bücher begleiten dich lange nach der letzten Seite.",
  pt: "Os melhores livros ficam com você muito depois da última página.",
  it: "I migliori libri restano con te molto dopo l'ultima pagina.",
};
let previewToken = 0;
let previewEl: HTMLAudioElement | null = null;
let previewUrl: string | null = null;
let previewSource: AudioBufferSourceNode | null = null;
let previewSpeaking = false; // a system voice sample: only then may stopping the preview silence the speech engine

export function stopPreview() {
  previewToken++;
  if (previewEl) { try { previewEl.pause(); previewEl.src = ""; } catch { /* ignore */ } }
  if (previewUrl) { try { URL.revokeObjectURL(previewUrl); } catch { /* ignore */ } previewUrl = null; }
  if (previewSource) { try { previewSource.stop(); } catch { /* ignore */ } previewSource = null; }
  if (previewSpeaking) { previewSpeaking = false; try { synth()?.cancel(); } catch { /* ignore */ } }
}

// Hear a short sample of any Studio or system voice before selecting it, without losing the current reading position.
export async function previewVoice(voiceId: string, lang = "en", mode: "studio" | "system" = studioDone() ? "studio" : "system"): Promise<void> {
  if (listen.playing) pause();
  stopPreview();
  const my = ++previewToken;
  const code = base(lang || "en");
  const sample = PREVIEW_SAMPLE[code] || "The best books stay with you long after the last page.";
  if (mode === "studio" && studioDone()) {
    try {
      const r = await speakStudio(sample, code, 1, voiceId);
      if (my !== previewToken || !r?.pcm?.length) return;
      const url = typeof URL !== "undefined" && typeof Blob !== "undefined"
        ? URL.createObjectURL(new Blob([encodeWav(r.pcm, r.sampleRate)], { type: "audio/wav" }))
        : "";
      if (url && typeof Audio !== "undefined") {
        previewUrl = url;
        previewEl ??= new Audio();
        previewEl.src = url;
        await new Promise<void>(resolve => {
          const done = () => {
            if (previewUrl === url) { try { URL.revokeObjectURL(url); } catch { /* ignore */ } previewUrl = null; }
            resolve();
          };
          previewEl!.onended = done;
          previewEl!.onerror = done;
          previewEl!.play().catch(done);
        });
        return;
      }
      ctx ??= new AudioContext();
      if (ctx.state === "suspended") await ctx.resume();
      if (my !== previewToken) return;
      const b = ctx.createBuffer(1, r.pcm.length, r.sampleRate);
      b.copyToChannel(r.pcm as Float32Array<ArrayBuffer>, 0);
      previewSource = ctx.createBufferSource();
      previewSource.buffer = b;
      previewSource.connect(ctx.destination);
      await new Promise<void>(resolve => {
        previewSource!.onended = () => resolve();
        previewSource!.start();
      });
    } catch { /* ignore preview errors */ }
    return;
  }
  const s = synth(); if (!s) return;
  await new Promise<void>(resolve => {
    const ut = new SpeechSynthesisUtterance(sample);
    const v = s.getVoices().find(x => x.name === voiceId) || systemVoice(lang);
    if (v) ut.voice = v;
    ut.lang = v?.lang || speechLang(lang || "en");
    ut.onend = () => resolve();
    ut.onerror = () => resolve();
    previewSpeaking = true;
    try { s.speak(ut); } catch { resolve(); }
  });
  previewSpeaking = false;
}

let list: Utt[] = [], i = 0, meta: Meta = { title: "", author: "", chapter: "", lang: "en" };
let sentenceAt = 0; // when the sentence being read was started

// How far the voice is into what it reads (the chapter, or the essay) and the time left at this speed: a listener
// on a walk wants to know whether the chapter ends before they get home (Audible and Apple Books show it).
// 158 words a minute at 1.0x is the measured pace of the voices (eval/ears/narration.py pace).
export function listenProgress(): { fraction: number; minutesLeft: number } | null {
  if (!listen.on || !list.length) return null;
  const words = (u: Utt) => u.speech.split(/\s+/).length;
  let done = 0, total = 0;
  list.forEach((u, k) => { const w = words(u); total += w; if (k < i) done += w; });
  return { fraction: total ? done / total : 0, minutesLeft: Math.max(0, Math.round((total - done) / (158 * Math.max(0.5, listen.rate)))) };
}

// "Save that" while listening (after Snipd, whose most loved feature is saving what was just heard): the sentence
// just heard, or the one before when the current one began under 1.5 s ago (a listener reacts after hearing it).
// A sentence read in pieces is saved whole.
export function heardRange(now = Date.now()): Range | null {
  if (!listen.on || !list.length) return null;
  const k = Math.min(list.length - 1, now - sentenceAt < 1500 && i > 0 ? i - 1 : i);
  let a = k, z = k;
  while (a > 0 && list[a - 1].cont && list[a - 1].block === list[k].block) a--;
  while (list[z].cont && z + 1 < list.length) z++;
  const r1 = rangeOf(list[a]), r2 = rangeOf(list[z]); if (!r1 || !r2) return null;
  const r = document.createRange(); r.setStart(r1.startContainer, r1.startOffset); r.setEnd(r2.endContainer, r2.endOffset);
  return r;
}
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
function bindListenMediaActions() {
  if (typeof window === "undefined") return;
  (window as unknown as { __vicMediaAction?: (cmd: string) => void }).__vicMediaAction = (cmd: string) => {
    if (cmd === "pause") pause();
    else if (cmd === "play") resume();
    else if (cmd === "toggle") toggle();
    else if (cmd === "back") skipSeconds(-10);
    else if (cmd === "fwd" || cmd === "forward") skipSeconds(15);
    else if (cmd === "stop") stop();
  };
}
bindListenMediaActions();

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
  listen.block = u.block;
  // read on after the reader left the book: there is no page to mark or scroll, and the screen shown is another
  if (r.startContainer?.isConnected === false) return;
  if (H && reg) reg.set("vic-speaking", new H(r));
  const box = r.getBoundingClientRect();
  const bar = document.querySelector(".listenbar")?.getBoundingClientRect().height ?? 60;
  if (Date.now() - userScrolled > 4000 && (box.top < 70 || box.bottom > innerHeight - bar - 30)) scrollBy({ top: box.top - innerHeight * 0.35, behavior: "smooth" });
}

// the Studio voice's clips are trimmed to the voice, so the pause the text calls for is added here; a device voice
// keeps some silence of its own
function breathMsFor(k: number, trimmed: boolean): number {
  const u = list[k], nxt = list[k + 1];
  if (!u || !nxt) return 0;
  const raw = trimmed
    ? (u.heading ? 850 : nxt.block !== u.block ? 880 : u.cont ? 120 : 440)
    : (u.heading ? 440 : nxt.block !== u.block ? 320 : 120);
  return raw ? Math.round(raw / Math.max(0.75, Math.min(1.5, listen.rate))) : 0;
}

function neuralChunk(k: number): Promise<PcmChunk | null> {
  let p = ahead.get(k);
  if (!p) {
    const u = list[k]; if (!u) return Promise.resolve(null);
    if (!u.speech) return Promise.resolve(null);
    const lang = base(meta.lang), rate = listen.rate, voice = listen.voice;
    const run = () => speakStudio(u.speech, lang, rate, voice);
    const tailMs = breathMsFor(k, true);
    // a transient error gets one more try before it counts as a failure
    p = run().catch(() => run()).then(r => {
      if (!r.pcm.length) return null;
      noteSuccess();
      const url = typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
        ? URL.createObjectURL(encodeWav(r.pcm, r.sampleRate, tailMs))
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
      if (my === token) settle();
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
    if (my === token) settle();
  } catch {
    finish();
  }
}

// The device voice reads one sentence. Returns false when this device has no speech engine at all.
function speakSystem(u: Utt, my: number, next: () => void): boolean {
  const s = synth(); if (!s) return false;
  const ut = new SpeechSynthesisUtterance(u.speech); const v = systemVoice(meta.lang);
  if (v) ut.voice = v; ut.lang = v?.lang || speechLang(meta.lang); ut.rate = listen.rate;
  ut.onend = next;
  ut.onstart = () => { if (my === token) settle(); };
  // a device that cannot speak (no voice for the language, speech blocked) stops here rather than racing through
  // the book in silence; the neural voice, once downloaded, picks up from this sentence
  ut.onerror = e => { if (my !== token || e.error === "interrupted" || e.error === "canceled") return; listen.playing = false; listen.engine = "none"; waitingForVoice = true; settle(); emit(); media(); };
  s.speak(ut);
  return true;
}

async function play(k: number) {
  const my = ++token; stopSound(); expectSound(my);
  if (k >= list.length) { show(undefined); if (onEnd) { onEnd(); return; } stop(); return; }
  i = k; sentenceAt = Date.now(); const u = list[k]; show(u); persistMark(); media();
  const useNeural = neuralReady(meta.lang);
  let neuralTrimmed = useNeural; // false again if this sentence falls back to the device voice
  listen.engine = useNeural ? "neural" : synth() ? "system" : "none"; listen.playing = true; emit();
  claimSound("listen", () => { if (listen.playing) pause(); });
  media();
  const next = (bakedBreath = false) => {
    if (my !== token || !listen.playing) return;
    // When neural <audio> already baked the natural audiobook breath silence into the WAV tail,
    // advance straight into the next prefetched chunk with zero paused gap so iOS/Android lock screens stay continuous.
    const delay = bakedBreath ? 0 : breathMsFor(i, neuralTrimmed);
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
    const prefetch = 3;
    for (let n = 1; n <= prefetch; n++) void neuralChunk(k + n);
    if (my !== token) return;
    if (!chunk) {
      // the voice gave up for good: this sentence is read again by the device voice. One failed sentence is read by
      // the device voice too, rather than skipped.
      if (broken) { void play(k); return; }
      neuralTrimmed = false;
      if (!speakSystem(u, my, () => next(false))) next(false);
      return;
    }
    await playChunk(chunk, my, () => next(!!chunk.url));
    const prev = ahead.get(k - 1);
    if (prev) { ahead.delete(k - 1); void prev.then(release); }
  } else {
    // the neural voice downloads in the background after the first listen, and takes over when it is ready. It is
    // asked for once per Listen: a download the reader paused, or one that failed, is not restarted at every sentence
    const fetchNeural = () => {
      if (askedForVoice) return;
      askedForVoice = true;
      if (isNativeTts()) {
        // also a download cut off earlier (the app killed, the connection lost): the phone has no other voice. On
        // mobile data the 107 MB voice is not fetched unasked: the bar shows its size and a Download button
        if (nativeTtsProgress().status !== "done" && !metered()) void startNativeTts();
        return;
      }
      const id = neuralFor(meta.lang); if (id && !isWanted(id) && progressOf(id)?.status !== "done") void startModel(id);
    };
    // no speech engine at all (Android's WebView has none): wait for the neural voice, which picks up from this sentence
    if (!speakSystem(u, my, next)) { listen.playing = false; listen.engine = "none"; waitingForVoice = true; settle(); emit(); media(); fetchNeural(); return; }
    fetchNeural();
  }
}

function stopSound() {
  clearTimeout(waitTimer); waitTimer = 0; listen.waiting = false;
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
export function startIndex(full: { block: number }[], block: number, scrollY: number): number {
  if (block <= 0 || scrollY < 40) return 0;
  const k = full.findIndex(u => u.block >= block);
  return k < 0 ? 0 : k;
}

function visibleBlocks(el: HTMLElement): [number, number] | undefined {
  if (typeof innerHeight !== "number") return undefined;
  const seen = [...el.querySelectorAll<HTMLElement>("[data-b]")].filter(x => { const r = x.getBoundingClientRect(); return r.bottom > 80 && r.top < innerHeight; }).map(x => +x.dataset.b!);
  return seen.length ? [seen[0], seen[seen.length - 1]] : undefined;
}

export function resolveResumeIndex(
  full: { block: number; text: string }[],
  block: number,
  scrollY: number,
  saved: ListenMark | null,
  section: number | undefined,
  rate: number,
  now = Date.now(),
  visible?: [number, number],
): { index: number; rewound: boolean } {
  const baseIdx = startIndex(full, block, scrollY);
  if (!saved || section === undefined || saved.section !== section || !full.length) {
    return { index: baseIdx, rewound: false };
  }
  // Resume from the saved listening position when reopening at the top of the chapter or when the saved sentence is
  // still on screen; a reader who scrolled it out of view chose to start where they are looking.
  const atTop = block <= 0 || scrollY < 40;
  const nearSaved = visible ? saved.block >= visible[0] && saved.block <= visible[1] : Math.abs(saved.block - block) <= 8;
  if ((atTop && (saved.sentence > 0 || saved.block > 0)) || nearSaved) {
    let candidate = Math.min(Math.max(0, saved.sentence), full.length - 1);
    if (full[candidate]?.block !== saved.block) {
      const byBlock = full.findIndex(u => u.block >= saved.block);
      if (byBlock >= 0) candidate = byBlock;
      else return { index: baseIdx, rewound: false };
    }
    const awayMs = Math.max(0, now - saved.updatedAt);
    return computeSmartRewind(full, candidate, rate, awayMs);
  }
  return { index: baseIdx, rewound: false };
}

// Start reading in an element from a block. If the reader was listening to this section before
// and returns after being away, automatically rewind ~10 seconds so they reconnect seamlessly.
// m.lang is the language of the text on screen: the target language while a chapter is translated.
export async function start(el: HTMLElement, block: number, m: Meta, onSectionEnd: (() => void) | null): Promise<void> {
  meta = m; onEnd = onSectionEnd; clearAhead();
  failures = 0; broken = false; askedForVoice = false;
  const my = ++token; stopSound(); expectSound(my);
  const full = utterances(el, 0, m.lang, m.author);
  const y = typeof window !== "undefined" ? window.scrollY : 0;
  const saved = m.bookId ? loadListenMark(m.bookId) : null;
  const resolved = resolveResumeIndex(full, block, y, saved, m.section, listen.rate, Date.now(), visibleBlocks(el));
  const startIdx = resolved.index;
  const rewound = resolved.rewound;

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
    else void voiceWorker.call("warm", []).catch(noteFailure);
  }
  void play(startIdx);
}

export function continueIn(el: HTMLElement, m: Meta, onSectionEnd: (() => void) | null) {
  if (!listen.on) return;
  meta = m; onEnd = onSectionEnd; clearAhead();
  failures = 0; broken = false;
  list = utterances(el, 0, m.lang, m.author);
  void play(0);
}

// The book reading aloud while the reader is elsewhere (listen-away.ts): what to do at the end of the chapter
export function setSectionEnd(f: (() => void) | null) { onEnd = f; }
export const reading = () => (listen.on ? { bookId: meta.bookId, section: meta.section ?? 0 } : null);
// The reader back on the book being read: the same sentences, now on the page it shows, marked where the voice is
export function adoptIn(el: HTMLElement, m: Meta, onSectionEnd: (() => void) | null) {
  if (!listen.on) return;
  meta = m; onEnd = onSectionEnd;
  list = utterances(el, 0, m.lang, m.author);
  show(list[Math.min(i, list.length - 1)]);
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

// A tap on the text while the voice reads moves the voice there (Kindle and Speechify do this): the sentence that holds
// the tapped point, found through the text nodes each sentence already maps to. False when the tap is not in it.
// a tap on the page while the voice reads: the sentence under the finger
export function seekToXY(x: number, y: number): boolean {
  const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null; caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  const r = doc.caretRangeFromPoint?.(x, y), cp = r ? null : doc.caretPositionFromPoint?.(x, y);
  const node = r?.startContainer ?? cp?.offsetNode;
  return !!node && seekToPoint(node, r?.startOffset ?? cp?.offset ?? 0);
}

export function seekToPoint(node: Node, off: number): boolean {
  if (!listen.on || node.nodeType !== 3) return false;
  for (let k = 0; k < list.length; k++) {
    const hit = list[k].nodes.find(n => n.node === node); if (!hit) continue;
    const pos = hit.at + off;
    let j = k; while (j + 1 < list.length && list[j + 1].block === list[k].block && list[j + 1].start <= pos) j++;
    if (list[j].start > pos && j > 0) j--;
    void play(j);
    return true;
  }
  return false;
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
  if (listen.on) bindListenMediaActions();
  const am = androidMedia();
  if (am) {
    if (!listen.on) am.stop();
    else am.update(meta.title || "Vicaria", (meta.chapter && meta.chapter.trim() !== meta.title?.trim() ? meta.chapter : "") || meta.author || "", listen.playing);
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
