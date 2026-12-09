// Ad-free, zero-key live Web RAG grounding for Wiser lessons and Ask.
// On native desktop/Android, uses Rust native_web_search (Wikipedia + DuckDuckGo Instant Answer).
// In browser/WebView fallback, uses CORS-enabled Wikipedia Search API directly.
// Always fails open to [] when offline or timed out so Vicaria never blocks.

export interface WebHit {
  title: string;
  snippet: string;
  url: string;
  source: string;
}

const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function stripHtml(s: string): string {
  return s
    .replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseWikiSearch(json: unknown, host: string): WebHit[] {
  const items = (json as { query?: { search?: { title?: string; snippet?: string }[] } })?.query?.search;
  if (!Array.isArray(items)) return [];
  const out: WebHit[] = [];
  for (const it of items) {
    const title = typeof it?.title === "string" ? it.title.trim() : "";
    const snippet = typeof it?.snippet === "string" ? stripHtml(it.snippet) : "";
    if (!title || !snippet) continue;
    out.push({
      title,
      snippet: snippet.slice(0, 380),
      url: `https://${host}/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
      source: "Wikipedia",
    });
  }
  return out;
}

export async function searchWeb(
  query: string,
  lang = "en",
  limit = 3,
  f: typeof fetch = fetch,
): Promise<WebHit[]> {
  const q = query.trim().slice(0, 160);
  if (q.length < 2) return [];
  if (isTauri() && f === fetch) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const res = await invoke<WebHit[]>("native_web_search", { query: q, lang, limit });
      if (Array.isArray(res) && res.length) return res.slice(0, limit);
    } catch { /* fall through to direct Wikipedia fetch */ }
  }
  const host = lang.toLowerCase().startsWith("es") ? "es.wikipedia.org" : "en.wikipedia.org";
  const url = `https://${host}/w/api.php?action=query&list=search&srlimit=${Math.min(5, Math.max(1, limit))}&format=json&origin=*&srsearch=${encodeURIComponent(q)}`;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 2400);
  try {
    const r = await f(url, { signal: ac.signal });
    if (!r.ok) return [];
    return parseWikiSearch(await r.json(), host).slice(0, limit);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export function formatWebContext(hits: WebHit[]): string {
  if (!hits.length) return "";
  return hits
    .map(h => `- ${h.title} (${h.source}): ${h.snippet}${h.url ? ` [${h.url}]` : ""}`)
    .join("\n");
}
