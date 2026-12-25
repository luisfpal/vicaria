// A physicist's page has formulas in it. They arrive as MathML (Wikipedia), as MathML with its own source and a second,
// drawn copy beside it (KaTeX, Hugging Face), or as TeX the site's script would have drawn (MathJax blogs, Distill).
import { describe, expect, it } from "vitest";
import { drawTex } from "../src/core/tex";
import { extractArticle, fetchArticleEpub } from "../src/core/article";
import { unzipSync, strFromU8 } from "fflate";

const p = "<p>A paragraph with enough words around the formula to be the article that a reader wants to keep and read. ".concat("It goes on for a while, as they do. ".repeat(6), "</p>");
const page = (body: string, head = "") => `<html><head><title>Forward diffusion</title>${head}</head><body><article>${p}${body}${p}</article></body></html>`;
const E = '<math display="block"><semantics><mrow><mi>E</mi><mo>=</mo><mi>m</mi><msup><mi>c</mi><mn>2</mn></msup></mrow><annotation encoding="application/x-tex">E=mc^2</annotation></semantics></math>';

describe("formulas in a saved page", () => {
  it("leave no gap before the comma after them", async () => {
    const out = await drawTex("<p>set $x^2$ , where $y$ .5 and $z$ stay.</p>");
    expect(out).toContain("</math>, where"); expect(out).toContain("</math> .5"); expect(out).toContain("</math> stay.");
  });
  it("stay formulas, once each", () => {
    const { bodyHtml } = extractArticle(page(`<p>The energy is <span class="katex"><span class="katex-mathml">${E}</span><span class="katex-html" aria-hidden="true"><span>E</span><span>=</span><span>m</span><span>c</span><span>2</span></span></span> at rest.</p>`), "https://huggingface.co/blog/x");
    expect(bodyHtml).toContain('<p>The energy is <math display="block"><semantics><mrow><mi>E</mi><mo>=</mo><mi>m</mi><msup><mi>c</mi><mn>2</mn></msup></mrow></semantics></math> at rest.</p>');
  });
  it("written as TeX are drawn, wherever they stand but in code; prices are not formulas", async () => {
    const out = await drawTex("<p>Sample $\\mathbf{x}_0 \\sim q(\\mathbf{x})$ in $T$ steps, for $5 or $10.</p><p>$$a &lt; \\frac{b}{c}$$</p><pre>$\\alpha$ stays</pre><p>\\(x^2\\) and \\[y\\]</p>");
    expect(out.match(/<math/g)).toHaveLength(5);
    expect(out).toMatch(/<msub>/); expect(out).toMatch(/<mfrac>/); expect(out).toContain("&lt;");
    expect(out).toContain("for $5 or $10."); expect(out).toContain("<pre>$\\alpha$ stays</pre>");
    expect(out.replace(/ alttext="[^"]*"/g, "")).not.toMatch(/annotation|\\mathbf|\\frac/);
  });
  it("that cannot be drawn stay as they were written", async () => {
    expect(await drawTex("<p>$\\nosuchcommand{x}$</p>")).toBe("<p>$\\nosuchcommand{x}$</p>");
  });
  it("reach the book that is saved, only from pages that draw formulas", async () => {
    const tex = "<p>Given a point $\\mathbf{x}_0$ of the data, noise is added to it.</p>";
    const body = async (head: string) => strFromU8(Object.entries(unzipSync((await fetchArticleEpub("https://lilianweng.github.io/posts/x/", async () => page(tex, head))).bytes)).find(([n]) => n.endsWith("article.xhtml"))![1]);
    expect(await body('<script src="https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-svg.js"></script>')).toMatch(/Given a point <math[\s\S]*<msub>/);
    expect(await body("")).toContain("$\\mathbf{x}_0$");
  });
  it("in Distill's own element, as the interpretability papers have them, are drawn too", async () => {
    const html = page("<p>Split <d-math>W_O^H</d-math> into blocks: <d-math block>\\sum_i W_O^{h_i} &lt; 1</d-math></p>");
    const x = strFromU8(Object.entries(unzipSync((await fetchArticleEpub("https://transformer-circuits.pub/x", async () => html)).bytes)).find(([n]) => n.endsWith("article.xhtml"))![1]);
    expect(x).toMatch(/Split <math[^>]*>[\s\S]*<msubsup>[\s\S]*into blocks: <math[^>]*display="block"/);
    expect(x.replace(/ alttext="[^"]*"/g, "")).not.toMatch(/\\sum|\$\$/);
  });
});
