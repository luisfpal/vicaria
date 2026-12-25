// A formula on the screen is drawn; a voice needs words, and Android's browser engine draws no bold or blackboard
// letters of its own and leaves every column of an aligned formula in the middle.
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { drawTex } from "../src/core/tex";
import { parseEpub } from "../src/core/epub";
import { normalizeForSpeech } from "../src/core/tts-normalize";

async function saved(body: string, lang = "en") {
  const f = (s: string) => strToU8(s);
  const { doc } = await parseEpub(zipSync({
    mimetype: f("application/epub+zip"),
    "META-INF/container.xml": f(`<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`),
    "b.opf": f(`<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>T</dc:title><dc:language>${lang}</dc:language></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>`),
    "a.xhtml": f(`<html xmlns="http://www.w3.org/1999/xhtml"><body>${body}</body></html>`),
  }), 0);
  return doc.sections[0];
}
const plain = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const heard = async (tex: string, lang = "en") => {
  const { html } = await saved(await drawTex(`<p>So ${tex} holds.</p>`), lang);
  return normalizeForSpeech(plain(/data-say="([^"]*)"/.exec(html)?.[1] ?? "nothing to say"), lang);
};

describe("a formula", () => {
  it("keeps its bold, blackboard and script letters where the browser draws none", async () => {
    const { html, blocks } = await saved(await drawTex("<p>So $\\mathbf{x}_0 \\in \\mathbb{R}^d$ and $\\mathcal{N}(\\boldsymbol{\\theta}, \\mathcal{L})$ and $\\mathrm{KL}$ hold.</p>"));
    for (const letter of ["𝐱", "ℝ", "𝒩", "𝜽", "ℒ"]) expect(html).toContain(`>${letter}<`);
    expect(html).not.toMatch(/mathvariant="(bold|script|double-struck)/);
    expect(blocks[0]).toContain("\\mathbb{R}^d"); // what search and Ask read
  });
  it("hands the letters of an outer style down to what it holds", async () => {
    expect((await saved(`<p>So <math><mstyle mathvariant="bold"><mi>A</mi><mi mathvariant="normal">b</mi></mstyle></math></p>`)).html).toMatch(/<mi>𝐀<\/mi><mi[^>]*>b<\/mi>/);
  });
  it("lines up at its equals signs", async () => {
    const { html } = await saved(await drawTex("<p>$$\\begin{aligned} a &amp;= b \\\\ &amp;= c \\end{aligned}$$</p>"));
    expect(html.match(/<mtd columnalign="right">/g)).toHaveLength(2); expect(html.match(/<mtd columnalign="left">/g)).toHaveLength(2);
  });
  it("is read in words", async () => {
    const say: [string, string][] = [
      ["$x^2 + y^3$", "x squared plus y cubed"],
      ["$e^{x}$", "e to the x"],
      ["\\(10^{-3}\\)", "ten to the minus three"],
      ["$p_\\theta(\\mathbf{x}_0)$", "p theta of x zero"],
      ["$p(x \\mid y) = p(y|x)$", "p of x given y, equals p of y given x"],
      ["$\\frac{a+b}{c}$", "a plus b, over c"],
      ["$\\sqrt{1-\\bar{\\alpha}_t}$", "the square root of one minus alpha bar t"],
      ["$\\sum_{i=1}^{n} w_i x_i$", "the sum from i equals one to n of w i x i"],
      ["$\\|\\hat{y} - y\\|$", "the norm of y hat minus y"],
      ["$\\sigma_t^2 \\leq 1$", "sigma t squared is at most one"],
      ["$W_O^H$", "W O H"],
      ["$x_{t=1}^T$", "x t equals one T"],
      ["$x^{(i)} \\to \\infty$", "x i to infinity"],
      ["$A^\\top x \\neq f'(x)$", "A transpose x is not equal to f prime of x"],
      ["$\\arg\\max_\\theta \\log p(x)$", "arg max over theta of log p of x"],
      ["\\(0.5 &lt; \\beta\\)", "zero point five is less than beta"],
    ];
    const out: [string, string][] = []; for (const [tex] of say) out.push([tex, await heard(tex)]);
    expect(out).toEqual(say);
  });
  it("is read in the language of the book", async () => {
    expect(await heard("$D_h = \\{(x, y_i , r_i , z_i)\\}_{i=1}^n$")).toBe("D h equals x, y i, r i, z i, from i equals one to n"); // "D h =, x, y i ... i = 1 n"
    expect(await heard("$\\frac{x^2}{n}$", "es")).toBe("x al cuadrado entre n");
    expect(await heard("$x_1 \\geq \\sqrt{y}$", "es")).toBe("x uno mayor o igual que la raíz cuadrada de y");
    expect(await heard("$x^2$", "de")).toBe("x 2");
  });
  it("too long to follow by ear is only named, when it stands on a line of its own", async () => {
    const long = Array.from({ length: 12 }, (_, i) => `\\frac{a_${i}}{b_${i}}`).join(" + ");
    expect(await heard(`$$${long}$$`)).toBe("formula");
    expect(await heard(`$${long}$`)).toMatch(/^a zero over b zero plus/);
  });
  it("is read as its author wrote it out, when he did", async () => {
    expect((await saved(`<p><math alttext="pi r squared"><mi>π</mi><msup><mi>r</mi><mn>2</mn></msup></math></p>`)).html).toContain('data-say="pi r squared"');
  });
});

describe("Greek letters and signs", () => {
  it("in the text of a paper have a name and a word", () => {
    expect(normalizeForSpeech("With β = 0.9 and α ≤ 1, x ∈ S.", "en")).toBe("With beta equals zero point nine and alpha is at most one, x in S.");
    expect(normalizeForSpeech("La tasa α es 2 × 3.", "es")).toBe("La tasa alfa es dos por tres.");
    expect(normalizeForSpeech("Η αγάπη α", "el")).toBe("Η αγάπη α");
    expect(normalizeForSpeech("The word λόγος stays, and a page 3 < page 4.", "en")).toBe("The word λόγος stays, and a page three is less than page four.");
  });
});
