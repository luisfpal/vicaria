// YouTube AI helpers:
// 1) Zero-API-key on-device Whisper transcription from InnerTube audio streams (hardware AudioContext.decodeAudioData)
// 2) Optional Google Gemini 2.5 Flash native video understanding (API key OR signed-in desktop local-gemini CLI)
// 3) First-principles narrative video summary prompt & smart suggested questions (like YouTube Ask, only better).
import { activeRoute, getKey, stream } from "./providers";
import type { Msg } from "./providers";
import { detectTextLang } from "../core/speech";

// the current Flash model: "gemini-2.5-flash" answers 404 to keys made after Google retired it (2026)
const GEMINI_MODEL = "gemini-flash-latest";
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export function canWatchYouTubeWithGemini(): boolean {
  if (getKey("gemini").trim().length > 0) return true;
  return activeRoute()?.route.id === "local-gemini";
}

/**
 * Zero-API-key on-device transcription of a compact YouTube audio stream (AAC/MP4 or Opus/WebM)
 * using built-in AudioContext.decodeAudioData -> 16 kHz mono PCM -> Vicaria's local Whisper Base INT8.
 * Bounds memory cleanly to 30 minutes (60 x 30 s chunks) so phones stay snappy.
 */
export async function transcribeAudioWithLocalWhisper(
  audioBytes: Uint8Array,
  meta: { title?: string; author?: string; lang?: string },
  uiLang: string = "en",
): Promise<{ title: string; author: string; lang: string; bodyHtml: string; wordCount: number } | null> {
  if (!audioBytes.length || typeof AudioContext === "undefined") return null;
  const ctx = new AudioContext({ sampleRate: 16000 });
  let pcm: Float32Array;
  try {
    const ab = audioBytes.buffer.slice(audioBytes.byteOffset, audioBytes.byteOffset + audioBytes.byteLength) as ArrayBuffer;
    const buf = await ctx.decodeAudioData(ab);
    pcm = new Float32Array(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const ch = buf.getChannelData(c);
      for (let i = 0; i < pcm.length; i++) pcm[i] += ch[i] / buf.numberOfChannels;
    }
  } catch {
    return null;
  } finally {
    void ctx.close().catch(() => {});
  }
  const SR = 16000;
  const CHUNK_SEC = 30;
  const CHUNK_SAMPLES = SR * CHUNK_SEC;
  const maxChunks = Math.min(60, Math.ceil(pcm.length / CHUNK_SAMPLES));
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const paras: string[] = [];
  let bufText = "", bufStart = 0, words = 0, sampleText = "";
  const { transcribe } = await import("./whisper");
  for (let c = 0; c < maxChunks; c++) {
    const startSample = c * CHUNK_SAMPLES;
    const slice = pcm.subarray(startSample, Math.min(pcm.length, startSample + CHUNK_SAMPLES));
    if (slice.length < SR) break;
    const txt = (await transcribe(slice, meta.lang || "auto", meta.lang).catch(() => "")).replace(/\s+/g, " ").trim();
    if (!txt) continue;
    if (!bufText) bufStart = c * CHUNK_SEC;
    bufText = bufText ? `${bufText} ${txt}` : txt;
    sampleText += " " + txt;
    words += txt.split(/\s+/).filter(Boolean).length;
    if (bufText.length >= 340 || c === maxChunks - 1) {
      paras.push(`<p id="yt-${bufStart}">${esc(bufText)}</p>`);
      bufText = "";
    }
  }
  if (bufText) paras.push(`<p id="yt-${bufStart}">${esc(bufText)}</p>`);
  if (!paras.length || words < 8) return null;
  const detectedLang = detectTextLang(sampleText.slice(0, 600), meta.lang || uiLang || "en");
  return {
    title: (meta.title || "YouTube video").slice(0, 220),
    author: (meta.author || "YouTube").slice(0, 140),
    lang: detectedLang,
    bodyHtml: paras.join("\n"),
    wordCount: words,
  };
}

export function firstPrinciplesVideoPrompt(lang: string): string {
  if ((lang || "").toLowerCase().startsWith("es")) {
    return "Dame el resumen esencial y sin rodeos desde primeros principios, contado como una narrativa clara y conectada (sin relleno de marcas de tiempo ni listas mecánicas). Explica cualquier tecnicismo o concepto difícil con ejemplos concretos en lenguaje directo, en lugar de asumir que ya conozco la jerga. Termina con los 3 modelos mentales o ideas más útiles del video y dónde tienen límites.";
  }
  return "Give me the TL;DR, zero-fluff summary from first principles in a clear, connected narrative (not a mechanical list of timestamps). Explain any jargon or hard concepts in plain English with concrete examples instead of assuming I already know them. End with the 3 sharpest mental models or takeaways from the video and where they fail or mislead.";
}

export function videoKeyModelsPrompt(lang: string): string {
  if ((lang || "").toLowerCase().startsWith("es")) {
    return "Extrae las lecciones clave y los modelos mentales centrales de este video, con ejemplos concretos del contenido y las excepciones o puntos ciegos de cada idea.";
  }
  return "Extract the core lessons and mental models from this video, with concrete examples from the video and the blind spots or failure modes of each idea.";
}

export function videoJargonPrompt(lang: string): string {
  if ((lang || "").toLowerCase().startsWith("es")) {
    return "Identifica toda la jerga, referencias filosóficas o conceptos técnicos mencionados en este video y explícalos desde cero en español claro con ejemplos concretos.";
  }
  return "Identify every piece of jargon, technical term, or reference mentioned in this video and explain each from scratch in plain language with concrete examples.";
}

/** Generate 3 video-specific suggested questions from the video's title, chapters, and opening text. */
export function extractVideoQuestions(
  title: string,
  tocTitles: string[],
  lang: string,
): { label: string; prompt: string }[] {
  const es = (lang || "").toLowerCase().startsWith("es");
  const out: { label: string; prompt: string }[] = [
    {
      label: es ? "Resumen desde primeros principios" : "First-principles summary",
      prompt: firstPrinciplesVideoPrompt(lang),
    },
    {
      label: es ? "Lecciones y modelos mentales" : "Key lessons & mental models",
      prompt: videoKeyModelsPrompt(lang),
    },
    {
      label: es ? "Explicar jerga y conceptos" : "Explain the jargon",
      prompt: videoJargonPrompt(lang),
    },
  ];
  // Add up to 2 chapter-specific quick questions if real video chapters were extracted
  const realChaps = tocTitles
    .map(x => x.trim())
    .filter(x => x.length >= 4 && x.length <= 54 && !/^(intro|introduction|outro|conclusion|transcript|video|part \d+)$/i.test(x) && x.toLowerCase() !== title.trim().toLowerCase());
  for (const ch of realChaps.slice(0, 2)) {
    out.push({
      label: es ? `Explica: ${ch}` : `Explain: ${ch}`,
      prompt: es
        ? `Explica la sección "${ch}" del video desde primeros principios, en lenguaje claro y con ejemplos concretos.`
        : `Explain the section "${ch}" from this video from first principles, in plain language with concrete examples.`,
    });
  }
  return out;
}

/**
 * Use Google Gemini 2.5 Flash native YouTube URL understanding to produce a clean, faithful,
 * chaptered transcript + visual notes when captions are missing or when saving on Web without Tauri.
 */
export async function transcribeYouTubeWithGemini(
  videoId: string,
  meta: { title?: string; author?: string; lang?: string },
  uiLang: string = "en",
  fetchImpl: typeof fetch = fetch,
): Promise<{ title: string; author: string; lang: string; bodyHtml: string; wordCount: number } | null> {
  const key = getKey("gemini");
  if (!key || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const instruction = [
    "Watch and listen to this YouTube video carefully.",
    "Produce a faithful, complete, readable transcript in the original spoken language of the video, organized into clean paragraphs and logical section headings.",
    "Fix obvious filler words or speech stutters while preserving every substantive claim, story, example, number, and argument.",
    "If important slides, diagrams, charts, or equations appear on screen that are not spoken aloud, briefly capture them in [Visual note: ...].",
    "Return ONLY JSON with this exact shape:",
    '{"title":"video title","author":"speaker or channel","lang":"en or es or 2-letter code","sections":[{"heading":"Section title","atSeconds":0,"paragraphs":[{"atSeconds":0,"text":"Clean paragraph text."}]}]}',
    meta.title ? `Known title: ${meta.title}` : "",
    meta.author ? `Known channel/speaker: ${meta.author}` : "",
    `If language is unclear, default to ${uiLang.slice(0, 2)}. Never use em dashes.`,
  ].filter(Boolean).join("\n");

  const res = await fetchImpl(`${GEMINI_BASE}/${GEMINI_MODEL}:generateContent`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": key,
    },
    body: JSON.stringify({
      contents: [{
        parts: [
          { file_data: { mime_type: "video/mp4", file_uri: watchUrl } },
          { text: instruction },
        ],
      }],
      generationConfig: {
        responseMimeType: "application/json",
        maxOutputTokens: 8192,
      },
    }),
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  } | null;
  const raw = data?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]) as {
      title?: string;
      author?: string;
      lang?: string;
      sections?: { heading?: string; atSeconds?: number; paragraphs?: { atSeconds?: number; text?: string }[] }[];
    };
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const htmlParts: string[] = [];
    let words = 0;
    for (const sec of j.sections || []) {
      const h = (sec.heading || "").trim();
      const hat = Math.max(0, Math.floor(Number(sec.atSeconds) || 0));
      if (h) htmlParts.push(`<h2 id="yt-${hat}">${esc(h)}</h2>`);
      for (const p of sec.paragraphs || []) {
        const txt = (p.text || "").replace(/\s+/g, " ").trim();
        if (!txt) continue;
        const pat = Math.max(0, Math.floor(Number(p.atSeconds) || hat));
        htmlParts.push(`<p id="yt-${pat}">${esc(txt)}</p>`);
        words += txt.split(/\s+/).filter(Boolean).length;
      }
    }
    if (!htmlParts.length || words < 8) return null;
    return {
      title: (meta.title || j.title || "YouTube video").slice(0, 220),
      author: (meta.author || j.author || "YouTube").slice(0, 140),
      lang: (j.lang || meta.lang || uiLang || "en").slice(0, 2).toLowerCase(),
      bodyHtml: htmlParts.join("\n"),
      wordCount: words,
    };
  } catch {
    return null;
  }
}

/**
 * Ask a question directly against a YouTube video using Google Gemini 2.5 Flash native video understanding
 * (sees slides, charts, demonstrations, and hears the actual audio alongside the question & history).
 */
export async function askYouTubeWithGemini(
  videoId: string,
  question: string,
  history: Msg[],
  lang: string = "en",
  onDelta?: (delta: string, all: string) => void,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const key = getKey("gemini");
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const sysText = [
    "You are answering questions about this YouTube video using both what is spoken and what is shown on screen (slides, diagrams, charts, demonstrations).",
    `Reply in the language of the reader's question (default ${lang.slice(0, 2) === "es" ? "Spanish" : "English"}). Never use em dashes.`,
    "Write crisp, readable markdown (short ## headings, **bold** key ideas, plain prose). Whenever referencing a specific moment in the video, include a clickable timestamp in brackets like [2:05] or [14:30].",
    'At the very end, on its own line, add "FOLLOWUPS:" followed by 3 short, specific follow-up questions about this video separated by " | ".',
  ].join("\n\n");

  const prior = history
    .filter(m => m.role !== "system" && typeof m.content === "string" && m.content.trim())
    .slice(-8)
    .map(m => `${m.role === "user" ? "Reader" : "Assistant"}: ${String(m.content).slice(0, 800)}`)
    .join("\n\n");

  const prompt = prior ? `Earlier in this conversation:\n${prior}\n\nReader's new question:\n${question}` : question;

  // Zero-API-key path on Desktop: if the user is signed into Gemini CLI / Antigravity, use their plan directly!
  if (!key) {
    const cur = activeRoute();
    if (cur?.route.id === "local-gemini") {
      const res = await stream(cur.route, "", [
        { role: "system", content: sysText },
        { role: "user", content: `YouTube video URL: ${watchUrl}\n\n${prompt}` },
      ], { signal, onText: onDelta });
      return res.text;
    }
    throw new Error("Sign in to Gemini or add a Google Gemini key in Settings to watch videos directly.");
  }

  const res = await fetchImpl(`${GEMINI_BASE}/${GEMINI_MODEL}:streamGenerateContent?alt=sse`, {
    method: "POST",
    signal,
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": key,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: sysText }] },
      contents: [{
        parts: [
          { file_data: { mime_type: "video/mp4", file_uri: watchUrl } },
          { text: prompt },
        ],
      }],
      generationConfig: { maxOutputTokens: 4096 },
    }),
  });
  if (!res.ok) throw new Error(`Gemini returned HTTP ${res.status}`);
  if (!res.body) {
    const j = await res.json().catch(() => null) as { candidates?: { content?: { parts?: { text?: string }[] } }[] } | null;
    const text = j?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
    if (text) onDelta?.(text, text);
    return text;
  }
  const reader = res.body.getReader();
  const td = new TextDecoder();
  let buf = "", all = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += td.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const j = JSON.parse(payload) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
        const piece = j.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
        if (piece) {
          all += piece;
          onDelta?.(piece, all);
        }
      } catch { /* ignore partial JSON */ }
    }
    if (done) break;
  }
  return all;
}
