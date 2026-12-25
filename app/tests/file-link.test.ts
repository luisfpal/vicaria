// A link to a paper or a book is the paper or the book: never a page about it, and never its bytes read as text.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fileLink } from "../src/core/file-link";
import { fetchArticleEpub } from "../src/core/article";

const PDF = new TextEncoder().encode("%PDF-1.7 …"), EPUB = new Uint8Array([0x50, 0x4b, 3, 4, 0]), PAGE = `<html><head><title>Withdrawn</title></head><body><article><h1>Withdrawn</h1><p>${"This paper has been withdrawn by its authors, who found an error in the proof of the second lemma. ".repeat(6)}</p></article></body></html>`;
const asked: string[] = [];
let answers: Record<string, Uint8Array | string> = {};
let refuse: (u: string) => string | null = () => null; // the app's network answers with a plain sentence, not an Error
const get = (u: string) => { asked.push(u); const no = refuse(u); if (no) throw no; const a = answers[u]; if (a === undefined) throw new Error("HTTP 404"); return a; };
vi.mock("@tauri-apps/api/core", () => ({ invoke: async (cmd: string, { url }: { url: string }) => {
  const a = get(url);
  return cmd === "native_fetch_text" ? (typeof a === "string" ? a : new TextDecoder("latin1").decode(a)) : (typeof a === "string" ? new TextEncoder().encode(a) : a).slice().buffer;
} }));
vi.mock("../src/ui/state", () => ({ go: () => {}, toast: () => 0 }));
vi.mock("../src/ui/importer", () => ({ importFiles: async () => {} }));
vi.mock("../src/ui/share-intake", () => ({}));
vi.mock("../src/ui/intake", () => ({ isClipImageFile: () => false }));
let paired = false;
vi.mock("../src/ui/errands", () => ({ sendErrand: async () => paired }));
const inApp = (on: boolean) => { vi.stubGlobal("window", on ? { __TAURI_INTERNALS__: {} } : {}); };
const share = async (u: string) => (await import("../src/ui/native-incoming")).fetchShared(u);
beforeEach(() => { asked.length = 0; answers = {}; refuse = () => null; paired = false; inApp(true); });

describe("a link that can never be an item", () => {
  const cases: [string, string[]][] = [
    ["book", ["https://www.amazon.com/dp/0735211299", "https://www.amazon.com.mx/Atomic-Habits/dp/0735211299?ref=x", "https://a.co/d/0abcDEF", "https://www.goodreads.com/book/show/40121378-atomic-habits", "https://standardebooks.org/ebooks/marcus-aurelius/meditations/george-long", "https://books.google.com/books?id=x", "https://openlibrary.org/works/OL45804W/x"]],
    ["music", ["https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=x", "https://open.spotify.com/intl-es/album/4cOdK2wGLETKBW3PvgPWqT", "https://open.spotify.com/playlist/37i9dQZF1DX", "https://music.apple.com/us/album/x/1"]],
    ["oneVideo", ["https://www.youtube.com/@3blue1brown", "https://m.youtube.com/channel/UCYO_jab_esuFRV4b17AJtAw", "https://www.youtube.com/playlist?list=PLZHQ"]],
    ["closed", ["https://www.tiktok.com/@khaby.lame/video/7137423965982592302", "https://vm.tiktok.com/ZM8/", "https://www.instagram.com/p/BsOGulcndj-/", "https://www.reddit.com/r/IAmA/comments/z1c9z/x/", "https://redd.it/z1c9z", "https://www.facebook.com/x/posts/1"]],
  ];
  it("is said to be one before anything is fetched, and what it is", async () => {
    for (const [problem, urls] of cases) for (const u of urls) await expect(share(u), u).rejects.toMatchObject({ problem });
    expect(asked).toEqual([]);
  });
  it("is found out behind a short address, by the address the page gives itself", async () => {
    answers = { "https://bit.ly/x": `<html><head><link rel="canonical" href="https://www.amazon.com/Atomic-Habits/dp/0735211299"/></head><body><article><p>${"Buy new. Delivery on Monday. ".repeat(40)}</p></article></body></html>` };
    await expect(share("https://bit.ly/x")).rejects.toMatchObject({ problem: "book" });
  });
  it("leaves alone what only looks like one", async () => {
    const say = async (u: string) => { answers[u] = PAGE; return (await share(u))!.name; };
    for (const u of ["https://aws.amazon.com/blogs/machine-learning/x/", "https://www.amazon.science/blog/x", "https://www.goodreads.com/blog/show/1", "https://standardebooks.org/manual", "https://engineering.atspotify.com/2024/01/x/", "https://blog.youtube/news/x/"]) expect(await say(u), u).toBe("withdrawn.epub");
  });
  it("is said in a browser too: another device could not save it either", async () => {
    inApp(false); vi.stubGlobal("fetch", async () => { throw new TypeError("Load failed"); });
    await expect(share("https://www.amazon.com/dp/0735211299")).rejects.toMatchObject({ problem: "book" });
    vi.unstubAllGlobals();
  });
  it("on the Internet Archive is the scan of the book, when the book may be read by anyone", async () => {
    answers = { "https://archive.org/download/originofspecies00darwuoft/originofspecies00darwuoft.pdf": PDF, "https://archive.org/details/lent": PAGE };
    expect((await share("https://archive.org/details/originofspecies00darwuoft"))!.name).toBe("originofspecies00darwuoft.pdf");
    await expect(share("https://archive.org/details/lent?q=x")).rejects.toMatchObject({ problem: "book" });
  });
});

describe("a link that is a file", () => {
  it("is known by its address: papers, free books, PDF and EPUB files", () => {
    for (const u of ["https://arxiv.org/abs/1706.03762", "https://www.arxiv.org/pdf/1706.03762.pdf", "http://arxiv.org/html/1706.03762", "https://alphaxiv.org/abs/1706.03762", "https://huggingface.co/papers/1706.03762"]) expect(fileLink(u)).toBe("https://arxiv.org/pdf/1706.03762");
    expect(fileLink("https://arxiv.org/abs/hep-th/9901001v2")).toBe("https://arxiv.org/pdf/hep-th/9901001v2");
    for (const u of ["https://www.gutenberg.org/ebooks/2680", "https://gutenberg.org/cache/epub/2680/pg2680-images.html", "https://www.gutenberg.org/files/2680/2680-h/2680-h.htm"]) expect(fileLink(u)).toBe("https://www.gutenberg.org/ebooks/2680.epub3.images");
    expect(fileLink("https://aclanthology.org/N19-1423.pdf")).toBe("https://aclanthology.org/N19-1423.pdf");
    for (const u of ["https://arxiv.org/list/cs.CV/recent", "https://www.gutenberg.org/ebooks/bookshelf/57", "https://huggingface.co/papers", "https://paulgraham.com/hwh.html", "not a link"]) expect(fileLink(u)).toBeNull();
  });

  it("is saved as the paper or the book itself", async () => {
    answers = { "https://arxiv.org/pdf/2310.03744": PDF, "https://www.gutenberg.org/ebooks/2680.epub3.images": EPUB };
    const paper = (await share("https://arxiv.org/abs/2310.03744"))!, book = (await share("https://www.gutenberg.org/ebooks/2680"))!;
    expect([paper.name, paper.type]).toEqual(["2310.03744.pdf", "application/pdf"]);
    expect([book.name, book.type]).toEqual(["2680.epub", "application/epub+zip"]);
    expect(new Uint8Array(await paper.arrayBuffer())).toEqual(PDF);
  });

  it("is found out when the address does not say so, and is never saved as an article", async () => {
    answers = { "https://openreview.net/pdf?id=x": PDF };
    expect((await share("https://openreview.net/pdf?id=x"))!.type).toBe("application/pdf");
    await expect(fetchArticleEpub("https://openreview.net/pdf?id=x", async () => "%PDF-1.7 \u00e2\u00e3 stream and words and more words")).rejects.toMatchObject({ problem: "file" });
    await expect(fetchArticleEpub("https://example.com/b", async () => "PK\u0003\u0004 mimetype application/epub+zip")).rejects.toMatchObject({ problem: "file" });
  });

  it("is the page again when there is no file behind it", async () => {
    answers = { "https://arxiv.org/abs/2401.00001": PAGE };
    expect((await share("https://arxiv.org/abs/2401.00001"))!.type).toBe("application/epub+zip");
    answers = { "https://example.com/paper.pdf": PAGE }; // a page about the file at the file's address
    expect((await share("https://example.com/paper.pdf"))!.name).toBe("withdrawn.epub");
  });

  it("that a bad connection kept away is asked for again later: the page about a paper is never saved in its place", async () => {
    answers = { "https://arxiv.org/abs/2401.00001": PAGE };
    refuse = (u: string) => u.includes("/pdf/") ? "download failed: operation timed out" : null;
    await expect(share("https://arxiv.org/abs/2401.00001")).rejects.toMatch(/timed out/);
    refuse = (u: string) => u.includes("/pdf/") ? "HTTP 503" : null;
    await expect(share("https://arxiv.org/abs/2401.00001")).rejects.toMatch(/503/);
  });

  it("in a browser comes from the sites that allow it, and through a paired device from the others", async () => {
    inApp(false);
    vi.stubGlobal("fetch", async (u: string) => { if (!u.startsWith("https://arxiv.org/")) throw new TypeError("Load failed"); return new Response(get(u) as BodyInit); });
    answers = { "https://arxiv.org/pdf/2310.03744": PDF };
    expect((await share("https://arxiv.org/abs/2310.03744"))!.name).toBe("2310.03744.pdf");
    await expect(share("https://www.gutenberg.org/ebooks/2680")).rejects.toMatchObject({ final: true });
    paired = true;
    expect(await share("https://www.gutenberg.org/ebooks/2680")).toBeNull();
    vi.unstubAllGlobals();
  });
});
