// Lazy-loaded NotebookLM-style two-host conversational audio overview generator & player.
import { stream, type Route } from "./providers";
import { rankVoices } from "../core/speech";
import { getSpeakRate } from "./speak";

export interface PodcastTurn {
  speaker: "Alex" | "Maya";
  text: string;
}

export interface PodcastEpisode {
  title: string;
  turns: PodcastTurn[];
  lang: string;
  at: number;
}

export function parsePodcastJson(raw: string, fallbackTitle: string, lang: string): PodcastEpisode | null {
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]) as { title?: unknown; turns?: { speaker?: unknown; text?: unknown }[] };
    const turns: PodcastTurn[] = (Array.isArray(j.turns) ? j.turns : [])
      .filter(x => x && typeof x.text === "string" && x.text.trim())
      .map((x, i) => ({
        speaker: String(x.speaker || "").toLowerCase().includes("maya") ? "Maya" : (String(x.speaker || "").toLowerCase().includes("alex") ? "Alex" : (i % 2 === 0 ? "Alex" : "Maya")),
        text: String(x.text).trim(),
      }));
    if (turns.length < 2) return null;
    return {
      title: typeof j.title === "string" && j.title.trim() ? j.title.trim() : fallbackTitle,
      turns,
      lang,
      at: Date.now(),
    };
  } catch {
    return null;
  }
}

export async function generatePodcast(
  route: Route,
  key: string,
  book: { title: string; author: string },
  scopeLabel: string,
  sourceText: string,
  lang = "en",
  o: { signal?: AbortSignal; fetch?: typeof fetch } = {},
): Promise<PodcastEpisode> {
  const isEs = lang.toLowerCase().startsWith("es");
  const sys = [
    "You produce a sharp, engaging two-host audio overview (Alex and Maya) that primes a busy reader on the core ideas of a book or chapter.",
    "Explain from first principles with Feynman-level clarity: natural spoken dialogue, concrete analogies, zero filler, no corporate banter, no em dashes.",
    "Alex frames the core question and practical stakes; Maya breaks down the mechanism, examples, and counterintuitive twists.",
    "Keep it 10 to 16 crisp turns (each turn 1 to 3 spoken sentences). Ground every claim strictly in the provided text.",
    isEs ? "Write the entire dialogue in natural Spanish." : "Write the entire dialogue in natural English.",
    'Return ONLY JSON: {"title":"short episode title","turns":[{"speaker":"Alex","text":"..."},{"speaker":"Maya","text":"..."}]}',
  ].join("\n");
  const user = `Book: ${book.title}${book.author ? ` by ${book.author}` : ""}\nScope: ${scopeLabel}\n\n--- SOURCE TEXT ---\n${sourceText.slice(0, 48_000)}`;
  const res = await stream(route, key, [
    { role: "system", content: sys },
    { role: "user", content: user },
  ], { ...o, maxTokens: 2800, json: true });
  const ep = parsePodcastJson(res.text, `${book.title}: ${scopeLabel}`, lang);
  if (!ep) throw new Error("Could not generate podcast script. Try again.");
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
      const v = turn.speaker === "Alex" ? voiceA : voiceB;
      if (v) u.voice = v;
      u.lang = v?.lang || ep.lang || "en";
      u.rate = getSpeakRate();
      // Subtle pitch distinction when only one system voice is installed.
      u.pitch = turn.speaker === "Alex" ? 0.96 : 1.08;
      u.onend = () => setTimeout(resolve, 180);
      u.onerror = () => resolve();
      speechSynthesis.speak(u);
    });
  }
  if (my === podToken) onDone?.();
}

export function podcastTranscript(ep: PodcastEpisode): string {
  return `# ${ep.title}\n\n` + ep.turns.map(t => `**${t.speaker}:** ${t.text}`).join("\n\n");
}
