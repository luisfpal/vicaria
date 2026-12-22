// Sign in with ChatGPT in the apps (src-tauri/src/siwc.rs): the reader's ChatGPT plan answers, with no API key. The
// tokens stay in the native side; this file starts the sign-in, asks, and turns OpenAI's plan errors into words.
import { AiError, type Msg, type Result, type Route, type StreamOpts, type ModelInfo } from "./providers";

const native = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}
export interface ChatGPTStatus { signedIn: boolean; name?: string | null; email?: string | null }

// the sign-in needs a loopback address the system browser returns to: the desktop and Android apps have one, a web page does not
export const chatgptAvailable = () => native();
// where OpenAI asks apps to send people to see and manage their plan's usage
export const USAGE_URL = "https://chatgpt.com/settings/usage";
// remembered so the active route is known at once, without asking the native side on every question
const ON = "vic:ai:chatgpt";
export const chatgptOn = () => { try { return localStorage.getItem(ON) === "1"; } catch { return false; } };
const remember = (on: boolean) => { try { if (on) localStorage.setItem(ON, "1"); else localStorage.removeItem(ON); } catch { /* private mode */ } };

export async function chatgptStatus(): Promise<ChatGPTStatus> {
  if (!native()) return { signedIn: false };
  // an older app without this command answers nothing: that reader is simply not signed in
  const s = (await invoke<ChatGPTStatus | null>("chatgpt_status").catch(() => null)) ?? { signedIn: false };
  remember(!!s.signedIn);
  return s;
}

// Opens OpenAI's sign-in in the system browser and waits for the reader to come back (ten minutes at most).
export async function signInChatGPT(): Promise<ChatGPTStatus> {
  try {
    const url = await invoke<string>("chatgpt_begin");
    // the desktop apps open the browser themselves; Android hands the address to the system browser
    const links = (window as unknown as { VicariaLinks?: { open(u: string): boolean } }).VicariaLinks;
    if (links && !links.open(url)) throw new Error("chatgpt:auth:no browser");
    const s = await invoke<ChatGPTStatus>("chatgpt_finish");
    remember(s.signedIn);
    return s;
  } catch (e) { throw toAiError(e); }
}
export const cancelSignIn = () => invoke("chatgpt_cancel").catch(() => {});
export async function signOutChatGPT() { remember(false); await invoke("chatgpt_sign_out").catch(() => {}); }

export async function chatgptModels(): Promise<ModelInfo[]> {
  try {
    const list = await invoke<{ id: string; name: string; isDefault?: boolean }[]>("chatgpt_models");
    return list.map(m => ({ id: m.id, name: m.name, vision: true, ...(m.isDefault ? { isDefault: true } : {}) }));
  } catch (e) { throw toAiError(e); }
}

// what OpenAI's errors mean to a reader; the codes come from siwc.rs
export function toAiError(e: unknown): AiError {
  if (e instanceof AiError) return e;
  const s = String((e as Error)?.message ?? e);
  const [, code = "", ...rest] = s.split(":"), detail = rest.join(":");
  if (code === "limit") return new AiError("Your ChatGPT plan has reached its limit for now. It resets on its own; your ChatGPT usage settings say when.", "quota", 429);
  if (code === "signin") { remember(false); return new AiError("ChatGPT needs you to sign in again (Settings, Ask about what you read).", "key", 401); }
  if (code === "eligible") return new AiError("This ChatGPT account's plan cannot be used in other apps. Plus, Pro, Go and Business plans can.", "key", 403);
  if (code === "noplan") return new AiError("You signed in, but did not allow Vicaria to use your ChatGPT plan. Sign in again and allow it.", "key", 403);
  if (code === "denied") return new AiError("The sign-in was cancelled.", "cancelled");
  if (code === "timeout") return new AiError("The sign-in took too long. Try again.", "network");
  if (code === "unavailable") return new AiError("ChatGPT cannot answer right now. Try again in a moment.", "provider", 503);
  if (code === "network" || code === "cut") return new AiError(code === "cut" ? "The answer from ChatGPT was cut off. Try again." : "Could not reach ChatGPT. Check the connection.", "network");
  if (code === "stopped") return new AiError("Stopped.", "cancelled");
  if (code === "http") { const [st, ...m] = detail.split(":"); return new AiError(`ChatGPT returned an error: ${m.join(":") || st}.`, "provider", +st || undefined); }
  return new AiError(code === "auth" ? `The sign-in did not finish: ${detail}.` : s, "provider");
}

// The Responses API wants instructions apart and the conversation as typed items.
export function responsesInput(msgs: Msg[]) {
  const text = (c: Msg["content"]) => typeof c === "string" ? c : c.map(p => p.type === "text" ? p.text : "").join("");
  const instructions = msgs.filter(m => m.role === "system").map(m => text(m.content)).join("\n\n");
  const input = msgs.filter(m => m.role !== "system").map(m => m.role === "assistant"
    ? { role: "assistant", content: [{ type: "output_text", text: text(m.content) }] }
    : { role: "user", content: typeof m.content === "string" ? [{ type: "input_text", text: m.content }] : m.content.map(p => p.type === "text" ? { type: "input_text", text: p.text } : { type: "input_image", image_url: `data:${p.mime};base64,${p.data}` }) });
  return { instructions, input };
}

export async function streamChatGPT(r: Route, msgs: Msg[], o: StreamOpts, t0: number): Promise<Result> {
  const reqId = `gpt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const { instructions, input } = responsesInput(msgs);
  let text = "", firstMs: number | undefined, unlisten: (() => void) | null = null;
  const stop = () => { void invoke("chatgpt_stop", { reqId }).catch(() => {}); };
  o.signal?.addEventListener("abort", stop, { once: true });
  try {
    const { listen } = await import("@tauri-apps/api/event");
    unlisten = await listen<{ reqId: string; delta: string }>("native-ai-chunk", ev => {
      if (ev.payload.reqId !== reqId || o.signal?.aborted) return;
      if (firstMs === undefined) firstMs = performance.now() - t0;
      text += ev.payload.delta; o.onText?.(ev.payload.delta, text);
    });
    const out = await invoke<string>("chatgpt_ask", { reqId, model: r.model, instructions, input, json: !!o.json });
    if (o.signal?.aborted) throw new AiError("Stopped.", "cancelled");
    if (!text && out) { text = out; o.onText?.(out, out); }
    return { text, ms: performance.now() - t0, firstMs };
  } catch (e) {
    if (o.signal?.aborted) throw new AiError("Stopped.", "cancelled");
    throw toAiError(e);
  } finally { unlisten?.(); o.signal?.removeEventListener("abort", stop); }
}
