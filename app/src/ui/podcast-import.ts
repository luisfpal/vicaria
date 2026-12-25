// One way to save a podcast episode (Discover, Android Share, a pasted link) and to write its transcript afterwards.
// The apps read the feed and the audio through their own network stack (no CORS, many redirects); the web version uses
// plain fetch, which Apple's directory and most feeds answer. Spotify does not: its page comes as an article's does.
import "../core/i18n-more";
import { t } from "../core/i18n";
import { isNative } from "./platform";
import { books, go, setLibrary, toast } from "./state";
import { persist } from "./importer";
import { listBooks } from "../core/read";
import type { Cue, Episode } from "../core/podcast-source";

export interface AudioRange { total: number; bytes: Uint8Array }

const invoke = async <T,>(cmd: string, args: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args);

export async function fetchText(u: string): Promise<string> {
  if (isNative()) return invoke<string>("native_fetch_text", { url: u });
  if (u.startsWith("https://open.spotify.com/")) return (await import("../core/web-fetch")).webFetchText(u);
  const r = await fetch(u, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

export async function fetchRange(url: string, start: number, end: number): Promise<AudioRange> {
  if (isNative()) {
    const buf = new Uint8Array(await invoke<ArrayBuffer>("native_fetch_range", { url, start, end }));
    const total = Number(new DataView(buf.buffer, buf.byteOffset, 8).getBigUint64(0, true));
    return { total, bytes: buf.subarray(8) };
  }
  const r = await fetch(url, { headers: { range: `bytes=${start}-${end}` } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const total = Number((r.headers.get("content-range") || "").split("/")[1] || r.headers.get("content-length") || 0);
  return { total, bytes: new Uint8Array(await r.arrayBuffer()).subarray(0, end - start + 1) };
}

// a long show's feed (Founders: 6.4 MB, 400 episodes) is read from its start, where the newest episodes are
export const fetchFeed = async (url: string) => new TextDecoder().decode((await fetchRange(url, 0, 24 * 1024 * 1024 - 1)).bytes);

const fetchBytes = async (u: string) => {
  try {
    if (isNative()) return new Uint8Array(await invoke<ArrayBuffer>("native_fetch_bytes", { url: u }));
    const r = await fetch(u, { signal: AbortSignal.timeout(10000) });
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  } catch { return null; }
};

export async function fetchPodcastEpub(url: string, transcribePodcast?: (ep: Episode) => Promise<Cue[]>) {
  const mod = await import("../core/article");
  return mod.fetchArticleEpub(url, fetchText, { allowMedia: true, fetchFeed, fetchBytes, ...(transcribePodcast ? { transcribePodcast } : {}) });
}

// --- writing a transcript on the device ------------------------------------------------------------------------

// The apps write it with the transcript model (asr.rs); the first time, one tap fetches the model. On mobile data an
// episode's audio is not fetched unasked.
export type JobState =
  | { kind: "writing"; pct: number; waiting?: boolean }
  | { kind: "model"; pct: number; waiting?: boolean }
  | { kind: "needsModel"; size: number }
  | { kind: "waitsWifi" }
  | { kind: "failed"; why?: string }
  | { kind: "noEngine" }
  | { kind: "idle" };
interface Job { state: JobState; running?: Promise<void> }
const jobs = new Map<string, Job>();
const listeners = new Set<() => void>();
const emit = () => { for (const f of listeners) f(); };
export const onJobs = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

const asr = () => import("../models/native-asr");
const pctOf = (got: number, total: number) => Math.min(99, Math.floor(100 * got / Math.max(1, total)));
// the same file under a query an ad tracker changes on every request
const keyOf = (audioUrl: string) => { let h = 2166136261; for (const c of audioUrl.split("?")[0]) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(36); };

export async function jobState(sourceUrl: string): Promise<JobState> {
  const j = jobs.get(sourceUrl);
  if (j) return j.state;
  const { asrModel } = await asr();
  if (!asrModel.on()) return { kind: "noEngine" };
  await asrModel.init();
  if (!asrModel.on()) return { kind: "noEngine" };
  const p = asrModel.progress();
  if (p.status === "downloading") return { kind: "model", pct: pctOf(p.got, p.total), waiting: !!p.error };
  // a download the reader started and the app stopped (closed, killed) carries on by itself, as the writing does
  if (p.status !== "done" && !(p.got > 0)) return { kind: "needsModel", size: p.total - p.got };
  return (await import("../models/client")).metered() ? { kind: "waitsWifi" } : { kind: "idle" };
}

// Write the transcript of a saved episode, then put the new copy in the old one's place (the old one goes to the
// trash, where it can be restored). The episode's file and the pieces already written are kept on the device, so a
// second try (or the app opened again) carries on where the first stopped.
export function writeTranscript(sourceUrl: string, oldId: string): void {
  const j: Job = jobs.get(sourceUrl) ?? { state: { kind: "writing", pct: 0 } };
  if (j.running) return;
  jobs.set(sourceUrl, j);
  const set = (s: JobState) => { j.state = s; emit(); };
  j.running = (async () => {
    const { asrModel, onAsrJob, transcribeOnDevice } = await asr();
    if (!asrModel.on()) { set({ kind: "noEngine" }); return; }
    await asrModel.init();
    if (asrModel.progress().status !== "done") {
      // a lost connection is waited out by the app (dl.rs) and shown as waiting, never as a failure
      const show = () => { const p = asrModel.progress(); set({ kind: "model", pct: pctOf(p.got, p.total), waiting: p.status === "downloading" && !!p.error }); };
      const off = asrModel.subscribe(show);
      show();
      await asrModel.start();
      off();
      const p = asrModel.progress();
      if (p.status !== "done") { set({ kind: "failed", why: p.error ?? undefined }); return; }
    }
    set({ kind: "writing", pct: 0 });
    let key = "";
    // the file comes first (a tenth of the bar), then the words, then the connected AI's reading (the last twentieth)
    const offJob = await onAsrJob(p => {
      if (p.key !== key) return;
      if (p.phase === "waiting") set({ kind: "writing", pct: pctOf(p.done, p.total * 10), waiting: true });
      else set({ kind: "writing", pct: p.phase === "audio" ? pctOf(p.done, p.total * 10) : 10 + Math.floor(0.85 * pctOf(p.done, p.total)) });
    });
    try {
      const [{ wordsToCues }, { readThrough }] = await Promise.all([import("../core/spoken"), import("../ai/read-through")]);
      const r = await fetchPodcastEpub(sourceUrl, async ep => {
        key = keyOf(ep.audioUrl);
        const cues = wordsToCues(await transcribeOnDevice(key, ep.audioUrl));
        return readThrough(cues, ep, (done, of) => set({ kind: "writing", pct: 95 + Math.floor(5 * done / of) }));
      });
      const fresh = await books.call("importFile", [new Uint8Array(r.bytes).buffer as ArrayBuffer, r.filename]);
      setLibrary(await listBooks()); void persist();
      void import("./podcast-player").then(m => m.retarget(oldId, fresh.id)).catch(() => {});
      jobs.delete(sourceUrl); emit();
      toast(t("video.transcriptAdded"));
      if (location.pathname.endsWith(`/book/${oldId}`)) go(`/book/${fresh.id}`, true);
    } catch (e) {
      console.warn("transcript", e);
      set({ kind: "failed", why: String((e as Error)?.message ?? e).slice(0, 160) });
    } finally { offJob(); j.running = undefined; }
  })();
}
