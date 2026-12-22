// One of a kind: a link saved again (a post, a video, an episode, an article) is the same item, however it was
// shared. When a fresh copy arrives (saved again, a transcript written, a page that changed) it takes the old copy's
// place: the old id becomes an alias of the new one, so highlights, notes, positions and conversations follow it,
// highlights are found again in the new text, and the old copy goes to the trash.
import { addOps, allOps } from "./ops";
import { getAll, getAllKeys, get, put, del } from "./idb";
import { relocateBook } from "./legacy";
import { trashBook } from "./shelf";
import type { LibraryBook } from "./read";

const TRACKING = /^(utm_\w+|si|s|t|ref|ref_src|ref_url|igshid|fbclid|gclid|mc_\w+|feature|pp|context)$/i;

// The address that names an item, the same for every way it is shared: x.com and twitter.com, youtu.be and
// watch?v=, Spotify's ?si=, a trailing slash, www. and m.
export function sourceKey(url?: string): string {
  if (!url) return "";
  let u: URL;
  try { u = new URL(url.trim()); } catch { return ""; }
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile)\./, "");
  const x = /^(x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com$/.test(host) && u.pathname.match(/\/status(?:es)?\/(\d+)/);
  if (x) return `x:${x[1]}`;
  const yt = host === "youtu.be" ? u.pathname.slice(1).split("/")[0]
    : /^(music\.)?youtube(-nocookie)?\.com$/.test(host) ? (u.searchParams.get("v") || u.pathname.match(/\/(?:shorts|live|embed)\/([\w-]{11})/)?.[1]) : null;
  if (yt) return `yt:${yt}`;
  const sp = /spotify\.com$/.test(host) && u.pathname.match(/\/episode\/([A-Za-z0-9]+)/);
  if (sp) return `sp:${sp[1]}`;
  const ap = /^(podcasts|itunes)\.apple\.com$/.test(host) && u.searchParams.get("i");
  if (ap) return `ap:${ap}`;
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  const q = u.searchParams.toString();
  return `${host}${u.pathname.replace(/\/+$/, "")}${q ? `?${q}` : ""}`;
}

// The live item a fresh copy replaces: another id with the same source
export const sameSource = (fresh: LibraryBook, books: LibraryBook[]) => {
  const k = sourceKey(fresh.sourceUrl);
  return k ? books.filter(b => b.id !== fresh.id && sourceKey(b.sourceUrl) === k) : [];
};

// Everything filed under `old` now belongs to `fresh`. Earlier aliases of `old` are pointed at `fresh` too, so a
// third copy still finds the first one's highlights.
export async function supersede(old: LibraryBook, fresh: LibraryBook): Promise<void> {
  if (old.id === fresh.id) return;
  const olds = [...(await allOps())].filter(o => o.k === "alias" && o.v.book === old.id && typeof o.v.old === "string").map(o => o.v.old as string);
  await addOps("alias", [old.id, ...olds].map(k => ({ old: k, book: fresh.id, sha256: fresh.sha256 })));
  // conversations live on this device only, under the item's id
  const keys = (await getAllKeys("kv")) as string[];
  for (const k of keys) {
    if (typeof k !== "string" || !k.startsWith(`chat:${old.id}:`)) continue;
    const to = `chat:${fresh.id}:${k.slice(old.id.length + 6)}`;
    const [a, b] = [await get<unknown[]>("kv", k), await get<unknown[]>("kv", to)];
    await put("kv", [...(b ?? []), ...(a ?? [])], to); await del("kv", k);
  }
  try { const l = localStorage.getItem(`vic:trlang:${old.id}`); if (l && !localStorage.getItem(`vic:trlang:${fresh.id}`)) localStorage.setItem(`vic:trlang:${fresh.id}`, l); } catch { /* a worker has none */ }
  await relocateBook(fresh.id);
  await trashBook(old);
}

// Copies already here twice (saved before this rule): the newest stays, the others become it.
export async function mergeSameSource(): Promise<number> {
  const books = await getAll<LibraryBook>("books");
  const groups = new Map<string, LibraryBook[]>();
  for (const b of books) { const k = sourceKey(b.sourceUrl); if (k) (groups.get(k) || groups.set(k, []).get(k)!).push(b); }
  let n = 0;
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const [keep, ...rest] = list.sort((a, b) => b.addedAt - a.addedAt);
    for (const old of rest) { await supersede(old, keep); n++; }
  }
  return n;
}
