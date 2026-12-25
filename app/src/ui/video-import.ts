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
    return (await import("../core/web-fetch")).webFetchText(u);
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
export async function replaceWithTranscript(url: string): Promise<string | null> {
  const r = await fetchVideoEpub(url);
  if (r.watchOnly) { toast(t("video.stillNoTranscript"), { ms: 8000 }); return null; }
  const fresh = await books.call("importFile", [new Uint8Array(r.bytes).buffer as ArrayBuffer, r.filename]);
  setLibrary(await listBooks()); void persist();
  toast(t("video.transcriptAdded"));
  return fresh.id;
}

// "Get the transcript" on a video saved without one: the new copy opens in place of the old
export async function retryTranscript(url: string, oldId: string): Promise<void> {
  try {
    const fresh = await replaceWithTranscript(url);
    if (fresh) go(`/book/${fresh}`, true);
  } catch (e) {
    const { articleProblem } = await import("./article-problem");
    toast(articleProblem(e), { ms: 8000 });
  }
}

// Older versions could save a video's words translated: the first captions YouTube listed, or a dubbed track. When an
// item's words are not in the language of its title (or of the reader, when the title does not tell), they are asked for
// once more, and only words in another language than the saved ones take their place. Marks are never moved unasked.
export async function healLanguage(b: { id: string; title: string; language?: string; sourceUrl?: string }): Promise<void> {
  const key = `vic:spoken:${b.id}`, two = (s = "") => s.split(/[-_]/)[0].toLowerCase(), saved = two(b.language);
  if (!b.sourceUrl || !saved || !navigator.onLine || localStorage.getItem(key)) return;
  const { detectVideoLang } = await import("../core/article");
  if ((detectVideoLang(b.title) || lang) === saved) return;
  const r = await fetchVideoEpub(b.sourceUrl).catch(() => null); if (!r) return; // no network: asked again next time
  localStorage.setItem(key, "1");
  if (r.watchOnly || !r.lang || two(r.lang) === saved) return;
  const swap = async () => {
    const fresh = await books.call("importFile", [new Uint8Array(r.bytes).buffer as ArrayBuffer, r.filename]);
    localStorage.setItem(`vic:spoken:${fresh.id}`, "1"); setLibrary(await listBooks()); void persist();
    if (location.pathname.includes(b.id)) go(`/book/${fresh.id}`, true);
  };
  const [{ bookOps }, { foldMarks }] = await Promise.all([import("../core/ops"), import("../core/marks")]);
  if (!foldMarks(await bookOps(b.id), b.id).length) return swap();
  toast(t("video.otherLanguage"), { ms: 12000, action: { label: t("importer.replace"), run: () => void swap() } });
}
