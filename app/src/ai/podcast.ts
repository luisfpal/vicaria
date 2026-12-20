// Lazy-loaded book-level audio podcast generator & player.
// Exclusively covers an entire book (never a single chapter or subchapter).
// Uses a two-stage Plan -> Script pipeline grounded in full-book passages,
// supporting customizable tone, depth, format (solo or two-host), and natural-language direction.
import { stream, type Route } from "./providers";
import { rankVoices, speechLang } from "../core/speech";
import { normalizeForSpeech } from "../core/tts-normalize";
import { encodeWav } from "../core/wav";
import { get as idbGet, put as idbPut } from "../core/idb";
import { isNativeTts, initNativeTts, nativeTtsProgress, speakNativeTts, getStudioVoice } from "../models/native-tts";
import { activeCloudProvider, getCloudVoice, getGeminiVoice, shouldUseCloudTts, synthesizeCloudTts, synthesizeGeminiTts } from "./cloud-tts";
import { getSpeakRate, updateBackgroundMedia } from "./speak";

export type PodcastStyle = "solo" | "duo";
export type PodcastTone = "analytical" | "conversational" | "narrative";
export type PodcastDepth = "concise" | "deep";
export type PodcastDuration = "short" | "medium" | "long";

export interface PodcastOptions {
  style: PodcastStyle;
  tone?: PodcastTone;
  depth?: PodcastDepth;
  duration?: PodcastDuration;
  customPrompt?: string;
}

export interface PodcastPrefs {
  style: PodcastStyle;
  tone: PodcastTone;
  duration: PodcastDuration;
}

const POD_PREFS_KEY = "vic:pod:prefs";
export function loadPodcastPrefs(): PodcastPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(POD_PREFS_KEY) || "{}") as Partial<PodcastPrefs>;
    return {
      style: raw.style === "duo" ? "duo" : "solo",
      tone: raw.tone === "conversational" || raw.tone === "narrative" ? raw.tone : "analytical",
      duration: raw.duration === "short" || raw.duration === "long" ? raw.duration : "medium",
    };
  } catch {
    return { style: "solo", tone: "analytical", duration: "medium" };
  }
}
export function savePodcastPrefs(p: PodcastPrefs): void {
  try { localStorage.setItem(POD_PREFS_KEY, JSON.stringify(p)); } catch { /* ignore */ }
}

export function estimateDurationMin(ep: PodcastEpisode): number {
  const words = ep.turns.reduce((n, tr) => n + tr.text.trim().split(/\s+/).filter(Boolean).length, 0);
  return Math.max(1, Math.round(words / 145));
}

export interface PodcastTurn {
  speaker: "Host" | "Alex" | "Maya";
  text: string;
  pauseMs?: number;
}

export interface PodcastOutline {
  title: string;
  hook: string;
  stakes: string;
  pillars: { idea: string; evidence: string }[];
  tension: string;
  takeaway: string;
}

export interface PodcastEpisode {
  id?: string;
  bookId?: string;
  title: string;
  style: PodcastStyle;
  tone?: PodcastTone;
  targetMinutes?: number;
  measuredSeconds?: number;
  turns: PodcastTurn[];
  lang: string;
  at: number;
}

const podStoreKey = (bookId: string) => `podcasts:${bookId}`;

export async function loadBookPodcasts(bookId: string): Promise<PodcastEpisode[]> {
  try {
    const raw = await idbGet<PodcastEpisode[]>("kv", podStoreKey(bookId));
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

export async function saveBookPodcast(bookId: string, ep: PodcastEpisode): Promise<PodcastEpisode[]> {
  const list = await loadBookPodcasts(bookId);
  const withId: PodcastEpisode = { ...ep, id: ep.id || `pod-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, bookId };
  const idx = list.findIndex(x => x.id && x.id === withId.id);
  const next = idx >= 0 ? list.map((x, i) => (i === idx ? withId : x)) : [withId, ...list];
  await idbPut("kv", next, podStoreKey(bookId));
  return next;
}

export async function deleteBookPodcast(bookId: string, epId: string): Promise<PodcastEpisode[]> {
  const list = await loadBookPodcasts(bookId);
  const next = list.filter(x => x.id !== epId);
  await idbPut("kv", next, podStoreKey(bookId));
  return next;
}

export interface PodcastJob {
  bookId: string;
  status: "generating" | "done" | "error";
  startedAt: number;
  error?: string;
  episodeId?: string;
}

const jobs = new Map<string, PodcastJob>();
const jobSubs = new Set<() => void>();
const notifyJobs = () => { for (const s of jobSubs) s(); };
const PENDING_KEY = "vic:pod:pending";

export function onPodcastJobs(f: () => void) { jobSubs.add(f); return () => jobSubs.delete(f); }
export function getPodcastJob(bookId: string): PodcastJob | null {
  const live = jobs.get(bookId);
  if (live) return live;
  try {
    const pending = JSON.parse(localStorage.getItem(PENDING_KEY) || "{}") as Record<string, number>;
    if (pending[bookId]) {
      return { bookId, status: "error", startedAt: pending[bookId], error: "Previous podcast generation was interrupted before finishing. Tap Make book podcast to try again." };
    }
  } catch { /* ignore */ }
  return null;
}

function setPendingMark(bookId: string, on: boolean) {
  try {
    const cur = JSON.parse(localStorage.getItem(PENDING_KEY) || "{}") as Record<string, number>;
    if (on) cur[bookId] = Date.now();
    else delete cur[bookId];
    localStorage.setItem(PENDING_KEY, JSON.stringify(cur));
  } catch { /* ignore */ }
}

// App-level persistent podcast generation job: survives closing the Ask panel or navigating to other screens.
export function startBookPodcastJob(
  route: Route,
  key: string,
  book: { id: string; title: string; author: string },
  fullBookText: string,
  opts: PodcastOptions,
  lang = "en",
): Promise<PodcastEpisode | null> {
  if (jobs.get(book.id)?.status === "generating") return Promise.resolve(null);
  const job: PodcastJob = { bookId: book.id, status: "generating", startedAt: Date.now() };
  jobs.set(book.id, job);
  setPendingMark(book.id, true);
  notifyJobs();
  return generateBookPodcast(route, key, book, fullBookText, opts, lang).then(async ep => {
    const targetMinutes = opts.duration === "short" ? 3 : opts.duration === "long" ? 12 : 6;
    const savedList = await saveBookPodcast(book.id, { ...ep, bookId: book.id, tone: opts.tone, targetMinutes });
    const saved = savedList[0];
    setPendingMark(book.id, false);
    jobs.set(book.id, { bookId: book.id, status: "done", startedAt: job.startedAt, episodeId: saved.id });
    notifyJobs();
    return saved;
  }).catch(e => {
    setPendingMark(book.id, false);
    jobs.set(book.id, { bookId: book.id, status: "error", startedAt: job.startedAt, error: (e as Error)?.message || "Could not generate podcast." });
    notifyJobs();
    return null;
  });
}

// Sample passages evenly across the entire book so the podcast covers beginning, middle, and end (up to ~42k chars).
// The excerpts a whole-book podcast is planned from. Every chapter gets an equal share of the budget, filled from its
// opening (where authors state the chapter's claim), so the plan covers the whole arc of the book, not its first part.
// With more chapters than the budget can hold at a useful size, chapters are picked evenly from start to end.
export function sampleBookText(passages: { chapter: string; text: string }[], maxChars = 42_000): string {
  if (!passages.length) return "";
  const full = passages.map(p => (p.chapter ? `[${p.chapter}]\n${p.text}` : p.text));
  const totalChars = full.reduce((s, x) => s + x.length + 2, 0);
  if (totalChars <= maxChars) return full.join("\n\n");
  const groups: { chapter: string; texts: string[] }[] = [];
  for (const p of passages) {
    const last = groups[groups.length - 1];
    if (last && last.chapter === p.chapter) last.texts.push(p.text); else groups.push({ chapter: p.chapter, texts: [p.text] });
  }
  const MIN_SHARE = 700;
  const fit = Math.max(1, Math.floor(maxChars / MIN_SHARE));
  const chosen = groups.length <= fit ? groups : Array.from({ length: fit }, (_, i) => groups[Math.floor(i * groups.length / fit)]);
  const share = Math.floor(maxChars / chosen.length);
  const out: string[] = [];
  for (const g of chosen) {
    let room = share - (g.chapter.length + 4), body = "";
    for (const t of g.texts) {
      if (room <= 40) break;
      const piece = t.length <= room ? t : (t.slice(0, room).replace(/[^.!?]*$/, "").trim() || t.slice(0, room).trim() + "\u2026");
      body += (body ? "\n" : "") + piece; room -= piece.length + 1;
    }
    if (body) out.push(g.chapter ? `[${g.chapter}]\n${body}` : body);
  }
  return out.join("\n\n");
}

export function parsePodcastJson(raw: string, fallbackTitle: string, lang: string, style: PodcastStyle = "duo"): PodcastEpisode | null {
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]) as { title?: unknown; turns?: { speaker?: unknown; text?: unknown; pauseMs?: unknown }[] };
    const rawTurns = Array.isArray(j.turns) ? j.turns : [];
    const turns: PodcastTurn[] = [];
    for (const x of rawTurns) {
      if (!x || typeof x.text !== "string" || !x.text.trim()) continue;
      const spkRaw = String(x.speaker || "").trim().toLowerCase();
      let speaker: PodcastTurn["speaker"] | null = null;
      if (style === "solo") speaker = "Host";
      else if (spkRaw === "alex" || spkRaw.startsWith("alex")) speaker = "Alex";
      else if (spkRaw === "maya" || spkRaw.startsWith("maya")) speaker = "Maya";
      if (!speaker) return null; // strict validation: do not silently fabricate speakers
      const pauseMs = typeof x.pauseMs === "number" && x.pauseMs >= 150 && x.pauseMs <= 1200 ? Math.round(x.pauseMs) : 260;
      turns.push({ speaker, text: x.text.trim(), pauseMs });
    }
    if (turns.length < 2) return null;
    return {
      title: typeof j.title === "string" && j.title.trim() ? j.title.trim() : fallbackTitle,
      style,
      turns,
      lang,
      at: Date.now(),
    };
  } catch {
    return null;
  }
}

export async function generateBookPodcast(
  route: Route,
  key: string,
  book: { title: string; author: string },
  fullBookText: string,
  opts: PodcastStyle | PodcastOptions = "solo",
  lang = "en",
  o: { signal?: AbortSignal; fetch?: typeof fetch } = {},
): Promise<PodcastEpisode> {
  const cfg: PodcastOptions = typeof opts === "string" ? { style: opts } : opts;
  const style: PodcastStyle = cfg.style;
  const tone: PodcastTone = cfg.tone ?? "analytical";
  const duration: PodcastDuration = cfg.duration ?? (cfg.depth === "concise" ? "short" : "medium");
  const custom = (cfg.customPrompt || "").trim().slice(0, 400);

  const isEs = lang.toLowerCase().startsWith("es");
  const langRule = isEs ? "Write strictly in natural, clear Spanish." : "Write strictly in natural, clear English.";
  const toneGuide: Record<PodcastTone, string> = {
    analytical: "Tone: analytical and first-principles. Focus on mechanisms, tradeoffs, and transferable mental models.",
    conversational: "Tone: warm, curious, and conversational. Keep ideas accessible without losing intellectual rigor.",
    narrative: "Tone: narrative and story-driven. Anchor every principle in vivid moments, decisions, and turning points from the book.",
  };
  const durationGuide: Record<PodcastDuration, { desc: string; soloTurns: string; duoTurns: string; sentences: string; maxTokens: number }> = {
    short: { desc: "Duration upper bound: up to 3 minutes (~400 words). Tight executive synthesis covering the core thesis and 2 key pillars. Never pad or repeat to fill time.", soloTurns: "6 to 8", duoTurns: "8 to 10", sentences: "2 to 3", maxTokens: 1800 },
    medium: { desc: "Duration upper bound: up to 6 minutes (~850 words). Rich exploration covering hook, stakes, 3 to 4 pillars with concrete examples, tradeoffs, and takeaway. Stop naturally when the argument is complete; never pad.", soloTurns: "10 to 14", duoTurns: "14 to 18", sentences: "3 to 4", maxTokens: 3200 },
    long: { desc: "Duration upper bound: up to 12 minutes (~1,700 words). Deep-dive masterclass exploring 5 to 6 pillars, counterarguments, real cases from the book, and practical applications. Never pad with repetition.", soloTurns: "18 to 24", duoTurns: "22 to 30", sentences: "3 to 5", maxTokens: 5200 },
  };
  const dur = durationGuide[duration];
  const customRule = custom ? `Listener custom direction (prioritize while staying faithful to the book): ${custom}` : "";

  // Stage 1: Compact structural outline grounded in the book.
  const planSys = [
    "You are a master book researcher preparing a full-book audio podcast outline.",
    "The excerpts are the opening of every chapter, in order, each labeled with its chapter title in brackets. Plan from the arc of the whole book: pillars should come from across the book, not only its first chapters, and the takeaway should reflect where the book ends up.",
    "Follow a 5-beat narrative spine: hook, stakes, core pillars (each tied to concrete evidence or stories from the book), genuine tension or tradeoff, and a durable mental-model takeaway.",
    "Distinguish what the author argues from commentary. No filler, no hype, no em dashes.",
    toneGuide[tone],
    dur.desc,
    ...(customRule ? [customRule] : []),
    langRule,
    'Return ONLY JSON: {"title":"...","hook":"...","stakes":"...","pillars":[{"idea":"...","evidence":"..."}],"tension":"...","takeaway":"..."}',
  ].join("\n");

  const planRes = await stream(route, key, [
    { role: "system", content: planSys },
    { role: "user", content: `Book: ${book.title}${book.author ? ` by ${book.author}` : ""}\n\n--- BOOK EXCERPTS ---\n${fullBookText.slice(0, 42_000)}` },
  ], { ...o, maxTokens: 1500, json: true });

  // Stage 2: Spoken script crafted from the outline with anti-slop rules.
  const styleInstructions = style === "solo"
    ? [
        "Format: Solo deep dive. One sharp narrator ('Host') extracting durable operating principles from the book's stakes, choices, and concrete stories.",
        `Return ${dur.soloTurns} rich spoken segments (each ${dur.sentences} natural spoken sentences). Use pauseMs: 550 when shifting to a new pillar, 280 otherwise.`,
        'Return ONLY JSON: {"title":"short episode title","turns":[{"speaker":"Host","text":"...","pauseMs":300}]}',
      ]
    : [
        "Format: Two-host dialogue (Alex and Maya). Alex frames stakes and connects mental models; Maya probes mechanisms, cites concrete examples, and tests tradeoffs.",
        "Every turn MUST advance the argument or respond directly to the prior line. Ban empty agreement ('Totally!', 'Great point!'), fake surprise, generic intros ('Welcome back!'), and alternating monologues.",
        `Return ${dur.duoTurns} crisp spoken turns (each ${dur.sentences} natural spoken sentences). Use pauseMs: 500 on topic transitions, 240 otherwise.`,
        'Return ONLY JSON: {"title":"short episode title","turns":[{"speaker":"Alex","text":"...","pauseMs":240},{"speaker":"Maya","text":"...","pauseMs":240}]}',
      ];

  const scriptSys = [
    "You write genuinely engaging, intellectually rigorous spoken book podcasts.",
    "Write for the ear: short clear clauses, concrete nouns, plain first-principles language, zero corporate fluff, zero em dashes.",
    "Clearly attribute the author's claims vs host interpretation.",
    toneGuide[tone],
    dur.desc,
    ...(customRule ? [customRule] : []),
    ...styleInstructions,
    langRule,
  ].join("\n");

  const scriptRes = await stream(route, key, [
    { role: "system", content: scriptSys },
    { role: "user", content: `Book: ${book.title}${book.author ? ` by ${book.author}` : ""}\n\nVerified outline:\n${planRes.text}` },
  ], { ...o, maxTokens: dur.maxTokens, json: true });

  const ep = parsePodcastJson(scriptRes.text, book.title, lang, style);
  if (!ep) throw new Error("Could not generate a valid book podcast script. Try again.");
  return ep;
}

let podToken = 0;
let podPaused = false;
let podAudio: HTMLAudioElement | null = null;
let podUrl: string | null = null;

function haltPodAudio() {
  if (podAudio) {
    podAudio.onended = null;
    podAudio.onerror = null;
    try { podAudio.pause(); } catch { /* ignore */ }
  }
  if (podUrl) { URL.revokeObjectURL(podUrl); podUrl = null; }
  try { speechSynthesis?.cancel(); } catch { /* ignore */ }
}

export function stopPodcast() {
  podToken++;
  podPaused = false;
  haltPodAudio();
  updateBackgroundMedia(null);
}

export function pausePodcast() {
  podToken++;
  podPaused = true;
  haltPodAudio();
  updateBackgroundMedia(null);
}

export const isPodcastPaused = () => podPaused;

export async function playPodcast(
  ep: PodcastEpisode,
  startIdx = 0,
  onTurn?: (idx: number) => void,
  onDone?: () => void,
  onError?: (msg: string) => void,
  onMeasured?: (seconds: number) => void,
): Promise<void> {
  stopPodcast();
  const my = podToken;
  const baseLang = (ep.lang || "en").toLowerCase().slice(0, 2);
  const cloudProvider = shouldUseCloudTts() ? activeCloudProvider() : null;
  if (!cloudProvider && isNativeTts() && nativeTtsProgress().status === "idle") {
    await initNativeTts().catch(() => {});
  }
  if (my !== podToken) return;
  const useStudio = !cloudProvider && isNativeTts() && nativeTtsProgress().status === "done";

  if (!cloudProvider && !useStudio && typeof speechSynthesis === "undefined") {
    onError?.("Download Studio Voices in Settings > On-Device Models to play podcasts on this device.");
    onDone?.();
    return;
  }

  const ranked = !cloudProvider && !useStudio && typeof speechSynthesis !== "undefined" ? rankVoices(speechSynthesis.getVoices(), ep.lang || "en") : [];
  const voiceA = ranked[0];
  const voiceB = ranked.find(v => v.name !== voiceA?.name) || voiceA;
  // Calm, consistent voices: user's chosen voice for solo; distinct complementary voices for duo dialogue
  const studioA = ep.style === "duo" ? "M5" : (getStudioVoice() || "F5");
  const studioB = "F5";
  const openaiA = ep.style === "duo" ? "cedar" : getCloudVoice();
  const openaiB = "marin";
  const geminiA = ep.style === "duo" ? "Charon" : getGeminiVoice();
  const geminiB = "Kore";
  const measuredPerTurn: number[] = [];

  const synthTurn = (idx: number): Promise<{ url: string; sec: number } | null> => {
    const tr = ep.turns[idx];
    if (!tr) return Promise.resolve(null);
    const spoken = normalizeForSpeech(tr.text, baseLang) || tr.text;
    const rate = Math.min(1.35, Math.max(0.8, getSpeakRate()));
    if (cloudProvider === "openai") {
      const voice = tr.speaker === "Maya" ? openaiB : openaiA;
      return synthesizeCloudTts(spoken, rate, voice)
        .then(blob => (blob ? { url: URL.createObjectURL(blob), sec: Math.max(2, spoken.split(/\s+/).length / 2.5) } : null))
        .catch(() => null);
    }
    if (cloudProvider === "gemini") {
      const voice = tr.speaker === "Maya" ? geminiB : geminiA;
      return synthesizeGeminiTts(spoken, voice)
        .then(blob => (blob ? { url: URL.createObjectURL(blob), sec: Math.max(2, spoken.split(/\s+/).length / 2.5) } : null))
        .catch(() => null);
    }
    if (!useStudio) return Promise.resolve(null);
    const voice = tr.speaker === "Maya" ? studioB : studioA;
    return speakNativeTts(spoken, baseLang, rate, voice)
      .then(({ pcm, sampleRate }) => {
        if (!pcm.length) return null;
        return { url: URL.createObjectURL(encodeWav(pcm, sampleRate)), sec: pcm.length / Math.max(8000, sampleRate) };
      })
      .catch(() => null);
  };

  const useAudioFile = Boolean(cloudProvider || useStudio);
  let nextPrefetch: Promise<{ url: string; sec: number } | null> | null = useAudioFile ? synthTurn(startIdx) : null;

  for (let i = startIdx; i < ep.turns.length; i++) {
    if (my !== podToken) return;
    onTurn?.(i);
    updateBackgroundMedia(
      { title: ep.title, subtitle: `Podcast · ${i + 1} / ${ep.turns.length}`, playing: true },
      { onPause: pausePodcast, onStop: stopPodcast },
    );
    const turn = ep.turns[i];
    const spoken = normalizeForSpeech(turn.text, baseLang) || turn.text;
    if (useAudioFile) {
      const res = await (nextPrefetch ?? synthTurn(i));
      nextPrefetch = i + 1 < ep.turns.length ? synthTurn(i + 1) : null;
      if (my !== podToken) { if (res?.url) URL.revokeObjectURL(res.url); return; }
      if (!res) {
        if (typeof speechSynthesis !== "undefined") {
          await new Promise<void>(resolve => {
            if (my !== podToken) { resolve(); return; }
            const u = new SpeechSynthesisUtterance(spoken);
            const v = turn.speaker === "Maya" ? voiceB : voiceA;
            if (v) u.voice = v;
            u.lang = v?.lang || speechLang(ep.lang || "en");
            u.rate = getSpeakRate();
            u.onend = () => resolve();
            u.onerror = () => resolve();
            speechSynthesis.speak(u);
          });
        } else {
          onError?.("Audio synthesis failed for this segment.");
        }
        continue;
      }
      measuredPerTurn[i] = res.sec;
      const maxMs = Math.max(10_000, Math.round(res.sec * 1000) + 6000);
      await new Promise<void>(resolve => {
        if (my !== podToken) { URL.revokeObjectURL(res.url); resolve(); return; }
        if (!podAudio) {
          podAudio = new Audio();
          podAudio.preload = "auto";
          podAudio.setAttribute("playsinline", "true");
        }
        if (podUrl && podUrl !== res.url) URL.revokeObjectURL(podUrl);
        podUrl = res.url;
        let settled = false;
        const done = () => { if (!settled) { settled = true; clearTimeout(tm); resolve(); } };
        const tm = window.setTimeout(done, maxMs);
        podAudio.src = res.url;
        podAudio.onended = done;
        podAudio.onerror = done;
        podAudio.play().catch(done);
      });
    } else {
      await new Promise<void>(resolve => {
        if (my !== podToken) { resolve(); return; }
        const u = new SpeechSynthesisUtterance(spoken);
        const v = turn.speaker === "Maya" ? voiceB : voiceA;
        if (v) u.voice = v;
        u.lang = v?.lang || speechLang(ep.lang || "en");
        u.rate = getSpeakRate();
        u.pitch = turn.speaker === "Maya" && voiceB === voiceA ? 1.04 : 1.0;
        u.onend = () => resolve();
        u.onerror = () => resolve();
        speechSynthesis.speak(u);
      });
    }
    if (my !== podToken) return;
    const pause = Math.round(Math.min(420, turn.pauseMs ?? 240) / Math.max(0.75, Math.min(1.4, getSpeakRate())));
    if (pause > 0 && i < ep.turns.length - 1) await new Promise(r => setTimeout(r, pause));
  }
  if (my === podToken) {
    if (startIdx === 0 && measuredPerTurn.length === ep.turns.length) {
      const totalSec = Math.round(measuredPerTurn.reduce((a, b) => a + (b || 0), 0));
      if (totalSec > 0) {
        onMeasured?.(totalSec);
        if (ep.bookId && ep.id) void saveBookPodcast(ep.bookId, { ...ep, measuredSeconds: totalSec });
      }
    }
    updateBackgroundMedia(null);
    onDone?.();
  }
}

export function podcastTranscript(ep: PodcastEpisode): string {
  return `# ${ep.title}\n\n` + ep.turns.map(t => (ep.style === "solo" ? t.text : `**${t.speaker}:** ${t.text}`)).join("\n\n");
}
