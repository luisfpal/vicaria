// Lazy-loaded book-level audio podcast generator & player.
// Exclusively covers an entire book (never a single chapter or subchapter).
// Uses a two-stage Plan -> Script pipeline grounded in full-book passages,
// supporting customizable tone, depth, format (solo or two-host), and natural-language direction.
import { stream, type Route } from "./providers";
import { rankVoices } from "../core/speech";
import { getSpeakRate } from "./speak";

export type PodcastStyle = "solo" | "duo";
export type PodcastTone = "analytical" | "conversational" | "narrative";
export type PodcastDepth = "concise" | "deep";

export interface PodcastOptions {
  style: PodcastStyle;
  tone?: PodcastTone;
  depth?: PodcastDepth;
  customPrompt?: string;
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
  const depth: PodcastDepth = cfg.depth ?? "deep";
  const custom = (cfg.customPrompt || "").trim().slice(0, 400);

  const isEs = lang.toLowerCase().startsWith("es");
  const langRule = isEs ? "Write strictly in natural, clear Spanish." : "Write strictly in natural, clear English.";
  const toneGuide: Record<PodcastTone, string> = {
    analytical: "Tone: analytical and first-principles. Focus on mechanisms, tradeoffs, and transferable mental models.",
    conversational: "Tone: warm, curious, and conversational. Keep ideas accessible without losing intellectual rigor.",
    narrative: "Tone: narrative and story-driven. Anchor every principle in vivid moments, decisions, and turning points from the book.",
  };
  const depthGuide: Record<PodcastDepth, string> = {
    concise: "Length & depth: concise executive synthesis (6 to 8 tight turns).",
    deep: "Length & depth: deep, thorough exploration (10 to 16 rich turns with concrete evidence).",
  };
  const customRule = custom ? `Listener custom direction (prioritize while staying faithful to the book): ${custom}` : "";

  // Stage 1: Compact structural outline grounded in the book.
  const planSys = [
    "You are a master book researcher preparing a full-book audio podcast outline.",
    "Follow a 5-beat narrative spine: hook, stakes, 3 to 4 core pillars (each tied to concrete evidence or stories from the book), genuine tension or tradeoff, and a durable mental-model takeaway.",
    "Distinguish what the author argues from commentary. No filler, no hype, no em dashes.",
    toneGuide[tone],
    depthGuide[depth],
    ...(customRule ? [customRule] : []),
    langRule,
    'Return ONLY JSON: {"title":"...","hook":"...","stakes":"...","pillars":[{"idea":"...","evidence":"..."}],"tension":"...","takeaway":"..."}',
  ].join("\n");

  const planRes = await stream(route, key, [
    { role: "system", content: planSys },
    { role: "user", content: `Book: ${book.title}${book.author ? ` by ${book.author}` : ""}\n\n--- BOOK EXCERPTS ---\n${fullBookText.slice(0, 42_000)}` },
  ], { ...o, maxTokens: 1200, json: true });

  // Stage 2: Spoken script crafted from the outline with anti-slop rules.
  const styleInstructions = style === "solo"
    ? [
        "Format: Solo deep dive. One sharp narrator ('Host') extracting durable operating principles from the book's stakes, choices, and concrete stories.",
        `Return ${depth === "concise" ? "6 to 8" : "9 to 13"} crisp spoken segments (each 2 to 4 natural spoken sentences). Use pauseMs: 550 when shifting to a new pillar, 260 otherwise.`,
        'Return ONLY JSON: {"title":"short episode title","turns":[{"speaker":"Host","text":"...","pauseMs":300}]}',
      ]
    : [
        "Format: Two-host dialogue (Alex and Maya). Alex frames stakes and connects mental models; Maya probes mechanisms, cites concrete examples, and tests tradeoffs.",
        "Every turn MUST advance the argument or respond directly to the prior line. Ban empty agreement ('Totally!', 'Great point!'), fake surprise, generic intros ('Welcome back!'), and alternating monologues.",
        `Return ${depth === "concise" ? "8 to 10" : "12 to 16"} crisp spoken turns (each 1 to 3 natural spoken sentences). Use pauseMs: 500 on topic transitions, 220 otherwise.`,
        'Return ONLY JSON: {"title":"short episode title","turns":[{"speaker":"Alex","text":"...","pauseMs":240},{"speaker":"Maya","text":"...","pauseMs":240}]}',
      ];

  const scriptSys = [
    "You write genuinely engaging, intellectually rigorous spoken book podcasts.",
    "Write for the ear: short clear clauses, concrete nouns, plain first-principles language, zero corporate fluff, zero em dashes.",
    "Clearly attribute the author's claims vs host interpretation.",
    toneGuide[tone],
    ...(customRule ? [customRule] : []),
    ...styleInstructions,
    langRule,
  ].join("\n");

  const scriptRes = await stream(route, key, [
    { role: "system", content: scriptSys },
    { role: "user", content: `Book: ${book.title}${book.author ? ` by ${book.author}` : ""}\n\nVerified outline:\n${planRes.text}` },
  ], { ...o, maxTokens: 2800, json: true });

  const ep = parsePodcastJson(scriptRes.text, book.title, lang, style);
  if (!ep) throw new Error("Could not generate a valid book podcast script. Try again.");
  return ep;
}

let podToken = 0;

export function stopPodcast() {
  podToken++;
  try { speechSynthesis?.cancel(); } catch { /* ignore */ }
}

export async function playPodcast(
  ep: PodcastEpisode,
  startIdx = 0,
  onTurn?: (idx: number) => void,
  onDone?: () => void,
): Promise<void> {
  stopPodcast();
  const my = podToken;
  if (typeof speechSynthesis === "undefined") { onDone?.(); return; }
  const ranked = rankVoices(speechSynthesis.getVoices(), ep.lang || "en");
  const voiceA = ranked[0];
  const voiceB = ranked.find(v => v.name !== voiceA?.name) || voiceA;

  for (let i = startIdx; i < ep.turns.length; i++) {
    if (my !== podToken) return;
    onTurn?.(i);
    const turn = ep.turns[i];
    await new Promise<void>(resolve => {
      if (my !== podToken) { resolve(); return; }
      const u = new SpeechSynthesisUtterance(turn.text);
      const v = turn.speaker === "Maya" ? voiceB : voiceA;
      if (v) u.voice = v;
      u.lang = v?.lang || ep.lang || "en";
      u.rate = getSpeakRate();
      u.pitch = turn.speaker === "Maya" && voiceB === voiceA ? 1.05 : 1.0;
      u.onend = () => setTimeout(resolve, turn.pauseMs ?? 260);
      u.onerror = () => resolve();
      speechSynthesis.speak(u);
    });
  }
  if (my === podToken) onDone?.();
}

export function podcastTranscript(ep: PodcastEpisode): string {
  return `# ${ep.title}\n\n` + ep.turns.map(t => (ep.style === "solo" ? t.text : `**${t.speaker}:** ${t.text}`)).join("\n\n");
}
