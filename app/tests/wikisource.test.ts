// Wikisource books built from MediaWiki's API, tested on pages saved from the real sites (2026-12-08): Marianela by
// Benito Pérez Galdós (es, 22 chapters as subpages) and George Long's translation of Marcus Aurelius (en).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { partsOf, authorOf, searchWikisource, wikisourceBook, bookEpub, pacedGet, SPACING_MS } from "../src/core/wikisource";
import { parseEpubSync } from "../src/core/epub";

const fx = (n: string) => (JSON.parse(readFileSync(`tests/fixtures/${n}.json`, "utf8")) as { parse: { text: string } }).parse.text;
const marianela = fx("ws-marianela"), chapter = fx("ws-marianela-i"), thoughts = fx("ws-thoughts");

describe("Wikisource", () => {
  it("finds a work's parts in reading order, and its author", () => {
    const ps = partsOf(marianela, "Marianela");
    expect(ps).toHaveLength(22);
    expect(ps.slice(0, 3)).toEqual(["Marianela/I", "Marianela/II", "Marianela/III"]);
    expect(ps[21]).toBe("Marianela/XXII");
    expect(authorOf(marianela, "es")).toBe("Benito Pérez Galdós");
    const en = partsOf(thoughts, "The Thoughts of the Emperor Marcus Aurelius Antoninus");
    expect(en).toContain("The Thoughts of the Emperor Marcus Aurelius Antoninus/Book I");
    expect(en.indexOf("The Thoughts of the Emperor Marcus Aurelius Antoninus/Book I")).toBeLessThan(en.indexOf("The Thoughts of the Emperor Marcus Aurelius Antoninus/Book XII"));
    expect(authorOf(thoughts, "en")).toBe("Marcus Aurelius Antoninus");
  });
  it("keeps the text and drops Wikisource's own boxes", async () => {
    // what the raw page carries besides the text: the header box (its "multimedia" links), a hidden list ("i: i")
    for (const junk of ["multimedia", "<li>i: i</li>", "<style", "La Guirnalda"]) expect(chapter).toContain(junk);
    const html = (await wikisourceBook({ title: "Marianela/I", lang: "es" }, undefined, async () => ({ parse: { text: chapter } }))).chapters[0].html;
    expect(html).toContain("Se puso el sol");
    expect(html).not.toMatch(/multimedia|i: i|<style|La Guirnalda/);
  });
  it("searches works, not chapters", async () => {
    const hits = await searchWikisource("Marianela", "es", async () => ({ query: { search: [{ title: "Marianela" }, { title: "Marianela/XXII" }, { title: "Marianela/XIII" }, { title: "Doña Perfecta" }] } }));
    expect(hits).toEqual([{ title: "Marianela", lang: "es" }, { title: "Doña Perfecta", lang: "es" }]);
  });
  it("builds a book Vicaria opens: every chapter, its title and author", async () => {
    const asked: string[] = [], steps: number[] = [];
    const get = async (url: string) => { const page = new URL(url).searchParams.get("page")!; asked.push(page); return { parse: { text: page === "Marianela" ? marianela : chapter } }; };
    const book = await wikisourceBook({ title: "Marianela", lang: "es" }, d => steps.push(d), get);
    expect(book.chapters).toHaveLength(22);
    expect(book.chapters[0].title).toBe("I");
    expect(asked).toHaveLength(23);
    expect(steps.at(-1)).toBe(22);
    const { doc } = parseEpubSync(bookEpub(book), "f".repeat(64), 1);
    expect(doc.meta.title).toBe("Marianela");
    expect(doc.meta.author).toBe("Benito Pérez Galdós");
    expect(doc.sections.length).toBeGreaterThanOrEqual(22);
    expect(doc.sections.find(s => s.html.includes("Se puso el sol"))).toBeTruthy();
    // the chapter's own heading ("I", then "Perdido.") is not doubled by ours
    const first = doc.sections.find(s => s.html.includes("Se puso el sol"))!.html.replace(/<[^>]+>/g, "|").split("|").map(x => x.trim()).filter(Boolean);
    expect(first.slice(0, 3)).toEqual(["MARIANELA", "I", "Perdido."]);
    expect(doc.toc[0].title).toBe("I");
  });
  it("a page with no parts is one chapter, and a page with no text is refused", async () => {
    const one = await wikisourceBook({ title: "Marianela/I", lang: "es" }, undefined, async () => ({ parse: { text: chapter } }));
    expect(one.chapters).toHaveLength(1);
    await expect(wikisourceBook({ title: "Nada", lang: "es" }, undefined, async () => ({ parse: { text: "<div class=\"ws-noexport\">x</div>" } }))).rejects.toThrow();
  });
  it("follows Wikimedia's rules: says who it is, spaces its requests, and waits as long as a 429 says", async () => {
    const slept: number[] = [], waited: number[] = [], heads: unknown[] = [];
    let n = 0;
    const f = (async (_u: string, init?: RequestInit) => {
      heads.push(init?.headers);
      n++;
      return n === 2 ? new Response("busy", { status: 429, headers: { "retry-after": "7" } }) : new Response("{\"ok\":1}", { status: 200 });
    }) as typeof fetch;
    const get = pacedGet(s => waited.push(s), f, async ms => { slept.push(ms); });
    await get("a"); await get("b");
    expect(waited).toEqual([7]);
    expect(slept).toContain(7000);
    expect(n).toBe(3); // the refused request was asked again
    expect(slept.filter(ms => ms > 0 && ms <= SPACING_MS).length).toBeGreaterThanOrEqual(1); // the second start waited its turn
    expect(heads.every(h => (h as Record<string, string>)["Api-User-Agent"]?.startsWith("Vicaria"))).toBe(true);
  });
});
