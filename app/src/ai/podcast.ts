// Lazy-loaded book-level audio podcast generator & player.
// Exclusively covers an entire book (never a single chapter or subchapter).
// Uses a two-stage Plan -> Script pipeline grounded in full-book passages,
// supporting customizable tone, depth, format (solo or two-host), and natural-language direction.
import { stream, type Route } from "./providers";
import { rankVoices } from "../core/speech";
import { encodeWav } from "../core/wav";
import { isNativeTts, nativeTtsProgress, speakNativeTts, getStudioVoice } from "../models/native-tts";
import { getSpeakRate } from "./speak";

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
  title: string;
  style: PodcastStyle;
  turns: PodcastTurn[];
  lang: string;
  at: number;
}

// Sample passages evenly across the entire book so the podcast covers beginning, middle, and end (up to ~42k chars).
export function sampleBookText(passages: { chapter: string; text: string }[], maxChars = 42_000): string {
  if (!passages.length) return "";
  const full = passages.map(p => (p.chapter ? `[${p.chapter}]\n${p.text}` : p.text));
  const totalChars = full.reduce((s, x) => s + x.length + 2, 0);
  if (totalChars <= maxChars) return full.join("\n\n");
  const step = Math.max(1, Math.ceil(totalChars / maxChars));
  const picked: string[] = [];
  let used = 0;
  for (let i = 0; i < full.length; i += step) {
    const chunk = full[i];
    if (used + chunk.length > maxChars) break;
    picked.push(chunk);
    used += chunk.length + 2;
  }
  return picked.join("\n\n");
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
    short: { desc: "Target duration: ~3 minutes (~450 words). Tight executive synthesis covering the core thesis and 2 key pillars.", soloTurns: "6 to 8", duoTurns: "8 to 10", sentences: "2 to 3", maxTokens: 1800 },
    medium: { desc: "Target duration: ~6 minutes (~950 words). Rich exploration covering hook, stakes, 3 to 4 pillars with concrete examples, tradeoffs, and takeaway.", soloTurns: "10 to 14", duoTurns: "14 to 18", sentences: "3 to 4", maxTokens: 3200 },
    long: { desc: "Target duration: ~12 minutes (~1,800 words). Deep-dive masterclass exploring 5 to 6 pillars, counterarguments, real cases from the book, and practical applications.", soloTurns: "18 to 24", duoTurns: "22 to 30", sentences: "3 to 5", maxTokens: 5200 },
  };
  const dur = durationGuide[duration];
  const customRule = custom ? `Listener custom direction (prioritize while staying faithful to the book): ${custom}` : "";

  // Stage 1: Compact structural outline grounded in the book.
  const planSys = [
    "You are a master book researcher preparing a full-book audio podcast outline.",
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
}

export function pausePodcast() {
  podToken++;
  podPaused = true;
  haltPodAudio();
}

export const isPodcastPaused = () => podPaused;

export async function playPodcast(
  ep: PodcastEpisode,
  startIdx = 0,
  onTurn?: (idx: number) => void,
  onDone?: () => void,
  onError?: (msg: string) => void,
): Promise<void> {
  stopPodcast();
  const my = podToken;
  const baseLang = (ep.lang || "en").toLowerCase().slice(0, 2);
  const useStudio = isNativeTts() && nativeTtsProgress().status === "done";

  if (!useStudio && typeof speechSynthesis === "undefined") {
    onError?.("Download the Studio Voice in Settings > On-Device Models to play podcasts on this device.");
    onDone?.();
    return;
  }

  const ranked = !useStudio && typeof speechSynthesis !== "undefined" ? rankVoices(speechSynthesis.getVoices(), ep.lang || "en") : [];
  const voiceA = ranked[0];
  const voiceB = ranked.find(v => v.name !== voiceA?.name) || voiceA;
  const studioA = getStudioVoice() || "M1";
  const studioB = studioA.startsWith("F") ? "M1" : "F1";

  const synthTurn = (idx: number): Promise<string | null> => {
    const tr = ep.turns[idx];
    if (!tr || !useStudio) return Promise.resolve(null);
    const voice = tr.speaker === "Maya" ? studioB : studioA;
    return speakNativeTts(tr.text, baseLang, getSpeakRate(), voice)
      .then(({ pcm, sampleRate }) => (pcm.length ? URL.createObjectURL(encodeWav(pcm, sampleRate)) : null))
      .catch(() => null);
  };

  let nextPrefetch: Promise<string | null> | null = useStudio ? synthTurn(startIdx) : null;

  for (let i = startIdx; i < ep.turns.length; i++) {
    if (my !== podToken) return;
    onTurn?.(i);
    const turn = ep.turns[i];
    if (useStudio) {
      const url = await (nextPrefetch ?? synthTurn(i));
      nextPrefetch = i + 1 < ep.turns.length ? synthTurn(i + 1) : null;
      if (my !== podToken) { if (url) URL.revokeObjectURL(url); return; }
      if (!url) {
        onError?.("Audio synthesis failed for this segment.");
        continue;
      }
      await new Promise<void>(resolve => {
        if (my !== podToken) { URL.revokeObjectURL(url); resolve(); return; }
        if (!podAudio) {
          podAudio = new Audio();
          podAudio.preload = "auto";
          podAudio.setAttribute("playsinline", "true");
        }
        if (podUrl && podUrl !== url) URL.revokeObjectURL(podUrl);
        podUrl = url;
        podAudio.src = url;
        podAudio.onended = () => resolve();
        podAudio.onerror = () => resolve();
        podAudio.play().catch(() => resolve());
      });
    } else {
      await new Promise<void>(resolve => {
        if (my !== podToken) { resolve(); return; }
        const u = new SpeechSynthesisUtterance(turn.text);
        const v = turn.speaker === "Maya" ? voiceB : voiceA;
        if (v) u.voice = v;
        u.lang = v?.lang || ep.lang || "en";
        u.rate = getSpeakRate();
        u.pitch = turn.speaker === "Maya" && voiceB === voiceA ? 1.05 : 1.0;
        u.onend = () => resolve();
        u.onerror = () => resolve();
        speechSynthesis.speak(u);
      });
    }
    if (my !== podToken) return;
    const pause = Math.round((turn.pauseMs ?? 280) / Math.max(0.75, Math.min(1.5, getSpeakRate())));
    if (pause > 0 && i < ep.turns.length - 1) await new Promise(r => setTimeout(r, pause));
  }
  if (my === podToken) onDone?.();
}

export function podcastTranscript(ep: PodcastEpisode): string {
  return `# ${ep.title}\n\n` + ep.turns.map(t => (ep.style === "solo" ? t.text : `**${t.speaker}:** ${t.text}`)).join("\n\n");
}
