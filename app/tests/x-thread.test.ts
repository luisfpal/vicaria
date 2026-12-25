// A thread on X is one thing to read: all that its author wrote in a row, whichever post of it was shared. Up to 1.3.1
// only the shared post was kept, and nothing said that the rest was missing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchArticleEpub } from "../src/core/article";
import { parseEpubSync } from "../src/core/epub";
import { xThread, type XPost } from "../src/core/x-thread";

type Said = { by?: string; text: string; photos?: number; to?: number; gone?: boolean };
// The service: from the post asked for, the 20 before it and the 30 after it, as X answers, with no word about the others
function service(chain: Said[], { down = 30, up = 20 } = {}) {
  const id = (i: number) => String(1000 + i);
  const posts = chain.map((p, i) => p.gone ? { type: "tombstone", reason: "unavailable" } : {
    id: id(i), url: `https://x.com/${p.by ?? "ada"}/status/${id(i)}`, text: p.text, author: { name: p.by ? p.by.toUpperCase() : "Ada Lovelace", screen_name: p.by ?? "ada" },
    replying_to: i ? { screen_name: chain[p.to ?? i - 1].by ?? "ada", status: id(p.to ?? i - 1) } : null,
    media: p.photos ? { all: Array.from({ length: p.photos }, (_, k) => ({ type: "photo", url: `https://pbs.twimg.com/media/p${i}${k}.jpg` })) } : {},
  });
  const asked: string[] = [];
  const get = async (url: string) => {
    asked.push(url);
    const at = posts.findIndex(p => "id" in p && p.id === /\/2\/thread\/(\d+)$/.exec(url)?.[1]);
    if (at < 0) throw new Error("HTTP 404");
    return JSON.stringify({ code: 200, status: posts[at], thread: posts.slice(Math.max(0, at - up), at + down + 1) });
  };
  return { get, asked, id };
}
const text = (ps?: XPost[]) => ps?.map(p => p.text);
const jpeg = () => vi.stubGlobal("fetch", async () => new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), { headers: { "content-type": "image/jpeg" } }));
afterEach(() => { vi.unstubAllGlobals(); });

describe("a thread on X", () => {
  const long = Array.from({ length: 75 }, (_, i) => ({ text: `Post ${i}` }));
  it("comes whole however long it is, from its first post, its last, or one in the middle", async () => {
    for (const at of [0, 40, 74]) expect(text((await xThread("ada", String(1000 + at), service(long).get))?.posts), `shared post ${at}`).toEqual(long.map(p => p.text));
  });
  it("is not looked for twice when there is none: one post, one question", async () => {
    const s = service([{ text: "Only this." }]);
    expect(text((await xThread("ada", "1000", s.get))?.posts)).toEqual(["Only this."]); expect(s.asked).toHaveLength(1);
  });
  it("holds its author's words only; a post that was deleted leaves no hole", async () => {
    const s = service([{ text: "One" }, { text: "Two" }, { gone: true, text: "" }, { text: "Four" }, { by: "bob", text: "Nice" }]);
    expect(text((await xThread("ada", "1000", s.get))?.posts)).toEqual(["One", "Two", "Four"]);
  });
  it("is not what somebody else answered to it: that is one post, with the words it answers", async () => {
    const chain = [{ text: "One" }, { text: "Two" }, { by: "bob", text: "But why?" }, { text: "Because." }];
    const bob = await xThread("bob", "1002", service(chain).get);
    expect(text(bob?.posts)).toEqual(["But why?"]); expect(bob?.answers?.text).toBe("Two");
    const ada = await xThread("ada", "1003", service(chain).get);
    expect(text(ada?.posts)).toEqual(["Because."]); expect(ada?.answers?.text).toBe("But why?");
  });
  it("is not saved in part when the service stops answering halfway", async () => {
    const s = service(long); let n = 0;
    await expect(xThread("ada", "1000", async u => { if (n++) throw new Error("HTTP 503"); return s.get(u); })).rejects.toThrow("503");
  });
});

describe("a thread in the library", () => {
  const tips = [
    { text: "I made the first engine in 1843. Since then many people have asked me how I use it, and the honest answer has changed a lot over the years." },
    { text: "1/ I write the whole program first\n\nIt used to be that I worked line by line. Now I write all of it, and let the engine find what is wrong with it: see https://example.org/notes for more.", photos: 1 },
    { text: "2/ I check its work\n\nThe one tip that is still true.\n\n- by hand\n- by a second engine" },
    { text: "3/ I ask for too much\n\nMost people ask for what they asked last year, though the engine has grown since." },
    { text: "Hope this helps!" },
  ];
  const save = async (at: number, chain: Said[] = tips, describeImages?: () => Promise<string[]>) => {
    jpeg(); const s = service(chain), r = await fetchArticleEpub(`https://x.com/ada/status/${1000 + at}?s=20`, s.get, describeImages ? { describeImages } : {});
    return parseEpubSync(r.bytes, "xthread123456789", 0).doc;
  };
  it("is one item with all its posts, its headings and its pictures in their place", async () => {
    const doc = await save(0), html = doc.sections[0].html, body = doc.sections[0].blocks.join("\n");
    expect(doc.meta.title).toBe("I made the first engine in 1843."); expect(doc.meta.author).toBe("Ada Lovelace");
    for (const said of ["the honest answer has changed", "let the engine find what is wrong", "by a second engine", "Hope this helps!"]) expect(body).toContain(said);
    expect(html.match(/<h2[^>]*>[^<]*<\/h2>/g)?.map(h => h.replace(/<[^>]+>/g, ""))).toEqual(["1. I write the whole program first", "2. I check its work", "3. I ask for too much"]);
    expect(html.indexOf("<img")).toBeGreaterThan(html.indexOf("what is wrong")); expect(html.indexOf("<img")).toBeLessThan(html.indexOf("I check its work"));
    expect(html).toContain('<a href="https://example.org/notes"');
  });
  it("is the same item from every post of it", async () => {
    expect((await save(3)).meta.sourceUrl).toBe("https://x.com/ada/status/1000"); expect((await save(0)).meta.sourceUrl).toBe("https://x.com/ada/status/1000");
  });
  it("keeps the number of a post that is no heading", async () => {
    const one = "This is a long sentence that goes on and on, as the ones in a thread without headings do, and it is all there is in the post.";
    const html = (await save(0, [{ text: "Three things:" }, { text: `1/ ${one}` }, { text: `2/ ${one}` }, { text: `3/ ${one}` }])).sections[0].html;
    expect(html).not.toContain("<h2"); expect(html).toContain("1. This is a long sentence");
  });
  it("does not read out the letters in a screenshot; the pictures of a post with hardly a word are its words", async () => {
    const seen = vi.fn(async () => ["Inversion: think of the opposite."]);
    await save(0, tips, seen); expect(seen).not.toHaveBeenCalled();
    expect((await save(0, [{ text: "Two models:", photos: 1 }, { text: "And one more:", photos: 0 }], seen)).sections[0].blocks.join(" ")).toContain("think of the opposite");
  });
  it("of an answer to somebody starts with what it answers", async () => {
    const doc = await save(1, [{ by: "bob", text: "Why is the engine slow?" }, { text: "Because it is made of brass." }]);
    expect(doc.sections[0].html).toMatch(/<blockquote[^>]*>[\s\S]*BOB[\s\S]*Why is the engine slow\?[\s\S]*<\/blockquote>[\s\S]*Because it is made of brass\./);
    expect(doc.meta.title).toBe("Because it is made of brass."); expect(doc.meta.author).toBe("Ada Lovelace");
  });
});
