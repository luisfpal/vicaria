// Up to 1.3.1 an article was saved without its pictures, its tables and its code, a thread without its end, and of a paper
// only the page about it. Sharing the link again mended that, one by one, for whoever knew. Now each of those items is read
// again once, when it is opened (intake.ts holds the list). The fuller copy takes its place at once while the reader has
// touched nothing, and otherwise when they leave: a page never changes under somebody who reads or hears it.
import { sound } from "../core/sound";
import { books, go, library, route, setLibrary, toast } from "./state";
import "../core/i18n-more";
import { t } from "../core/i18n";
import type { LibraryBook } from "../core/read";
import { listBooks } from "../core/read";

export const OLD = "vic:reread";
const left = (): string[] => JSON.parse(localStorage.getItem(OLD) ?? "[]"), done = (id: string) => localStorage.setItem(OLD, JSON.stringify(left().filter(x => x !== id)));
const running = new Set<string>();

export async function reread(id: string): Promise<void> {
  const b = library.get().find(x => x.id === id);
  if (!b?.sourceUrl || running.has(id) || !left().includes(id) || !navigator.onLine) return;
  running.add(id);
  const off = new AbortController(); let begun = false;
  for (const kind of ["pointerdown", "wheel", "keydown"]) addEventListener(kind, () => { begun = true; }, { signal: off.signal, capture: true, passive: true });
  try {
    const [{ fetchShared }, { refused }, { ArticleError }] = await Promise.all([import("./native-incoming"), import("./article-problem"), import("../core/article")]);
    const no = (e: unknown) => { if (refused(e) || e instanceof ArticleError) done(id); return null; }; // no network: asked again next time
    if (!/^(article|post)$/.test(b.kind ?? "")) { done(id); return; }
    const f = await fetchShared(b.sourceUrl, true).catch(no);
    if (!f) return;
    const buf = await f.arrayBuffer(), here = () => route.get().includes(id);
    if (!await books.call("fuller", [buf, id], [buf])) { done(id); return; }
    await new Promise<void>(ok => {
      const look = () => { if (here() && begun || sound.get()?.book === id) return; stop.forEach(x => x()); ok(); }, stop = [route.sub(look), sound.sub(look)];
      look();
    });
    const fuller = await books.call("takePlace", [id]); done(id);
    if (!fuller) return;
    setLibrary(await listBooks());
    if (here()) go(`/book/${fuller.id}`, true);
  } finally { off.abort(); running.delete(id); }
}

// The same, asked for in the item's menu: whatever version saved it, and as often as the reader likes
export async function fetchAgain(b: LibraryBook): Promise<void> {
  if (running.has(b.id)) return;
  running.add(b.id); toast(t("library.fetching"));
  try {
    const f = await (await import("./native-incoming")).fetchShared(b.sourceUrl!); if (!f) return; // a paired device does it, and has said so
    const buf = await f.arrayBuffer(), r = await books.call("fuller", [buf, b.id, true], [buf]) && await books.call("takePlace", [b.id]);
    done(b.id);
    if (r) { setLibrary(await listBooks()); if (route.get().includes(b.id)) go(`/book/${r.id}`, true); }
    toast(t(r ? "library.fetched" : "library.fetchedSame", { title: b.title }));
  } catch (e) { toast((await import("./article-problem")).articleProblem(e)); } finally { running.delete(b.id); }
}
