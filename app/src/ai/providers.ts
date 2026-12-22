// AI providers: one streaming call for OpenAI-compatible chat completions and one for Anthropic messages.
// Requests go straight from the device to the provider with the reader's own key; nothing passes through a server.
// Only routes that pass the golden test (e2e/golden.mjs) are offered in Settings; see ROUTES.

export type Part = { type: "text"; text: string } | { type: "image"; mime: string; data: string }; // data: base64
export interface Msg { role: "system" | "user" | "assistant"; content: string | Part[] }
export interface Route {
  id: string;
  name: string;
  kind: "openai" | "anthropic" | "cli" | "chatgpt";
  base: string;        // e.g. https://api.deepseek.com
  model: string;
  vision: boolean;     // accepts images
  keyUrl: string;      // where a reader gets a key
  extra?: Record<string, unknown>; // body fields this route needs (e.g. thinking off)
  tokenKey?: "max_tokens" | "max_completion_tokens"; // the name of the output limit (OpenAI's newer models want the second)
  cheap?: RegExp;      // what a small, fast model of this provider is called, to choose one when the default is gone
}

export interface DetectedLocalTool {
  id: string;
  name: string;
  detail: string;
  model?: string | null;
}

// Local desktop plug-and-play routes (user's own signed-in CLI or Ollama; zero API key needed).
export const LOCAL_ROUTES: Route[] = [
  { id: "local-claude", name: "Claude (local)", kind: "cli", base: "", model: "claude", vision: false, keyUrl: "", cheap: /^haiku/ },
  { id: "local-codex", name: "ChatGPT / Codex (local)", kind: "cli", base: "", model: "codex", vision: false, keyUrl: "" },
  { id: "local-gemini", name: "Google Gemini (local)", kind: "cli", base: "", model: "gemini", vision: false, keyUrl: "" },
  { id: "local-grok", name: "Grok (local)", kind: "cli", base: "", model: "grok", vision: false, keyUrl: "" },
  { id: "local-ollama", name: "Ollama (local)", kind: "cli", base: "http://127.0.0.1:11434", model: "local", vision: false, keyUrl: "" },
];

// The reader's ChatGPT plan through Sign in with ChatGPT (ai/chatgpt.ts, src-tauri/src/siwc.rs): no key, in the desktop
// and Android apps. Its models come from the plan's own list after the sign-in.
export const CHATGPT: Route = { id: "chatgpt", name: "ChatGPT", kind: "chatgpt", base: "", model: "", vision: true, keyUrl: "" };
const chatgptSignedIn = () => lsGet("vic:ai:chatgpt") === "1";

// Infer the right provider from an API key's prefix so readers never have to hunt through a dropdown.
export function detectRouteFromKey(raw: string): string | null {
  const k = raw.trim();
  if (!k) return null;
  if (k.startsWith("sk-or-")) return "openrouter";
  if (k.startsWith("sk-ant-")) return "anthropic";
  if (k.startsWith("AIza")) return "gemini";
  if (k.startsWith("xai-")) return "xai";
  if (k.startsWith("sk-proj-") || k.startsWith("sk-svcacct-")) return "openai";
  return null;
}

export async function detectLocalTools(): Promise<DetectedLocalTool[]> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return [];
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<DetectedLocalTool[]>("native_ai_detect");
  } catch {
    return [];
  }
}
// The routes offered in Settings. Every one answers a browser directly (cross-origin requests allowed, checked with a
// preflight on 2026-11-23), so a key goes from this device to the provider and nowhere else. Model names change
// often: the model is a setting, and after a key is accepted the provider's own list is read so a retired name is
// replaced by a small current one (see pickModel).
export const ROUTES: Route[] = [
  // OpenRouter first: one sign in reaches Claude, GPT, Grok, Gemini and DeepSeek, paid by the reader's own credits. Its
  // "auto" router has no fixed price, so the default is a named small model (Claude Haiku: cheap, reads pictures).
  { id: "openrouter", name: "OpenRouter", kind: "openai", base: "https://openrouter.ai/api/v1", model: "anthropic/claude-haiku-5.5", vision: true, keyUrl: "https://openrouter.ai/keys", cheap: /haiku|flash|nano|mini/ },
  { id: "deepseek", name: "DeepSeek", kind: "openai", base: "https://api.deepseek.com", model: "deepseek-flash", vision: true, keyUrl: "https://platform.deepseek.com/api_keys", extra: { thinking: { type: "disabled" } }, cheap: /flash|chat/ },
  // straight from the provider, for readers who already hold a key there (names checked against OpenRouter's public list, 2026-11-23)
  { id: "openai", name: "OpenAI", kind: "openai", base: "https://api.openai.com/v1", model: "gpt-5-nano", vision: true, keyUrl: "https://platform.openai.com/api-keys", tokenKey: "max_completion_tokens", cheap: /nano|mini/ },
  { id: "anthropic", name: "Anthropic", kind: "anthropic", base: "https://api.anthropic.com", model: "claude-haiku-5-5", vision: true, keyUrl: "https://console.anthropic.com/settings/keys", cheap: /haiku/ },
  { id: "gemini", name: "Google Gemini", kind: "openai", base: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-flash-lite-latest", vision: true, keyUrl: "https://aistudio.google.com/apikey", cheap: /flash-lite|flash/ },
  { id: "xai", name: "xAI", kind: "openai", base: "https://api.x.ai/v1", model: "grok-4.3", vision: true, keyUrl: "https://console.x.ai", cheap: /fast|mini|4\.3/ },
];

export class AiError extends Error {
  constructor(message: string, public kind: "key" | "quota" | "network" | "provider" | "cancelled", public status?: number) { super(message); }
}
export interface StreamOpts { signal?: AbortSignal; onText?: (delta: string, all: string) => void; maxTokens?: number; json?: boolean; fetch?: typeof fetch }
export interface Result { text: string; usage?: { input: number; output: number }; ms: number; firstMs?: number }

// Server-sent events: yields the data payload of each event, across chunk boundaries
export async function* sse(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader(), td = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += td.decode(value, { stream: true });
    let i: number;
    while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
      const ev = buf.slice(0, i); buf = buf.slice(i).replace(/^\r?\n\r?\n/, "");
      const data = ev.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5).replace(/^ /, "")).join("\n");
      if (data) yield data;
    }
    if (done) { const data = buf.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5).replace(/^ /, "")).join("\n"); if (data) yield data; return; }
  }
}

function openaiBody(r: Route, msgs: Msg[], o: StreamOpts) {
  const messages = msgs.map(m => ({ role: m.role, content: typeof m.content === "string" ? m.content : m.content.map(p => p.type === "text" ? { type: "text", text: p.text } : { type: "image_url", image_url: { url: `data:${p.mime};base64,${p.data}` } }) }));
  return { model: r.model, messages, stream: true, stream_options: { include_usage: true }, ...(o.maxTokens ? { [r.tokenKey ?? "max_tokens"]: o.maxTokens } : {}), ...(o.json ? { response_format: { type: "json_object" } } : {}), ...r.extra };
}
function anthropicBody(r: Route, msgs: Msg[], o: StreamOpts) {
  const system = msgs.filter(m => m.role === "system").map(m => typeof m.content === "string" ? m.content : m.content.map(p => p.type === "text" ? p.text : "").join("")).join("\n\n");
  const messages = msgs.filter(m => m.role !== "system").map(m => ({ role: m.role, content: typeof m.content === "string" ? m.content : m.content.map(p => p.type === "text" ? { type: "text", text: p.text } : { type: "image", source: { type: "base64", media_type: p.mime, data: p.data } }) }));
  return { model: r.model, system, messages, stream: true, max_tokens: o.maxTokens ?? 4096, ...r.extra };
}

export async function stream(r: Route, key: string, msgs: Msg[], o: StreamOpts = {}): Promise<Result> {
  const t0 = performance.now();
  if (r.kind === "chatgpt") {
    const m = await import("./chatgpt");
    let model = r.model;
    if (!model) { // signed in on another screen, or the list never came: the plan's usual model
      const list = await m.chatgptModels(); model = pickPlanModel(list, "", r.cheap);
      if (!model) throw new AiError("ChatGPT lists no model for this plan.", "provider");
      setModel(r.id, model);
    }
    return m.streamChatGPT({ ...r, model }, msgs, o, t0);
  }
  if (r.kind === "cli") {
    const sys = msgs.filter(m => m.role === "system").map(m => typeof m.content === "string" ? m.content : m.content.map(p => p.type === "text" ? p.text : "").join("")).join("\n\n");
    const prompt = msgs.filter(m => m.role !== "system").map(m => {
      const txt = typeof m.content === "string" ? m.content : m.content.map(p => p.type === "text" ? p.text : "[image]").join("");
      return `${m.role === "user" ? "User" : "Assistant"}:\n${txt}`;
    }).join("\n\n");
    const reqId = `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    let text = "", firstMs: number | undefined;
    let unlisten: (() => void) | null = null;
    try {
      const [{ invoke }, { listen }] = await Promise.all([import("@tauri-apps/api/core"), import("@tauri-apps/api/event")]);
      unlisten = await listen<{ reqId: string; delta: string }>("native-ai-chunk", ev => {
        if (ev.payload.reqId !== reqId) return;
        if (firstMs === undefined) firstMs = performance.now() - t0;
        text += ev.payload.delta;
        o.onText?.(ev.payload.delta, text);
      });
      const out = await invoke<string>("native_ai_ask", { tool: r.id, reqId, system: sys, prompt, model: r.model || null });
      if (!text && out) { text = out; o.onText?.(out, out); }
      return { text, ms: performance.now() - t0, firstMs };
    } catch (e) {
      if (o.signal?.aborted) throw new AiError("Stopped.", "cancelled");
      throw new AiError(String((e as Error)?.message ?? e) || `Could not reach ${r.name}.`, "provider");
    } finally {
      unlisten?.();
    }
  }
  const f = o.fetch ?? fetch;
  const url = r.kind === "openai" ? `${r.base}/chat/completions` : `${r.base}/v1/messages`;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (r.kind === "openai") headers.authorization = `Bearer ${key}`;
  else { headers["x-api-key"] = key; headers["anthropic-version"] = "2023-06-01"; headers["anthropic-dangerous-direct-browser-access"] = "true"; }
  const send = (x: Route) => f(url, { method: "POST", headers, body: JSON.stringify(x.kind === "openai" ? openaiBody(x, msgs, o) : anthropicBody(x, msgs, o)), signal: o.signal });
  let res: Response;
  try {
    res = await send(r);
    // a model that does not know one of the extra fields (a reasoning setting, a thinking switch) is asked again without them
    if (res.status === 400 && r.extra) { const detail = await res.clone().text().catch(() => ""); if (/unsupported|unknown|not supported|unrecognized|extra inputs/i.test(detail)) res = await send({ ...r, extra: undefined }); }
  }
  catch (e) { if (o.signal?.aborted) throw new AiError("Stopped.", "cancelled"); throw new AiError(`Could not reach ${r.name}. Check the connection.`, "network"); }
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    const msg = (() => { try { const j = JSON.parse(detail); return j.error?.message || j.message || ""; } catch { return ""; } })();
    if (res.status === 401 || res.status === 403) throw new AiError(`${r.name} did not accept the key.`, "key", res.status);
    if (res.status === 402 || res.status === 429) throw new AiError(res.status === 402 ? `${r.name} says the account has no balance left.` : `${r.name} is busy or the limit was reached. Try again in a moment.`, "quota", res.status);
    throw new AiError(`${r.name} returned an error${msg ? `: ${msg}` : ` (${res.status})`}.`, "provider", res.status);
  }
  let text = "", firstMs: number | undefined, usage: Result["usage"];
  try {
    for await (const data of sse(res.body)) {
      if (data === "[DONE]") break;
      let j: any; try { j = JSON.parse(data); } catch { continue; }
      let delta = "";
      if (r.kind === "openai") {
        delta = j.choices?.[0]?.delta?.content ?? "";
        if (j.usage) usage = { input: j.usage.prompt_tokens ?? 0, output: j.usage.completion_tokens ?? 0 };
        if (j.error) throw new AiError(`${r.name}: ${j.error.message || "error"}`, "provider");
      } else {
        if (j.type === "content_block_delta" && j.delta?.type === "text_delta") delta = j.delta.text;
        if (j.type === "message_start") usage = { input: j.message?.usage?.input_tokens ?? 0, output: 0 };
        if (j.type === "message_delta" && j.usage) usage = { input: usage?.input ?? 0, output: j.usage.output_tokens ?? 0 };
        if (j.type === "error") throw new AiError(`${r.name}: ${j.error?.message || "error"}`, "provider");
      }
      if (delta) { if (firstMs === undefined) firstMs = performance.now() - t0; text += delta; o.onText?.(delta, text); }
    }
  } catch (e) {
    if (o.signal?.aborted) throw new AiError("Stopped.", "cancelled");
    if (e instanceof AiError) throw e;
    throw new AiError(`The answer from ${r.name} was cut off. Try again.`, "network");
  }
  return { text, usage, ms: performance.now() - t0, firstMs };
}

// The reader's keys stay on this device (never synced, never in backups or sync files).
const KEY = (id: string) => `vic:aikey:${id}`;
const lsGet = (k: string) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };
const lsSet = (k: string, v: string) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* private mode: the setting lasts until the page closes */ } };
export const getKey = (id: string) => lsGet(KEY(id));
export const setKey = (id: string, key: string) => lsSet(KEY(id), key.trim());
export const baseRoute = (id: string) => id === CHATGPT.id ? CHATGPT : ROUTES.find(r => r.id === id) ?? LOCAL_ROUTES.find(r => r.id === id);
// a route with the reader's own model applied
export function routeById(id: string): Route | undefined {
  const r = baseRoute(id); if (!r) return undefined;
  const model = lsGet(`vic:aimodel:${id}`) || r.model;
  // a model the provider lists as text only never gets a picture (DeepSeek's Pro, say, while its Flash reads them)
  const known = cachedModels(id).find(m => m.id === model);
  return { ...r, model, ...(known?.vision === false ? { vision: false } : {}) };
}
export const setModel = (id: string, model: string) => lsSet(`vic:aimodel:${id}`, model.trim());
export const setActive = (id: string) => lsSet("vic:ai:active", id);
export const getLocalEnabled = () => lsGet("vic:ai:local");
export const setLocalEnabled = (id: string, model?: string | null) => {
  lsSet("vic:ai:local", id);
  if (id && model) setModel(id, model);
  if (id) setActive(id);
};
export const hasKey = (id: string) => !!getKey(id);
// the provider in use: the one the reader chose (local CLI or API key), else the first configured
export function activeRoute(): { route: Route; key: string } | null {
  const pref = lsGet("vic:ai:active");
  if (chatgptSignedIn() && (pref === CHATGPT.id || !pref)) return { route: routeById(CHATGPT.id)!, key: "chatgpt" };
  const localId = getLocalEnabled();
  if (localId && (pref === localId || !pref)) {
    const lr = routeById(localId);
    if (lr) return { route: lr, key: "local" };
  }
  const order = [...ROUTES].sort((a, b) => (a.id === pref ? -1 : 0) - (b.id === pref ? -1 : 0));
  for (const b of order) { const k = getKey(b.id); if (k) { const route = routeById(b.id)!; if (route.model) return { route, key: k }; } }
  if (localId) {
    const lr = routeById(localId);
    if (lr) return { route: lr, key: "local" };
  }
  return null;
}

// ---- the provider's own list of models ----
// What a key can use, by name, so nobody types a model id. Providers describe models differently: DeepSeek and
// OpenRouter give a display name and input modalities, Anthropic a display_name, Gemini displayName, OpenAI only ids.
export interface ModelInfo { id: string; name: string; vision?: boolean; isDefault?: boolean }
const NOT_CHAT = /embed|image|audio|tts|whisper|moderation|realtime|search|transcribe|dall-e|davinci|babbage|guard|rerank|computer-use/i;
export async function listModelInfo(r: Route, key: string, f: typeof fetch = fetch): Promise<ModelInfo[]> {
  const url = r.kind === "openai" ? `${r.base}/models` : `${r.base}/v1/models?limit=100`;
  const headers: Record<string, string> = r.kind === "openai" ? { authorization: `Bearer ${key}` } : { "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" };
  const res = await f(url, { headers }); if (!res.ok) return [];
  type Raw = { id?: string; name?: string; display_name?: string; displayName?: string; input_modalities?: string[]; architecture?: { input_modalities?: string[] } };
  const j = await res.json().catch(() => null) as { data?: Raw[]; models?: Raw[] } | null;
  const seen = new Set<string>(), out: ModelInfo[] = [];
  for (const m of [...(j?.data ?? []), ...(j?.models ?? [])]) {
    const id = (m.id ?? m.name ?? "").replace(/^models\//, "");
    if (!id || seen.has(id) || NOT_CHAT.test(id)) continue;
    seen.add(id);
    const mods = m.input_modalities ?? m.architecture?.input_modalities;
    const name = (m.display_name ?? m.displayName ?? (m.id ? m.name : undefined) ?? id).trim();
    out.push({ id, name, ...(mods ? { vision: mods.includes("image") } : {}) });
  }
  return out;
}
// What the reader's plan includes, asked of its own client on this computer (Claude Code, Codex, agy, the Gemini CLI,
// Ollama) the way the client's model menu does; nothing is sent to a model. Empty outside the desktop apps.
export async function listLocalModels(id: string): Promise<ModelInfo[]> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  const list = await invoke<{ id: string; name: string; isDefault?: boolean }[]>("native_ai_models", { tool: id });
  return list.map(m => ({ id: m.id, name: m.name, ...(m.isDefault ? { isDefault: true } : {}) }));
}
export async function listModels(r: Route, key: string, f: typeof fetch = fetch): Promise<string[]> {
  return (await listModelInfo(r, key, f)).map(m => m.id);
}
// the last list each provider gave, kept a day, so Settings shows the menu at once and refreshes it quietly
const MODELS = (id: string) => `vic:aimodels:${id}`;
export function cachedModels(id: string): ModelInfo[] {
  try { return (JSON.parse(lsGet(MODELS(id)) || "null")?.list as ModelInfo[] | undefined) ?? []; } catch { return []; }
}
export const modelsFresh = (id: string) => { try { return Date.now() - (JSON.parse(lsGet(MODELS(id)) || "null")?.at ?? 0) < 86400e3; } catch { return false; } };
export const saveModels = (id: string, list: ModelInfo[]) => lsSet(MODELS(id), list.length ? JSON.stringify({ at: Date.now(), list }) : "");
// a plan's model: the reader's choice while the plan still has it, else a fast one (Haiku), else the one the client
// itself would use, else the first it lists
export function pickPlanModel(list: ModelInfo[], current: string, cheap?: RegExp): string {
  if (!list.length || list.some(m => m.id === current)) return current;
  return (cheap && list.find(m => cheap.test(m.id)) || list.find(m => m.isDefault) || list[0]).id;
}
// keep the model if the provider still has it; else the newest-looking small one; else the first
export function pickModel(ids: string[], current: string, cheap?: RegExp): string {
  if (!ids.length || ids.includes(current)) return current;
  if (!cheap) return current || ids[0];
  const small = cheap ? ids.filter(i => cheap.test(i) && !/embed|image|audio|tts|whisper|moderation|vision|realtime|search|transcribe|preview/i.test(i)) : [];
  return (small.sort().reverse()[0]) ?? ids[0];
}
