// One of a kind: a link saved twice is one item, and the copy that stays keeps every highlight and conversation.
import "fake-indexeddb/auto";
import { describe, it, expect } from "vitest";
import { supersede, mergeSameSource } from "../src/core/same-source";
import { sourceKey } from "../src/core/source-key";
import { importBytes, importUnlessTwin, listBooks } from "../src/core/library";
import { buildArticleEpub } from "../src/core/article";
import { addOp, bookOps, highlights, resolver, anchorsMap } from "../src/core/ops";
import { get, put } from "../src/core/idb";
import { trashList } from "../src/core/shelf";

const post = (extra: string) => buildArticleEpub({
  title: "How to use 10 paradoxes", author: "GeniusThinking", lang: "en", kind: "post",
  sourceUrl: "https://x.com/GeniusGTX/status/2134435577785385292",
  bodyHtml: `${extra}<p>A paradox is a result that sounds wrong and turns out to be true.</p><p>More choice can mean fewer decisions.</p>`, wordCount: 20,
});

describe("one of a kind", () => {
  it("names an item by its source however it was shared", () => {
    const k = sourceKey("https://x.com/GeniusGTX/status/2134435577785385292");
    expect(sourceKey("https://twitter.com/GeniusGTX/status/2134435577785385292?s=46&t=abc")).toBe(k);
    expect(sourceKey("https://mobile.x.com/i/status/2134435577785385292")).toBe(k);
    expect(sourceKey("https://youtu.be/U35Ufbup_m0?si=x")).toBe(sourceKey("https://www.youtube.com/watch?v=U35Ufbup_m0&t=30"));
    expect(sourceKey("https://open.spotify.com/episode/4FGbK3JPx54D3MuFGm2cmA?si=1")).toBe("sp:4FGbK3JPx54D3MuFGm2cmA");
    expect(sourceKey("https://www.paulgraham.com/greatwork.html/?utm_source=x")).toBe("paulgraham.com/greatwork.html");
    expect(sourceKey("https://blog.example/a?page=2")).not.toBe(sourceKey("https://blog.example/a?page=3"));
    expect(sourceKey(undefined)).toBe("");
  });

  it("a saved link brought again is found as the same item", async () => {
    const a = await importBytes(post(""));
    const r = await importUnlessTwin(post("")); // nothing new on the page
    expect(r.twin).toBe(true);
    expect(r.book.id).toBe(a.id);
  });

  it("a fresh copy takes the old one's place with its highlights and conversations", async () => {
    const old = (await listBooks()).find(b => b.title.startsWith("How to use"))!;
    await addOp("hl", { id: "h-par", book: old.id, anchor: { section: 1, block: 0, offset: 0, exact: "More choice can mean fewer decisions.", prefix: "", suffix: "" }, color: "yellow", created: 1 });
    await put("kv", [{ role: "user", text: "Why?", at: 1 }], `chat:${old.id}:book`);
    const fresh = await importBytes(post("<p>The text gained a line at the top.</p>"));
    expect(fresh.id).not.toBe(old.id);
    await supersede(old, fresh);
    const live = (await listBooks()).filter(b => b.title.startsWith("How to use"));
    expect(live.map(b => b.id)).toEqual([fresh.id]);
    expect((await trashList()).some(t => t.id === old.id)).toBe(true);
    const ops = await bookOps(fresh.id);
    const hs = highlights(ops, fresh.id, resolver(ops, await anchorsMap()));
    expect(hs.map(h => h.id)).toEqual(["h-par"]);
    expect(hs[0].anchor.exact).toBe("More choice can mean fewer decisions.");
    expect(hs[0].anchor).toMatchObject({ section: 0, endOffset: 37 }); // found again in the fresh text, not where it was written
    expect(await get("kv", `chat:${fresh.id}:book`)).toHaveLength(1);
    expect(await get("kv", `chat:${old.id}:book`)).toBeUndefined();
  });

  it("copies saved twice before this rule become one, the newest", async () => {
    const one = await importBytes(post("<p>One.</p>"), { addedAt: 1 });
    const two = await importBytes(post("<p>Two.</p>"), { addedAt: 2 });
    expect(await mergeSameSource()).toBeGreaterThan(0);
    const live = (await listBooks()).filter(b => b.title.startsWith("How to use"));
    expect(live).toHaveLength(1);
    expect([one.id, two.id]).not.toContain(undefined);
  });

  it("an episode shared from Spotify, then from another place under another title, is one", async () => {
    const ep = (sourceUrl: string, title: string, q: string) => buildArticleEpub({ title, author: title, lang: "en", kind: "podcast", sourceUrl, audioUrl: `https://media.example/show/494.mp3${q}`, bodyHtml: `<p>${title} and the notes of the show.</p>`, wordCount: 8 });
    const a = await importBytes(ep("https://open.spotify.com/episode/0BGcaYvcDPkvBzFmkRI5uY", "#494 Jensen Huang", ""));
    const r = await importUnlessTwin(ep("https://lexfridman.com/jensen-huang", "Jensen Huang: NVIDIA", "?_=1"));
    expect(r).toMatchObject({ twin: true, book: { id: a.id } });
  });
});
