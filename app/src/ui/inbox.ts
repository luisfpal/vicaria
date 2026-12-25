// Links shared to Vicaria wait here, on disk, until each one is in the library. Ten videos shared in a minute, the app
// closed after each, a lost connection, Android taking the memory back: what was not finished starts again the next
// time the app opens. An entry leaves the list only when its item is saved, or when the reader was told why it cannot be.
import "../core/i18n-more";
import { t } from "../core/i18n";
import { get, put } from "../core/idb";
import { listBooks } from "../core/read";
import { sourceKey } from "../core/source-key";
import { whileBusy } from "../core/busy";
import { persist } from "./importer";
import { books, dismiss, go, library, route, setLibrary, toast, toasts } from "./state";

// quiet: the reader is elsewhere (shared from another app, or asked for by a paired iPad or iPhone, errands.ts), so the
// screen stays where it is. asked: for a paired device, which wants a video's words too
export interface Waiting { url: string; at: number; quiet?: boolean; asked?: boolean; tries?: number }
const KEY = "inbox", AT_ONCE = 3, TRIES = 3, SOON = 15_000;

let list: Promise<Waiting[]> | null = null;
let kept: Promise<unknown> = Promise.resolve();
const load = () => (list ??= get<Waiting[]>("kv", KEY).then(l => l ?? []));
const keep = (l: Waiting[]) => (kept = kept.catch(() => {}).then(() => put("kv", l.map(w => ({ ...w })), KEY)));
const nameOf = (url: string) => sourceKey(url) || url;
const drop = (l: Waiting[], w: Waiting) => { const i = l.indexOf(w); if (i >= 0) l.splice(i, 1); };

// busy: being saved. rest: failed now, tried again when the app is next opened or online. lost: cannot be saved, to be said
const busy = new Set<Waiting>(), rest = new Set<Waiting>(), lost = new Map<Waiting, { why: string; again: boolean }>();
// a site that refuses the fourth link of a burst takes it a moment later: twice by itself, before anything is said
const hurried = new Map<Waiting, number>(); let soon = false, waking = false;
const free = (w: Waiting) => !busy.has(w) && !rest.has(w) && !lost.has(w);
let total = 0, saved = 0, had = 0, note = 0, opening: Waiting | null = null;
type Host = { VicariaIncoming?: { saving?(on: boolean): void } };
const host = (on: boolean) => { try { (window as unknown as Host).VicariaIncoming?.saving?.(on); } catch { /* only on Android */ } };

// Resolves once the links are written down: only then may whoever handed them over forget them
export async function receive(urls: string[], how: { quiet?: boolean; asked?: boolean } = {}): Promise<void> {
  const l = await load();
  for (const url of urls) if (!l.some(w => nameOf(w.url) === nameOf(url))) l.push({ url, at: Date.now(), ...how });
  await keep(l);
  void work();
}

// What is waiting, three at a time
export async function work(): Promise<void> {
  const l = await load();
  for (const w of l) if (busy.size < AT_ONCE && free(w)) { busy.add(w); void one(w, l); }
  if (busy.size) host(true);
  say(l);
}
export const rested = () => { if (!busy.size && !waking) host(false); }; // nothing left to do out of sight
export function again() { waking = false; rest.clear(); void work(); }

// "Open" on the phone's share card: the item now, or as soon as it is here
export async function show(url: string): Promise<void> {
  const w = (await load()).find(w => nameOf(w.url) === nameOf(url));
  if (w) { opening = w; return; }
  const b = (await listBooks()).find(b => sourceKey(b.sourceUrl) === sourceKey(url)); if (b) go(`/book/${b.id}`);
}

const siteOf = (url: string) => { try { return new URL(url).hostname.replace(/^(www|m|open)\./, ""); } catch { return url.slice(0, 40); } };
const sites = (ws: Iterable<Waiting>) => [...new Set([...ws].map(w => siteOf(w.url)))].join(", ");
// how far they are: never over the page of a book, and not again once the reader has closed that line
const reading = () => route.get().startsWith("/book/");
let closed = false;
route.sub(() => { if (list) void load().then(say); });
function say(l: Waiting[]) {
  const doing = l.filter(w => busy.has(w) || free(w) || waking && rest.has(w)), open = doing.length;
  if (saved + open > total) total = saved + open;
  closed = open > 0 && (closed || note > 0 && !toasts.get().some(x => x.id === note));
  if (note) dismiss(note);
  note = !open || closed || reading() ? 0 : toast(total > 1 ? t("inbox.saving", { n: Math.min(total, saved + 1), total }) : t("inbox.savingOne", { site: siteOf(doing[0].url) }), { sticky: true });
  if (open && !end.no.length) dismiss(end.id); // one line at a time
}

// A share brings the app to the front, and what is already in the library is found before the screen is there
const inFront = () => new Promise<boolean>(ok => {
  const here = () => document.visibilityState === "visible", done = () => { clearTimeout(wait); document.removeEventListener("visibilitychange", done); ok(here()); };
  const wait = setTimeout(done, here() ? 0 : 1500);
  if (!here()) document.addEventListener("visibilitychange", done);
});

async function one(w: Waiting, l: Waiting[]) {
  const from = route.get();
  try {
    const at = await whileBusy("import", () => save(w));
    // a single link opens, if the reader is still waiting for it; many never move the screen
    if (at && (opening === w || !w.quiet && total === 1 && l.length === 1) && await inFront() && route.get() === from) { opening = null; at(); }
    saved++; drop(l, w);
  } catch (e) {
    console.warn("link", w.url, e);
    const [{ ArticleError }, { articleProblem, refused }] = await Promise.all([import("../core/article"), import("./article-problem")]);
    // a page that has nothing to read will not have it tomorrow, nor will a file that cannot be opened, or a site that
    // says no; anything else may be the connection
    const passing = !(e instanceof ArticleError) && !(e as { final?: boolean }).final && (e as Error).name !== "BookError", no = refused(e), n = hurried.get(w) ?? 0;
    const online = navigator.onLine !== false;
    if (passing && (!no || no === "closed") && online && n < 2) { hurried.set(w, n + 1); rest.add(w); soon = true; }
    else {
      if (online) w.tries = (w.tries ?? 0) + 1; // no connection is not the link's fault
      if (passing && !no && (w.tries ?? 0) < TRIES) rest.add(w); else lost.set(w, { why: articleProblem(e), again: passing && !no });
    }
  }
  await keep(l); busy.delete(w); // in this order: of two that end together, only the last one speaks
  if (busy.size || l.some(free)) { void work(); return; }
  if (soon) { soon = false; waking = true; setTimeout(() => { if (waking) again(); }, SOON); }
  say(l);
  if (waking) return; // the count goes on, and is said once
  host(false);
  close(l);
}

// One message for a whole burst: how many were saved, a line for each reason why one was not. What comes to an end while
// it is on the screen is added to it: opening Vicaria shows it, and asks again for what did not answer. Links that are
// lost leave the list when it is said, and that is when the reader is in the library to read it: they are saved while
// the reader is still in the browser, or in a book
const none = () => ({ id: 0, text: "", saved: 0, had: 0, no: [] as string[], again: [] as string[] });
let end = none(), unseen = false;
function close(l: Waiting[]) {
  if (!unseen && !toasts.get().some(x => x.id === end.id)) end = none();
  end.saved += saved; end.had += had; total = saved = had = 0;
  const away = () => document.visibilityState !== "visible" || reading();
  if (!away()) tell(l);
  else if (lost.size && !unseen) {
    unseen = true;
    const back = () => { if (away()) return; document.removeEventListener("visibilitychange", back); off(); tell(l); }, off = route.sub(back);
    document.addEventListener("visibilitychange", back);
  }
}
function tell(l: Waiting[]) {
  unseen = false;
  const all = [...lost.keys()], why = (w: Waiting) => lost.get(w)!.why;
  for (const error of new Set(all.map(why))) end.no.push(t("importer.couldNotAdd", { name: sites(all.filter(w => why(w) === error)), error }));
  end.again.push(...all.filter(w => lost.get(w)!.again).map(w => w.url));
  for (const w of all) drop(l, w);
  if (all.length) { lost.clear(); void keep(l); }
  const { saved: n, had: old, again } = end;
  const text = [n > 1 && (old === n ? t("inbox.hadAll") : old ? t("inbox.savedSome", { n: n - old, had: old }) : t("inbox.saved", { n })), rest.size > 0 && t("inbox.later", { names: sites(rest) }), ...end.no].filter(x => x).join("\n");
  if (text === end.text) return;
  dismiss(end.id); end.text = text;
  if (text) end.id = toast(text, { ms: 4000 + 60 * text.length, action: again.length ? { label: t("episode.tryAgain"), run: () => void receive(again) } : undefined });
}

// Fetches the link and puts it in the library. Answers with how to show it.
async function save(w: Waiting): Promise<(() => void) | null> {
  const [{ youtubeIdFromUrl }, { fileLink }] = await Promise.all([import("../core/article"), import("../core/file-link")]);
  // a paper's or a book's page saved earlier is no copy of the paper: it is found by the file both stand for, and gives way
  const key = sourceKey(w.url), file = fileLink(w.url);
  const have = library.get().find(b => b.sourceUrl && (file ? fileLink(b.sourceUrl) === file : key && sourceKey(b.sourceUrl) === key));
  const { fetchShared } = await import("./native-incoming");
  // Saved before: it comes to the front, and an article or a post is read again, for the page as it is now takes its place when
  // nothing is lost by it (library.ts, better). A video may be here without its words (the web app saved it to watch
  // only), so one asked for by a paired device is fetched again
  let f: File | null = null;
  if (have && !file && !(w.asked && youtubeIdFromUrl(w.url))) {
    await books.call("toFront", [have.id]); setLibrary(await listBooks());
    if (/^(article|post)$/.test(have.kind ?? "")) f = await fetchShared(w.url).catch(e => { console.warn("read again", w.url, e); return null; });
    if (!f) { had++; return () => go(`/book/${have.id}`); }
  }
  f ??= await fetchShared(w.url);
  if (!f) return null; // a paired device saves it, and has said so
  const buf = await f.arrayBuffer();
  const r = await books.call("importNew", [buf, f.name, file ? have?.id : undefined], [buf]);
  if (r.twin || r.here || r.old) had++; // also the same episode, essay or paper from another address
  setLibrary(await listBooks());
  void persist();
  return () => go(`/book/${r.book.id}`);
}
