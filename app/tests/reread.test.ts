// What 1.3.1 saved stayed without its pictures until its link was shared again. It is read again once, when it is opened.
import "fake-indexeddb/auto";
import { beforeEach, expect, it, vi } from "vitest";

const kept = new Map<string, string>(), touch = new Set<() => void>();
vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } });
vi.stubGlobal("location", { search: "", pathname: "/" }); vi.stubGlobal("navigator", { onLine: true, language: "en", languages: ["en"] }); vi.stubGlobal("scrollTo", () => {}); vi.stubGlobal("window", globalThis);
vi.stubGlobal("history", { pushState: (_: unknown, __: string, u: string) => { location.pathname = u; }, replaceState: (_: unknown, __: string, u: string) => { location.pathname = u; } });
vi.stubGlobal("addEventListener", (kind: string, f: () => void) => { if (kind === "pointerdown") touch.add(f); });

let answer: () => Promise<File | null> = async () => null, asked = 0;
vi.mock("../src/ui/native-incoming", () => ({ fetchShared: () => { asked++; return answer(); } }));
let take: Awaited<ReturnType<typeof fullerCopy>> = null, parsing = async () => {};
vi.mock("../src/workers/rpc", () => ({ client: () => ({ call: async (name: string, [bytes, id, byHand]: [ArrayBuffer, string, boolean?]) => {
  if (name === "fuller") { take = await fullerCopy(new Uint8Array(bytes), id, byHand); await parsing(); return !!take; }
  const r = await take?.(); if (r) await supersede(r.old, r.book); return r?.book ?? null;
} }) }));

import { buildArticleEpub } from "../src/core/article";
import { importBytes, fullerCopy, listBooks } from "../src/core/library";
import { supersede } from "../src/core/same-source";
import { sound, type Sound } from "../src/core/sound";

const { reread, fetchAgain } = await import("../src/ui/reread"), { library, route } = await import("../src/ui/state");
const p = `<p>${"A paragraph with enough words to be a part of the page that a reader wants to keep. ".repeat(8)}</p>`;
let n = 0;
const save = async (kind: "article" | "post" = "article", sourceUrl = `https://site.example/${n + 1}`) => {
  n++; const page = (body: string, from = sourceUrl) => buildArticleEpub({ title: `On stars ${n}`, author: "Ada", lang: "en", kind, sourceUrl: from, bodyHtml: body, wordCount: 100 });
  const old = await importBytes(page(p), { addedAt: 1000 + n }); library.set(await listBooks()); kept.set("vic:reread", JSON.stringify([old.id]));
  answer = async () => new File([page(`${p}<pre><code>star = 1\nmass = 2</code></pre>`) as BlobPart], "x.epub");
  location.pathname = `/book/${old.id}`; route.set(location.pathname);
  return { old, page, now: () => route.get().split("/")[2], left: () => JSON.parse(kept.get("vic:reread")!) as string[] };
};
beforeEach(() => { touch.clear(); parsing = async () => {}; sound.set(null); asked = 0; });

it("an old article is fuller a moment after it is opened, at its own date, and is asked for only once", async () => {
  const { old, now, left } = await save(); await reread(old.id);
  const [b] = (await listBooks()).filter(x => x.id === now()); expect(now()).not.toBe(old.id);
  expect(b.addedAt).toBe(old.addedAt); expect((await listBooks()).some(x => x.id === old.id)).toBe(false); expect(left()).toEqual([]);
  await reread(now()); expect(asked).toBe(1);
});
it("changes nothing under somebody who reads or listens: only when they are done", async () => {
  const { old, now } = await save(), at = answer; let give = () => {}; answer = () => new Promise(ok => { give = () => ok(at()); });
  const run = reread(old.id); await vi.waitFor(() => expect(asked).toBe(1)); for (const f of touch) f(); sound.set({ book: old.id } as Sound); give();
  await new Promise(r => setTimeout(r, 100)); expect(now()).toBe(old.id); expect((await listBooks()).some(x => x.id === old.id)).toBe(true);
  location.pathname = "/"; route.set("/"); await new Promise(r => setTimeout(r, 100)); expect((await listBooks()).some(x => x.id === old.id)).toBe(true); // it is still heard
  sound.set(null); await run; expect((await listBooks()).some(x => x.id === old.id)).toBe(false); expect(route.get()).toBe("/");
});
it("nor under somebody who began while the page was being read", async () => {
  const { old, now } = await save(); let read = false; parsing = async () => { read = true; for (const f of touch) f(); };
  const run = reread(old.id); await vi.waitFor(() => expect(read).toBe(true)); await new Promise(r => setTimeout(r, 50));
  expect(now()).toBe(old.id); expect((await listBooks()).some(x => x.id === old.id)).toBe(true);
  location.pathname = "/"; route.set("/"); await run; expect((await listBooks()).some(x => x.id === old.id)).toBe(false);
});
it("keeps ours when the site has less, says no or cannot be reached, and asks again only for the last", async () => {
  const a = await save(); answer = async () => new File([a.page("<p>Subscribe to read on.</p>") as BlobPart], "x.epub"); await reread(a.old.id); expect([a.now(), a.left()]).toEqual([a.old.id, []]);
  const b = await save(); answer = async () => { throw new Error("HTTP 403"); }; await reread(b.old.id); expect([b.now(), b.left()]).toEqual([b.old.id, []]);
  const c = await save(); answer = async () => { throw new Error("connection lost"); }; await reread(c.old.id); expect([c.now(), c.left()]).toEqual([c.old.id, [c.old.id]]);
});
it("a post that was saved badly becomes whole, though its thread is no longer than our copy", async () => {
  const { old, page, now, left } = await save("post"); answer = async () => new File([page(p.replaceAll(". ", ".<br/> ")) as BlobPart], "x.epub"); await reread(old.id);
  expect(now()).not.toBe(old.id); expect(left()).toEqual([]);
  const offline = await save("post"); answer = async () => { throw new Error("timed out"); }; await reread(offline.old.id); expect(offline.left()).toEqual([offline.old.id]); // X did not answer: asked again next time
});
it("asked for in the menu, a copy full of a page's leftovers gives way to the shorter clean one; half an article does not", async () => {
  const junk = await save("post"); kept.set("vic:reread", "[]"); answer = async () => new File([junk.page("<p>Only the words of the post itself, some ten of them.</p>") as BlobPart], "x.epub");
  await fetchAgain(junk.old); expect(junk.now()).not.toBe(junk.old.id); expect((await listBooks()).some(x => x.id === junk.old.id)).toBe(false);
  const whole = await save(); answer = async () => new File([whole.page("<p>Subscribe to read on.</p>") as BlobPart], "x.epub"); await fetchAgain(whole.old); expect(whole.now()).toBe(whole.old.id);
});
it("the whole thread takes the place of a post from its middle, whose address is another", async () => {
  const { old, page, now } = await save("post", "https://x.com/ada/status/300");
  answer = async () => new File([page(p.repeat(4), "https://x.com/ada/status/100") as BlobPart], "x.epub"); await reread(old.id);
  expect(now()).not.toBe(old.id); expect((await listBooks()).some(x => x.id === old.id)).toBe(false);
});
