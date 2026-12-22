// Listen goes on when the reader leaves the book, as an audiobook app does: the sentences the voice holds are read
// on, and at the end of a chapter the next one is read from the book's cache into a page nobody sees, until the
// book ends, the reader stops it, or the reader comes back (reader.tsx adopts it where the voice is). The place
// is kept as the reader's own, so the book opens on the sentence being heard.
import { cachedSection } from "./bookcache";
import * as player from "./player";

const np = (f: (m: typeof import("./now-playing")) => void) => void import("./now-playing").then(f).catch(() => {});

type Meta = { bookId?: string; section?: number; title: string; author: string; chapter: string; lang: string };

let off: (() => void) | null = null;

// `rest` is the book's reading order after the section being read
export function away(bookId: string, rest: number[], meta: Meta) {
  const L = player.listen;
  if (!L.on) return;
  if (!L.playing) { player.stop(); return; }
  sessionStorage.setItem("vic:away", bookId);
  const end = (k: number): (() => void) | null => k >= rest.length ? null : () => void cachedSection(bookId, rest[k]).then(s => {
    if (!s || !player.listen.on) { player.stop(); return; }
    // an inert document: the voice needs the text, and nothing in it (images, media) is fetched for a page nobody sees
    const el = new DOMParser().parseFromString(`<div>${s.html}</div>`, "text/html").body.firstElementChild as HTMLElement;
    player.continueIn(el, { ...meta, section: rest[k], chapter: "" }, end(k + 1));
  });
  player.setSectionEnd(end(0));
  off?.();
  let last = "";
  off = player.onListen(() => {
    const at = player.reading();
    if (!at || at.bookId !== bookId) { off?.(); off = null; sessionStorage.removeItem("vic:away"); np(m => m.clearNowPlaying("listen")); return; }
    const spot = JSON.stringify({ section: at.section, block: player.listen.block });
    if (spot !== last) { last = spot; try { localStorage.setItem("vic:pos:" + bookId, spot); } catch { /* full */ } }
    np(m => m.updateNowPlaying("listen", { playing: player.listen.playing }));
  });
  np(m => m.setNowPlaying({ kind: "listen", bookId, title: meta.title, playing: true, toggle: player.toggle, stop: player.stop }));
}

// the reader is back on the book: it takes the voice over from here
export function back() {
  off?.(); off = null;
  sessionStorage.removeItem("vic:away");
  np(m => m.clearNowPlaying("listen"));
}
