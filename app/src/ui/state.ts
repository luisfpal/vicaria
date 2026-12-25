// App state shared by screens: the library list, reader settings, toasts, routing. Small on purpose.
import { useEffect, useState } from "preact/hooks";
import type { LibraryBook } from "../core/read";
import { store } from "../core/store";
import { client } from "../workers/rpc";
import type { BooksApi } from "../workers/books.worker";
import { BASE, path } from "../core/path";
import { inTurn, stepBack } from "../core/step";
export { inTurn, stepBack };

export { BASE };

// ---- a value that screens watch ----
export { store };
export function use<T>(s: ReturnType<typeof store<T>>): T {
  const [v, set] = useState(s.get());
  // read again once subscribed: a change between the first draw and now would be missed
  useEffect(() => { set(() => s.get()); return s.sub(x => set(() => x)); }, [s]);
  return v;
}

// ---- library (snapshot in localStorage so the first paint never waits for IndexedDB) ----
import { forgetBook } from "./bookcache";
const SNAP = "vic:lib1";
// storage full: each of these is a courtesy, and no book fails to open for want of it
export const keep = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* full */ } };
const readSnap = (): LibraryBook[] => { try { return JSON.parse(localStorage.getItem(SNAP) || "[]"); } catch { return []; } };
export const library = store<LibraryBook[]>(readSnap());
export function setLibrary(books: LibraryBook[]) {
  const now = new Map(books.map(b => [b.id, b.v]));
  for (const b of library.get()) if (now.get(b.id) !== b.v) forgetBook(b.id); // reparsed or removed
  library.set(books);
  keep(SNAP, books); /* storage full: the snapshot is only a speed-up */
}
export const lastOpened = store<Record<string, number>>(JSON.parse(localStorage.getItem("vic:opened") || "{}"));
export const progress = store<Record<string, number>>(JSON.parse(localStorage.getItem("vic:progress") || "{}"));
export function setProgress(id: string, f: number) {
  const r = Math.round(f * 1000) / 1000; if (progress.get()[id] === r) return;
  const m = { ...progress.get(), [id]: r }; progress.set(m);
  keep("vic:progress", m); /* storage full: the bar is a courtesy */
}
// how long a video or an episode lasts, as its own player says: the library shows that, never the time its words take to read
export const lengths = store<Record<string, number>>(JSON.parse(localStorage.getItem("vic:len") || "{}"));
export function setLength(id: string, sec: number) {
  const r = Math.round(sec); if (Math.abs((lengths.get()[id] ?? 0) - r) < 5) return;
  const m = { ...lengths.get(), [id]: r }; lengths.set(m);
  keep("vic:len", m); /* storage full: the card then names only its kind */
}
export function markOpened(id: string) { const m = { ...lastOpened.get(), [id]: Date.now() }; lastOpened.set(m); keep("vic:opened", m); }

// ---- reader settings ----
export interface ReaderPrefs { theme: "auto" | "light" | "sepia" | "dark"; font: "serif" | "sans"; size: number; leading: number; width: number; justify: boolean; pdf?: "page" | "text" }
const DEFAULT_PREFS: ReaderPrefs = { theme: "auto", font: "serif", size: 19, leading: 1.6, width: 38, justify: false };
export const prefs = store<ReaderPrefs>({ ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem("vic:prefs") || "{}") });
export function setPrefs(p: Partial<ReaderPrefs>) { const n = { ...prefs.get(), ...p }; prefs.set(n); keep("vic:prefs", n); applyPrefs(n); }
export function applyPrefs(p = prefs.get()) {
  const r = document.documentElement;
  r.dataset.theme = p.theme === "auto" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : p.theme;
  r.style.setProperty("--size", p.size + "px"); r.style.setProperty("--leading", String(p.leading)); r.style.setProperty("--measure", p.width + "em");
  r.style.setProperty("--pdfzoom", String(Math.max(1, p.size / 19))); // a larger text size zooms PDF pages
  r.dataset.font = p.font; r.dataset.justify = String(p.justify);
}

// a panel lies over the page on a phone: the player keeps to its slim shape (now-playing.tsx)
export const covered = store(false);

// ---- toasts ----
export interface Toast { id: number; text: string; action?: { label: string; run: () => void }; sticky?: boolean }
export const toasts = store<Toast[]>([]);
let tid = 0;
export function toast(text: string, opts: { action?: Toast["action"]; sticky?: boolean; ms?: number } = {}) {
  const t: Toast = { id: ++tid, text, ...opts };
  // of each kind, told by its button, only the latest: nine removals in a row lay over the whole library. A sticky one
  // (work that goes on, an update) stays until it is done, and takes nobody's place
  toasts.set([...toasts.get().filter(x => x.text !== text && (x.sticky || opts.sticky || x.action?.label !== opts.action?.label)), t]);
  if (!opts.sticky) setTimeout(() => dismiss(t.id), opts.ms ?? 4000);
  return t.id;
}
export const dismiss = (id: number) => toasts.set(toasts.get().filter(t => t.id !== id));

// ---- routing (History API under BASE) ----
// arriving from the site's 404 page with the route in ?r= (a deep link opened before the app was installed)
{ const r = new URLSearchParams(location.search).get("r"); if (r && r.startsWith("/") && !r.startsWith("//")) history.replaceState(null, "", BASE + r); }
export const route = store<string>(path());
export function go(to: string, replace = false) {
  inTurn(() => {
    const url = BASE + to;
    if (replace) history.replaceState(null, "", url); else history.pushState(null, "", url);
    route.set(path() + "");
    if (!replace) window.scrollTo(0, 0);
  });
}
addEventListener("popstate", () => route.set(path()));

// ---- worker ----
export const books = client<BooksApi>(() => new Worker(new URL("../workers/books.worker.ts", import.meta.url), { type: "module" }),
  p => progressStore.set(p as { step: string; done: number; total: number }));
export const progressStore = store<{ step: string; done: number; total: number } | null>(null);

export const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export function mark(name: string) { try { performance.mark(name); } catch { /* old browsers */ } }
