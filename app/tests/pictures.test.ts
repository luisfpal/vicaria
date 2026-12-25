// A saved article is the article: its pictures, its tables, its code with its lines, its lists of links. All of these
// came from an audit of 60 real pages against Firefox's reader view (2026-12-24); before it, each was lost.
import { describe, expect, it } from "vitest";
import { cleanFragment, extractArticle, fetchArticleEpub } from "../src/core/article";
import { parseEpub } from "../src/core/epub";

const p = `<p>${"A paragraph with enough words around the picture to be the article that a reader wants to keep. ".repeat(4)}</p>`;
const page = (body: string, head = "") => `<html><head><title>On pictures</title>${head}</head><body><article>${p}${body}${p}</article></body></html>`;
const at = "https://site.example/posts/one/";
const body = (html: string, head = "") => extractArticle(page(html, head), at, true).bodyHtml;
const png = (w = 800, h = 600) => { const b = new Uint8Array(400); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]); new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h); return b; };
const saved = async (html: string, get: (u: string) => Uint8Array | null = () => png()) => {
  const asked: string[] = [], r = await fetchArticleEpub(at, async () => page(html), { fetchBytes: async u => { asked.push(u); return get(u); } });
  const { doc, images } = await parseEpub(r.bytes);
  return { asked, html: doc.sections.map(s => s.html).join(""), images: Object.keys(images), blocks: doc.sections.flatMap(s => s.blocks) };
};

describe("the pictures of an article", () => {
  it("come with it, with their captions, and the text around them stays whole", async () => {
    const r = await saved('<figure><img src="ddpm.png" alt="A chain"/><figcaption>Fig. 1. <em>The</em> chain</figcaption></figure><p>Before <img src="/b.jpg"/> after.</p>');
    expect(r.asked).toEqual(["https://site.example/posts/one/ddpm.png", "https://site.example/b.jpg"]);
    expect(r.images).toHaveLength(2); expect(r.html).toMatch(/<figure><img data-src="[^"]+" alt="A chain"[^>]*><figcaption[^>]*>Fig\. 1\. <em>The<\/em> chain<\/figcaption><\/figure>/);
    expect(r.blocks).toContain("Before after.");
  });
  it("are found where pages that load them late keep the address, in the size a reader needs", () => {
    const got = body('<img src="data:image/gif;base64,R0lGOD" data-src="//cdn.example/late.jpg"/><img srcset="a.jpg 400w, https://c.example/w_1456,c_limit/b.jpg 1456w, c.jpg 4000w"/><picture><source srcset="d.webp"/><img src="data:,"/></picture><img src="data:,x"/><noscript><img src="e.png"/></noscript>');
    expect([...got.matchAll(/<img src="([^"]+)"/g)].map(m => m[1])).toEqual(["https://cdn.example/late.jpg", "https://c.example/w_1456,c_limit/b.jpg", `${at}d.webp`, `${at}e.png`]);
  });
  it("are pictures: no faces, icons, spacers or dots that count visitors", async () => {
    expect(body('<img class="avatar" src="me.jpg"/><img src="i.png" width="16" height="16"/><img src="line.gif" height="1" width="600"/>')).not.toContain("<img");
    expect((await saved('<img src="a.png"/><img src="dot.png"/>', u => u.endsWith("dot.png") ? png(1, 1) : png())).images).toHaveLength(1);
  });
  it("that do not come leave a link to them", async () => {
    const r = await saved('<figure><img src="gone.png" alt="The curve"/></figure>', () => null);
    expect(r.html).toContain('href="https://site.example/posts/one/gone.png"'); expect(r.blocks).toContain("The curve");
  });
});

describe("the rest of an article", () => {
  it("keeps a table of facts as a table, and not one that only places things", () => {
    expect(body('<table class="wikitable"><caption>Peaks</caption><thead><tr><td>Name</td><td>Height</td></tr></thead><tr><td><a href="/o">Olympus Mons</a></td><td rowspan="2">21.9 km</td></tr></table>'))
      .toContain('<table><caption>Peaks</caption><tr><th>Name</th><th>Height</th></tr><tr><td>Olympus Mons</td><td rowspan="2">21.9 km</td></tr></table>');
    expect(body(`<table><tr><td>${"A long column of an old page. ".repeat(30)}</td><td>${"Another one. ".repeat(60)}</td></tr><tr><td>x</td><td>y</td></tr></table>`)).not.toContain("<table");
    expect(body('<table><tr><td><a href="/a">Russian Translation</a></td><td><a href="/b">Arabic Translation</a></td></tr><tr><td><a href="/a">Greek Translation</a></td><td><a href="/b">Thai Translation</a></td></tr></table>')).not.toContain("<table");
  });
  it("keeps the lines and the indents of code, without its line numbers and buttons", () => {
    expect(body('<pre><button>Copy</button><code><span class="k">def</span> f(x):\n    <span>return</span> x &lt; 1\n</code></pre>')).toContain("<pre>def f(x):\n    return x &lt; 1</pre>");
    expect(body('<pre><code><div>a = 1</div><div>b = 2</div></code></pre>')).toContain("<pre>a = 1\nb = 2</pre>");
    const numbered = body('<table class="lntable"><tr><td><pre>1\n2\n</pre></td><td><pre>x = 1\ny = 2</pre></td></tr></table>');
    expect(numbered).toContain("<pre>x = 1\ny = 2</pre>"); expect(numbered.match(/<pre>/g)).toHaveLength(1);
  });
  it("keeps a list of links that says something, and drops a menu and the page's own contents", () => {
    expect(body('<ul><li><a href="/9">9th: What I should have said about the term</a></li><li><a href="/2">2nd: Let us build developer tools</a></li></ul>')).toContain("9th: What I should have said");
    expect(body('<ul><li><a href="/">Home</a></li><li><a href="/about">About</a></li></ul>')).not.toContain("About");
    expect(body('<ul><li><a href="#a">Parameterization of the reverse process variance</a></li><li><a href="#b">Connection with stochastic gradient dynamics</a></li></ul>')).not.toContain("Connection");
  });
  it("names the person who wrote it, not their account, and is not named after its site", () => {
    const yoast = '<meta name="twitter:creator" content="@walkingthedot"/><script type="application/ld+json">{"@graph":[{"@type":"Article","author":{"name":"Charlie Wood"}}]}</script>';
    expect(extractArticle(page("", yoast), at).author).toBe("Charlie Wood");
    const lw = extractArticle(page("", '<meta property="og:title" content="Making Beliefs Pay Rent \u2014 LessWrong"/>'), "https://www.lesswrong.com/posts/a");
    expect(lw.title).toBe("Making Beliefs Pay Rent");
    expect(extractArticle(page("", '<meta name="author" content="Bartosz Ciechanowski"/><meta property="og:title" content="GPS – Bartosz Ciechanowski"/>'), "https://ciechanow.ski/gps/").title).toBe("GPS");
  });
  it("does not say again what stands in a hidden box", () => {
    expect(body('<div style="display: none;"><p>The footnote a second time, for when it is clicked on.</p></div>')).not.toContain("second time");
  });
  it("without pictures asked for, is its words as before", () => {
    expect(extractArticle(page('<img src="a.png"/>'), at).bodyHtml).not.toContain("<img"); expect(cleanFragment('<img src="a.png"/><p>Words</p>')).toBe("<p>Words</p>");
  });
  it("a line of loose text with a formula in it is one paragraph", async () => {
    const { blocks } = await saved('<div>The area <math><mi>A</mi></math> grows.</div>');
    expect(blocks).toContain("The area A grows.");
  });
});
