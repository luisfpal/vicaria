// One of a kind: a link saved again (a post, a video, an episode, an article) is the same item, however it was
// shared. When a fresh copy arrives (saved again, a transcript written, a page that changed) it takes the old copy's
// place: the old id becomes an alias of the new one, so highlights, notes, positions and conversations follow it,
// highlights are found again in the new text, and the old copy goes to the trash.
import { addOp, addOps, allOps, newer, resolver } from "./ops";
import type { Op } from "./types";
import { getAll, getAllKeys, get, put, del } from "./idb";
import { relocateBook } from "./legacy";
import { trashBook } from "./shelf";
import { carryPlace, placeIn } from "./keep-place";
import { fileKey, sourceKey } from "./source-key";
import type { LibraryBook } from "./read";

// The live item a fresh copy replaces: another id with the same source, or an episode whose sound is the same file (shared
// from Spotify, then from Apple Podcasts or from the show's own page)
export const sameSource = (fresh: Pick<LibraryBook, "id" | "sourceUrl" | "audioUrl">, books: LibraryBook[]) => {
  const k = sourceKey(fresh.sourceUrl), f = fileKey(fresh.audioUrl);
  return books.filter(b => b.id !== fresh.id && ((k && sourceKey(b.sourceUrl) === k) || (f && fileKey(b.audioUrl) === f)));
};

// Everything filed under `old` now belongs to `fresh`. Earlier aliases of `old` are pointed at `fresh` too, so a
// third copy still finds the first one's highlights.
export async function supersede(old: LibraryBook, fresh: LibraryBook): Promise<void> {
  if (old.id === fresh.id) return;
  const ops = [...(await allOps())], olds = ops.filter(o => o.k === "alias" && o.v.book === old.id && typeof o.v.old === "string").map(o => o.v.old as string);
  // the place it is read at, by its words: with its pictures an article counts other paragraphs, and opened five too early
  const place = await placeIn(ops, old.id), told = resolver(ops).bookOf({ v: { book: old.id } }) === fresh.id; // by the device that made the fresh copy
  await addOps("alias", [old.id, ...olds].map(k => ({ old: k, book: fresh.id, sha256: fresh.sha256 })));
  // the shelves it stands on: filed under its id, a podcast left them all when its transcript was written
  const shelf = (of: string) => ops.filter(o => o.k === "doc" && o.v.key === "shelves" && o.v.id === of).reduce<Op | null>((a, o) => a && newer(a, o) ? a : o, null)?.v.val;
  const on = [...new Set([shelf(old.id), shelf(fresh.id)].flatMap(x => Array.isArray(x) ? x as string[] : []))];
  if (on.length) await addOp("doc", { key: "shelves", id: fresh.id, val: on });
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
  if (place) await carryPlace({ ...place, book: fresh.id }, old.format !== fresh.format);
  await trashBook(old, false);
  // said last, so that a paired device of an older version, which reads the old id as the fresh copy, keeps it as well
  if (!told) await addOps("shelf", [{ book: old.id, state: "trash" }, { book: fresh.id, state: "shelf" }]);
}

// Copies already here twice (saved before this rule): the newest stays, the others become it.
export async function mergeSameSource(): Promise<number> {
  let n = 0;
  for (const keyOf of [(b: LibraryBook) => sourceKey(b.sourceUrl), (b: LibraryBook) => fileKey(b.audioUrl)]) {
    const groups = new Map<string, LibraryBook[]>();
    for (const b of await getAll<LibraryBook>("books")) { const k = keyOf(b); if (k) (groups.get(k) || groups.set(k, []).get(k)!).push(b); }
    for (const list of groups.values()) {
      if (list.length < 2) continue;
      const [keep, ...rest] = list.sort((a, b) => b.addedAt - a.addedAt);
      for (const old of rest) { await supersede(old, keep); n++; }
    }
  }
  return n;
}

// The links in what a reader pasted, each once: with or without https://, on lines of their own or inside a sentence
export function linksIn(text: string): string[] {
  const out: string[] = [], words = text.trim().split(/[\s<>"]+/);
  for (const word of words) {
    const w = word.replace(/^[([]+|[)\].,;:!?]+$/g, "");
    if (!/^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?([/?#]|$)/i.test(w)) continue;
    if (words.length > 1 && !/^(https?:\/\/|www\.)|\//i.test(w)) continue; // "end.Start" in a sentence is no address
    const url = "https://" + w.replace(/^https?:\/\//i, "");
    if (!out.includes(url)) out.push(url);
  }
  return out;
}
