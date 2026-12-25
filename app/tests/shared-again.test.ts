// Sharing a link again means: I want this, now. Up to 1.3.1 nothing happened: the phone said "Saved to Vicaria", the item
// stayed where it was, weeks down the library, and the copy without its pictures stayed the copy.
import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";

const kept = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } });
vi.stubGlobal("location", { search: "", pathname: "/" }); vi.stubGlobal("addEventListener", () => {});

import { buildArticleEpub } from "../src/core/article";
import { importBytes, importUnlessTwin, listBooks, section, toFront } from "../src/core/library";
import { supersede } from "../src/core/same-source";
import { addOp, allOps, anchorsMap, onOp, position, resolver } from "../src/core/ops";
import { docOf, foldDocs } from "../src/core/docs";

const text = "A paragraph with enough words to be a part of the page that a reader wants to keep. ";
const page = (body: string, kind: "article" | "podcast" = "article") => buildArticleEpub({ title: "On stars", author: "Ada", lang: "en", kind, sourceUrl: "https://site.example/stars", bodyHtml: body, wordCount: 100 });
const p = `<p>${text.repeat(8)}</p>`;

describe("a link shared again", () => {
  it("stands first in the library", async () => {
    const a = await importBytes(page(p), { addedAt: 1000 }), now = Date.now();
    expect((await toFront(a.id))!.addedAt).toBeGreaterThanOrEqual(now);
    expect((await listBooks())[0].addedAt).toBeGreaterThanOrEqual(now);
  });
  it("brings the page as it is now, unless that has less than our copy", async () => {
    const first = (await listBooks())[0];
    expect(await importUnlessTwin(page("<p>Subscribe to read on.</p>"))).toMatchObject({ twin: true, book: { id: first.id } });
    const same = page(p + " "); expect(await importUnlessTwin(same)).toMatchObject({ twin: true, book: { id: first.id } }); // other bytes, the same page
    const fuller = await importUnlessTwin(page(`${p}<pre><code>star = 1\nmass = 2</code></pre>`));
    expect(fuller).toMatchObject({ twin: false, old: { id: first.id } });
    await supersede(fuller.old!, fuller.book);
    expect((await listBooks()).map(b => b.id)).toEqual([fuller.book.id]);
  });
});

it("a copy that gives way hands on its shelves, its place in Continue and its address", async () => {
  const { handOn } = await import("../src/ui/intake"), { lastOpened, progress, lengths } = await import("../src/ui/state");
  const old = await importBytes(page(p, "podcast")), fresh = await importBytes(page(p + p, "podcast"));
  await addOp("doc", { key: "shelves", id: old.id, val: ["Physics", "Drive"] });
  lastOpened.set({ [old.id]: 5 }); progress.set({ [old.id]: 0.4 }); lengths.set({ [old.id]: 7200 });
  const off = onOp(handOn); await supersede(old, fresh); off();
  const ops = await allOps();
  expect((docOf("shelves", foldDocs([...ops]).get("shelves")) as { map: Record<string, string[]> }).map[fresh.id]).toEqual(["Physics", "Drive"]);
  expect([lastOpened.get(), progress.get(), lengths.get()]).toEqual([{ [fresh.id]: 5 }, { [fresh.id]: 0.4 }, { [fresh.id]: 7200 }]);
  expect(JSON.parse(kept.get("vic:progress")!)).toEqual({ [fresh.id]: 0.4 });
  expect(resolver(ops).bookOf({ v: { book: old.id } })).toBe(fresh.id);
});

it("opens at the same words when the fresh copy counts its paragraphs otherwise", async () => {
  const parts = (between: string) => page(Array.from({ length: 9 }, (_, i) => `<p>${["Dust", "Light", "Heat", "Iron", "Gas", "Ash", "Wind", "Night", "Dawn"][i]} is what this part of the page is about. ${text}</p>${between}`).join(""), "podcast");
  const old = await importBytes(parts("")), fresh = await importBytes(parts("<p>What the picture shows.</p>")), words = async (id: string, b: number) => (await section(id, 0))!.blocks[b].slice(0, 9);
  const at = (await section(old.id, 0))!.blocks.findIndex(x => x.startsWith("Wind")); await addOp("pos", { book: old.id, section: 0, block: at });
  await supersede(old, fresh);
  const ops = await allOps(), p = position(ops, fresh.id, resolver(ops, await anchorsMap()))!;
  expect(await words(fresh.id, p.block)).toBe("Wind is w");
});
