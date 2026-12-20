// "Sign in with OpenRouter": OpenRouter's own PKCE flow hands back an ordinary API key for the reader's account, which is
// then stored on this device like any pasted key. No sign-in token is kept and nothing runs on a server of ours.
// On desktop and Android (Tauri), the flow opens the system browser (so saved passwords/passkeys work) and returns to a
// local loopback listener in src-tauri/src/siwc.rs.
const VERIFIER = "vic:or:verifier";
const b64url = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const challengeOf = async (verifier: string) => b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));

const native = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** Open an HTTPS URL in the user's real system browser (Chrome/Safari/etc.) so saved passwords and logins work. */
export async function openExternal(url: string): Promise<boolean> {
  if (!/^https:\/\//i.test(url)) return false;
  const links = (window as unknown as { VicariaLinks?: { open(u: string): boolean } }).VicariaLinks;
  if (links) return links.open(url);
  if (native()) {
    try { await invoke("open_external_url", { url }); return true; } catch { /* fall through */ }
  }
  window.open(url, "_blank", "noopener,noreferrer");
  return true;
}

export async function startConnect(callback: string): Promise<void> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)).buffer);
  sessionStorage.setItem(VERIFIER, verifier);
  location.href = `https://openrouter.ai/auth?callback_url=${encodeURIComponent(callback)}&code_challenge=${await challengeOf(verifier)}&code_challenge_method=S256`;
}

/** Native desktop & Android PKCE sign-in via system browser + loopback callback. */
export async function nativeConnect(): Promise<string> {
  const url = await invoke<string>("openrouter_begin");
  const links = (window as unknown as { VicariaLinks?: { open(u: string): boolean } }).VicariaLinks;
  if (links && !links.open(url)) throw new Error("openrouter:auth:no browser");
  return invoke<string>("openrouter_finish");
}

export const cancelNativeConnect = () => invoke("openrouter_cancel").catch(() => {});

// the code OpenRouter put in the address when it sent the reader back, if there is one to finish
export const pendingCode = (): string | null => { try { return sessionStorage.getItem(VERIFIER) ? new URLSearchParams(location.search).get("code") : null; } catch { return null; } };
export async function finishConnect(code: string, f: typeof fetch = fetch): Promise<string | null> {
  const verifier = sessionStorage.getItem(VERIFIER); sessionStorage.removeItem(VERIFIER);
  if (!verifier) return null;
  const res = await f("https://openrouter.ai/api/v1/auth/keys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }) });
  if (!res.ok) return null;
  const j = await res.json().catch(() => null) as { key?: string } | null;
  return typeof j?.key === "string" && j.key ? j.key : null;
}
