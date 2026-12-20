// Optional natural cloud AI voices using the reader's own API keys, direct from browser or Tauri (zero server):
// - OpenAI gpt-4o-mini-tts (CORS-verified on api.openai.com/v1/audio/speech)
// - Google Gemini 2.5 Flash TTS (CORS-verified on generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent)
// Both support warm American English, neutral Latin American Spanish, and smooth English/Spanish code-switching.
import { getKey } from "./providers";
import { encodeWav } from "../core/wav";

export interface CloudVoice {
  id: string;
  name: string;
  tone: string;
}

export const CLOUD_VOICES: CloudVoice[] = [
  { id: "marin", name: "Marin", tone: "Warm, natural" },
  { id: "cedar", name: "Cedar", tone: "Calm, deep" },
  { id: "coral", name: "Coral", tone: "Expressive" },
  { id: "sage", name: "Sage", tone: "Thoughtful" },
  { id: "ash", name: "Ash", tone: "Crisp" },
  { id: "nova", name: "Nova", tone: "Bright" },
];

export const GEMINI_VOICES: CloudVoice[] = [
  { id: "Kore", name: "Kore", tone: "Warm, firm" },
  { id: "Zephyr", name: "Zephyr", tone: "Bright, clear" },
  { id: "Puck", name: "Puck", tone: "Upbeat" },
  { id: "Aoede", name: "Aoede", tone: "Breezy, natural" },
  { id: "Charon", name: "Charon", tone: "Calm, deep" },
  { id: "Fenrir", name: "Fenrir", tone: "Crisp, steady" },
];

export type VoiceEngine = "auto" | "openai" | "gemini" | "studio" | "device";

const ENGINE_KEY = "vic:voice:engine";
const CLOUD_VOICE_KEY = "vic:voice:openai";
const GEMINI_VOICE_KEY = "vic:voice:gemini";
const subs = new Set<() => void>();
const emit = () => { for (const f of subs) f(); };
export function onVoicePref(f: () => void) { subs.add(f); return () => subs.delete(f); }

export function hasCloudTtsKey(): boolean {
  return !!getKey("openai");
}

export function hasGeminiTtsKey(): boolean {
  return !!getKey("gemini");
}

export function getVoiceEngine(): VoiceEngine {
  try {
    const v = localStorage.getItem(ENGINE_KEY);
    if (v === "openai" || v === "gemini" || v === "studio" || v === "device" || v === "auto") return v;
  } catch { /* ignore */ }
  return "auto";
}

export function setVoiceEngine(engine: VoiceEngine): void {
  try { localStorage.setItem(ENGINE_KEY, engine); } catch { /* ignore */ }
  emit();
}

export function getCloudVoice(): string {
  try {
    const v = localStorage.getItem(CLOUD_VOICE_KEY);
    if (v && CLOUD_VOICES.some(x => x.id === v)) return v;
  } catch { /* ignore */ }
  return "marin";
}

export function setCloudVoice(id: string): void {
  if (!CLOUD_VOICES.some(x => x.id === id)) return;
  try { localStorage.setItem(CLOUD_VOICE_KEY, id); } catch { /* ignore */ }
  emit();
}

export function getGeminiVoice(): string {
  try {
    const v = localStorage.getItem(GEMINI_VOICE_KEY);
    if (v && GEMINI_VOICES.some(x => x.id === v)) return v;
  } catch { /* ignore */ }
  return "Kore";
}

export function setGeminiVoice(id: string): void {
  if (!GEMINI_VOICES.some(x => x.id === id)) return;
  try { localStorage.setItem(GEMINI_VOICE_KEY, id); } catch { /* ignore */ }
  emit();
}

export function shouldUseCloudTts(): boolean {
  const eng = getVoiceEngine();
  return (eng === "openai" && hasCloudTtsKey()) || (eng === "gemini" && hasGeminiTtsKey());
}

export function activeCloudProvider(): "openai" | "gemini" | null {
  const eng = getVoiceEngine();
  if (eng === "openai" && hasCloudTtsKey()) return "openai";
  if (eng === "gemini" && hasGeminiTtsKey()) return "gemini";
  return null;
}

const VOICE_INSTRUCTIONS = [
  "Speak warmly, clearly, and conversationally with natural human cadence and breathing.",
  "Pronounce English with natural American English intonation and Spanish with neutral Latin American Spanish pronunciation.",
  "When both English and Spanish appear, switch smoothly and naturally without robotic pauses.",
].join(" ");

export async function synthesizeCloudTts(
  text: string,
  rate = 1.0,
  voice = getCloudVoice(),
  signal?: AbortSignal,
  f: typeof fetch = fetch,
): Promise<Blob | null> {
  const key = getKey("openai");
  const clean = text.trim();
  if (!key || !clean) return null;
  const speed = Math.max(0.7, Math.min(1.8, Math.round(rate * 100) / 100));
  try {
    const res = await f("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini-tts",
        voice,
        input: clean.slice(0, 4000),
        speed,
        instructions: VOICE_INSTRUCTIONS,
        response_format: "mp3",
      }),
      signal,
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    return blob.size > 0 ? blob : null;
  } catch {
    return null;
  }
}

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Convert Gemini 16-bit signed little-endian PCM (audio/pcm;rate=24000) into a clean playable WAV Blob.
export function pcm16ToWavBlob(bytes: Uint8Array, sampleRate = 24000): Blob {
  const n = Math.floor(bytes.byteLength / 2);
  const pcm = new Float32Array(n);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < n; i++) {
    pcm[i] = view.getInt16(i * 2, true) / 32768;
  }
  return encodeWav(pcm, sampleRate);
}

export async function synthesizeGeminiTts(
  text: string,
  voice = getGeminiVoice(),
  signal?: AbortSignal,
  f: typeof fetch = fetch,
): Promise<Blob | null> {
  const key = getKey("gemini");
  const clean = text.trim();
  if (!key || !clean) return null;
  try {
    const res = await f("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent", {
      method: "POST",
      headers: {
        "x-goog-api-key": key,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        contents: [{
          parts: [{
            text: `Say aloud warmly and conversationally (American English for English, neutral Latin American Spanish for Spanish, switching smoothly if both appear): ${clean.slice(0, 3500)}`,
          }],
        }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: voice },
            },
          },
        },
      }),
      signal,
    });
    if (!res.ok) return null;
    const j = await res.json().catch(() => null) as {
      candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] } }[];
    } | null;
    const inline = j?.candidates?.[0]?.content?.parts?.find(p => p.inlineData?.data)?.inlineData;
    if (!inline?.data) return null;
    const bytes = decodeBase64(inline.data);
    if (!bytes.byteLength) return null;
    const mime = (inline.mimeType || "audio/pcm;rate=24000").toLowerCase();
    if (mime.includes("pcm") || mime.includes("l16")) {
      const rateMatch = /rate=(\d+)/.exec(mime);
      const rate = rateMatch ? Number(rateMatch[1]) || 24000 : 24000;
      return pcm16ToWavBlob(bytes, rate);
    }
    return new Blob([bytes.buffer as ArrayBuffer], { type: mime });
  } catch {
    return null;
  }
}

export async function synthesizeActiveCloudTts(
  text: string,
  rate = 1.0,
  signal?: AbortSignal,
  f: typeof fetch = fetch,
): Promise<Blob | null> {
  const provider = activeCloudProvider();
  if (provider === "openai") return synthesizeCloudTts(text, rate, getCloudVoice(), signal, f);
  if (provider === "gemini") return synthesizeGeminiTts(text, getGeminiVoice(), signal, f);
  return null;
}
