import "../core/i18n-more";
import { t } from "../core/i18n";
import { lang } from "../core/i18n";
import { isNative } from "./platform";
import { books, go, setLibrary, toast } from "./state";
import { persist } from "./importer";
import { listBooks } from "../core/read";

// One way to turn a YouTube link into a saved video (Discover, Android Share, and "Get the transcript" again):
// captions through the app's own network stack, then Gemini when the reader has it, then a watch-first card.
export async function fetchVideoEpub(url: string) {
  const mod = await import("../core/article");
  const ytAi = await import("../ai/youtube");
  const native = isNative();
  const invoke = async <T,>(cmd: string, args: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args);
  const fetchText = async (u: string) => {
    if (native) return invoke<string>("native_fetch_text", { url: u });
    const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  };
  const fetchBytes = async (u: string) => {
    try {
      if (native) return new Uint8Array(await invoke<ArrayBuffer>("native_fetch_bytes", { url: u }));
      const r = await fetch(u, { signal: AbortSignal.timeout(10000) });
      return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
    } catch { return null; }
  };
  return mod.fetchArticleEpub(url, fetchText, {
    allowWatchOnly: true,
    ...(native ? { player: (id: string) => invoke<string>("native_youtube_player", { videoId: id, clientVersion: mod.YOUTUBE_CLIENT }) } : {}),
    ...(ytAi.canWatchYouTubeWithGemini() ? { transcribeVideo: (id: string, meta: { title?: string; author?: string }) => ytAi.transcribeYouTubeWithGemini(id, meta, lang) } : {}),
    fetchBytes,
  });
}

// A video saved without its words, fetched again: when the transcript comes, the new copy takes the old one's place
// (the old one goes to the trash, where it can be restored). The new id, or null when YouTube still holds it back.
export async function replaceWithTranscript(url: string, oldId: string): Promise<string | null> {
  const r = await fetchVideoEpub(url);
  if (r.watchOnly) { toast(t("video.stillNoTranscript"), { ms: 8000 }); return null; }
  const fresh = await books.call("importFile", [new Uint8Array(r.bytes).buffer as ArrayBuffer, r.filename]);
  await books.call("trash", [oldId]);
  setLibrary(await listBooks()); void persist();
  toast(t("video.transcriptAdded"));
  return fresh.id;
}

// "Get the transcript" on a video saved without one: the new copy opens in place of the old
export async function retryTranscript(url: string, oldId: string): Promise<void> {
  try {
    const fresh = await replaceWithTranscript(url, oldId);
    if (fresh) go(`/book/${fresh}`, true);
  } catch (e) {
    const { articleProblem } = await import("./article-problem");
    toast(articleProblem(e), { ms: 8000 });
  }
}
