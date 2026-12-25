import { describe, it, expect, vi } from "vitest";
import "fake-indexeddb/auto";
import { extractFollowUps } from "../src/ai/ask";
import { detectTextLang } from "../src/core/speech";
import { CLOUD_VOICES, GEMINI_VOICES, activeCloudProvider, getCloudVoice, getGeminiVoice, getVoiceEngine, pcm16ToWavBlob, setCloudVoice, setGeminiVoice, setVoiceEngine, shouldUseCloudTts, synthesizeCloudTts, synthesizeGeminiTts } from "../src/ai/cloud-tts";
import { openExternal } from "../src/ai/openrouter";
import { setKey } from "../src/ai/providers";
import {
  LIBRARY_SCOPE,
  deleteModelThread,
  loadModelThreads,
  loadThreadCounts,
  makeThreadTitle,
  newModelThread,
  renameModelThread,
  saveModelThread,
} from "../src/ai/model-chats";

describe("persistent multi-thread Mental Model & Library Studio chats", () => {
  it("stores multiple independent threads per model, updates counts, renames, deletes, and supports undo restore", async () => {
    const scope = `compounding-${Date.now()}`;
    const t1 = newModelThread(makeThreadTitle("Explain Compounding with examples from my library", "Compounding"));
    t1.turns.push(
      { role: "user", content: "Explain Compounding", at: 100 },
      { role: "assistant", content: "## The core idea\n\nGains build on gains.", at: 101 },
    );
    t1.updatedAt = 1000;
    await saveModelThread(scope, t1);

    const t2 = newModelThread("Career decisions");
    t2.turns.push(
      { role: "user", content: "How does this apply to career?", at: 200 },
      { role: "assistant", content: "Pick long-term games with long-term people.", at: 201 },
    );
    t2.updatedAt = 2000;
    await saveModelThread(scope, t2);

    const loaded = await loadModelThreads(scope);
    expect(loaded.map(x => x.id)).toEqual([t2.id, t1.id]);
    expect((await loadThreadCounts())[scope]).toBe(2);

    const renamed = await renameModelThread(scope, t1.id, "Compounding deep dive");
    expect(renamed.find(x => x.id === t1.id)?.title).toBe("Compounding deep dive");

    const { threads: afterDel, removed } = await deleteModelThread(scope, t2.id);
    expect(removed?.id).toBe(t2.id);
    expect(afterDel).toHaveLength(1);
    expect((await loadThreadCounts())[scope]).toBe(1);

    // Undo restores the deleted thread cleanly
    const restored = await saveModelThread(scope, removed!);
    expect(restored).toHaveLength(2);
    expect((await loadThreadCounts())[scope]).toBe(2);

    // Deleting both removes the scope entry from counts
    await deleteModelThread(scope, t1.id);
    await deleteModelThread(scope, t2.id);
    expect(await loadModelThreads(scope)).toEqual([]);
    expect((await loadThreadCounts())[scope]).toBeUndefined();
  });

  it("supports a dedicated library-wide scope alongside model scopes", async () => {
    const lt = newModelThread("Library synthesis");
    lt.turns.push({ role: "user", content: "Where do my books disagree?", at: 10 });
    await saveModelThread(LIBRARY_SCOPE, lt);
    const list = await loadModelThreads(LIBRARY_SCOPE);
    expect(list.some(x => x.id === lt.id)).toBe(true);
    await deleteModelThread(LIBRARY_SCOPE, lt.id);
  });

  it("extracts FOLLOWUPS cleanly in both pipe-separated and multi-line bulleted formats", () => {
    const piped = extractFollowUps("## Core\n\nBody text.\n\nFOLLOWUPS: First question here? | Second question here? | Third question here?");
    expect(piped.body).toBe("## Core\n\nBody text.");
    expect(piped.followUps).toEqual(["First question here?", "Second question here?", "Third question here?"]);

    const bulleted = extractFollowUps("## Core\n\nBody text.\n\n**FOLLOWUPS:**\n- How does this connect to barbell strategy?\n- Give me a daily decision rule\n- When is an extreme better than the mean?");
    expect(bulleted.body).toBe("## Core\n\nBody text.");
    expect(bulleted.followUps).toEqual([
      "How does this connect to barbell strategy?",
      "Give me a daily decision rule",
      "When is an extreme better than the mean?",
    ]);
  });

  it("finds the follow-ups a model wrote one after another on one line, and never shows the marker", () => {
    // DeepSeek's answer about a selection in "Superlinear Returns", 2026-12-24, printed raw under the answer
    const line = extractFollowUps('It means the two are not proportional [0.1].\n\nFOLLOWUPS: How do the two causes, exponential growth and thresholds, produce this curve? Why does Graham say this is a feature of the world rather than of capitalism? What does he mean by a "step function" in returns?');
    expect(line.body).toBe("It means the two are not proportional [0.1].");
    expect(line.followUps).toEqual([
      "How do the two causes, exponential growth and thresholds, produce this curve?",
      "Why does Graham say this is a feature of the world rather than of capitalism?",
      'What does he mean by a "step function" in returns?',
    ]);
    for (const half of ["FOLLOWUPS:", "FOLLOWUPS: How", "**FOLLOWUPS:**"]) expect(extractFollowUps(`The answer.\n\n${half}`)).toEqual({ body: "The answer.", followUps: [] });
  });

  it("detects short bilingual English and Spanish turns accurately for natural voice switching", () => {
    expect(detectTextLang("¿Por qué falla?", "en")).toBe("es");
    expect(detectTextLang("Sí, claro, dime más sobre esto.", "en")).toBe("es");
    expect(detectTextLang("What does Seneca say about this?", "es")).toBe("en");
  });

  it("configures optional OpenAI gpt-4o-mini-tts natural voices safely and falls back cleanly on errors", async () => {
    // Minimal localStorage polyfill for Node vitest env
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
    });
    expect(CLOUD_VOICES.some(v => v.id === "marin")).toBe(true);
    setVoiceEngine("openai");
    setCloudVoice("cedar");
    expect(getVoiceEngine()).toBe("openai");
    expect(getCloudVoice()).toBe("cedar");
    // No OpenAI key yet -> stays off safely
    expect(shouldUseCloudTts()).toBe(false);

    setKey("openai", "sk-test-fake-key");
    expect(shouldUseCloudTts()).toBe(true);

    let sentBody: Record<string, unknown> = {};
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sentBody = JSON.parse(String(init?.body || "{}"));
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "audio/mpeg" } });
    }) as unknown as typeof fetch;

    const blob = await synthesizeCloudTts("Hola, this switches languages smoothly.", "cedar", undefined, mockFetch);
    expect(blob?.size).toBe(4);
    expect(sentBody.model).toBe("gpt-4o-mini-tts");
    expect(sentBody.voice).toBe("cedar");
    expect(String(sentBody.instructions || "")).toContain("Latin American Spanish");

    // Failed API call returns null cleanly so caller falls back to offline voice
    const failFetch = vi.fn(async () => new Response("err", { status: 429 })) as unknown as typeof fetch;
    expect(await synthesizeCloudTts("Hello", "marin", undefined, failFetch)).toBeNull();
    vi.unstubAllGlobals();
  });

  it("synthesizes Google Gemini 2.5 Flash TTS from 24kHz PCM16 into valid WAV and rejects unsafe external links", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
    });
    expect(GEMINI_VOICES.some(v => v.id === "Kore")).toBe(true);
    setVoiceEngine("gemini");
    setGeminiVoice("Zephyr");
    expect(getGeminiVoice()).toBe("Zephyr");
    // No Google key yet -> not active
    expect(activeCloudProvider()).toBeNull();

    setKey("gemini", "AIza-fake-test-key");
    expect(activeCloudProvider()).toBe("gemini");

    // 4 bytes = 2 Int16 samples -> 44-byte WAV header + 4 bytes data = 48 bytes
    const pcm = new Uint8Array([0, 0, 0xff, 0x3f]);
    const wav = pcm16ToWavBlob(pcm, 24000);
    expect(wav.type).toBe("audio/wav");
    expect(wav.size).toBe(48);

    const b64 = btoa(String.fromCharCode(...pcm));
    let sentUrl = "";
    let sentHeaders: Record<string, string> = {};
    let sentBody: Record<string, unknown> = {};
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      sentUrl = String(url);
      sentHeaders = (init?.headers ?? {}) as Record<string, string>;
      sentBody = JSON.parse(String(init?.body || "{}"));
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: b64 } }] } }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;

    const blob = await synthesizeGeminiTts("Hola, this switches languages smoothly.", "Zephyr", undefined, mockFetch);
    expect(blob?.type).toBe("audio/wav");
    expect(blob?.size).toBe(48);
    expect(sentUrl).toContain("gemini-2.5-flash-preview-tts:generateContent");
    expect(sentHeaders["x-goog-api-key"]).toBe("AIza-fake-test-key");
    const gen = sentBody.generationConfig as { speechConfig?: { voiceConfig?: { prebuiltVoiceConfig?: { voiceName?: string } } } };
    expect(gen?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName).toBe("Zephyr");

    // Non-https URLs are rejected by openExternal
    expect(await openExternal("javascript:alert(1)")).toBe(false);
    expect(await openExternal("http://insecure.example")).toBe(false);
    vi.unstubAllGlobals();
  });
});
