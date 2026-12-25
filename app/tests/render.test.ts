import { describe, it, expect } from "vitest";
import katex from "katex";
import { renderAnswer, hasMath, hasMermaid, citeLabel } from "../src/ai/render";

describe("rendering answers", () => {
  it("shows raw HTML as text and never loads images or script links", () => {
    const h = renderAnswer('Hi <script>alert(1)</script> <img src=x onerror=alert(1)> ![a](https://evil.example/?d=secret) [x](javascript:alert(1)) [ok](https://example.org)');
    expect(h).not.toMatch(/<script|<img|evil\.example|href="javascript/i);
    expect([...h.matchAll(/<(\w+)/g)].map(m => m[1])).toEqual(["p", "a"]); // the only elements
    expect(h).toContain("&lt;script&gt;");
    expect(h).toContain('<a href="https://example.org" target="_blank" rel="noopener noreferrer nofollow">ok</a>');
  });
  it("renders math with KaTeX, inline and display, and leaves prices alone", () => {
    const t = "Energy $E=mc^2$ and $$\\int_0^1 x\\,dx$$ also \\(a+b\\) and \\[\\frac12\\]. It costs $5 and $10.";
    expect(hasMath(t)).toBe(true);
    const h = renderAnswer(t, { katex });
    expect((h.match(/class="katex"/g) || []).length).toBe(4);
    expect((h.match(/katex-display/g) || []).length).toBe(2);
    expect(h).toContain("It costs $5 and $10.");
    expect(hasMath("It costs $5 and $10.")).toBe(false);
    expect(hasMath("From $5 (it was $6) to $7,000, about US$ 3.")).toBe(false);
    // a number written as math is math
    for (const x of ["from $10^{-4}$ to", "to $0.02$, as", "about $2 \\times 10^3$ steps", "in $1{,}000$ steps"]) { expect(hasMath(x)).toBe(true); expect(renderAnswer(x, { katex })).not.toContain("$"); }
  });
  it("without KaTeX loaded, math shows as its source", () => {
    expect(renderAnswer("so $x^2$", {})).toContain('<code class="tex">x^2</code>');
  });
  it("keeps code exactly as written: no math and no citations inside it", () => {
    const h = renderAnswer("`$x$ [1.2]`\n\n```\nlet a = $b$; // [1.2]\n```", { katex, sent: new Set(["1.2"]) });
    expect(h).not.toContain("katex"); expect(h).not.toContain("cite");
    expect(h).toContain("$x$ [1.2]"); expect(h).toContain("let a = $b$; // [1.2]");
  });
  it("turns only citations of passages that were sent into buttons", () => {
    const h = renderAnswer("As said [3.10, 9.9] and [4.0].", { sent: new Set(["3.10", "4.0"]), label: id => "p" + id });
    expect(h).toContain('<button type="button" class="cite" data-cite="3.10">p3.10</button>');
    expect(h).toContain('data-cite="4.0"'); expect(h).not.toContain("9.9");
    // a citation of a passage that was not sent leaves no space before the full stop
    expect(renderAnswer("It hurts the angry man more than the target [9.9].", { sent: new Set(["3.10"]) })).toContain("more than the target.</p>");
  });
  it("keeps the full stop on the line of the mark before it", () => {
    const h = renderAnswer("It is surprise [3.10]. And so, ▶ on [4.0], too.", { sent: new Set(["3.10", "4.0"]) });
    expect(h).toMatch(/<span class="cited"><button[^>]*data-cite="3.10">[^<]*<\/button>\.<\/span>/);
    expect(h).toMatch(/<span class="cited"><button[^>]*data-cite="4.0">[^<]*<\/button>,<\/span> too/);
  });
  it("marks Mermaid blocks for drawing and escapes their source", () => {
    const t = "```mermaid\ngraph TD; A-->B<script>\n```";
    expect(hasMermaid(t)).toBe(true);
    const h = renderAnswer(t);
    expect(h).toContain('<div class="mermaid-src">'); expect(h).toContain("A--&gt;B&lt;script&gt;");
  });
  it("a half-streamed answer still renders", () => {
    expect(() => renderAnswer("Partial $\\frac{1}{")).not.toThrow();
    expect(() => renderAnswer("```mermaid\ngraph TD")).not.toThrow();
  });
  it("a diagram fenced as json is drawn, other json stays code", () => {
    const d = '{"type":"process","title":"Steps","nodes":[{"id":"a","label":"Start here"},{"id":"b","label":"Then this"},{"id":"c","label":"Result"}],"edges":[{"from":"a","to":"b","label":"leads"},{"from":"b","to":"c","label":"gives"}]}';
    expect(renderAnswer("```json\n" + d + "\n```")).toContain("<svg");
    expect(renderAnswer('```json\n{"type":"user","name":"x"}\n```')).toContain("<pre><code");
  });
  it("draws a diagram written as a bare object outside a fence, and never shows one it cannot draw", () => {
    const bare = 'Answer.\n\n{type:"process",title:"T",nodes:[{id:"a",label:"One"},{id:"b",label:"Two"}],edges:[{from:"a",to:"b"}]}\n\nEnd.';
    const html = renderAnswer(bare);
    expect(html).toContain("<svg");
    expect(html).not.toContain("{type:");
    expect(renderAnswer('Text.\n\n{"type":"process","nodes":[]}\n\nMore.')).not.toContain('"type"');
  });
  it("labels a citation by the chapter's short name, never a title cut mid-word", () => {
    expect(citeLabel("XXVI: An Exhortation to Liberate Italy", "26.5")).toBe("XXVI ¶6");
    expect(citeLabel("Book X", "10.13")).toBe("Book X ¶14");
    expect(citeLabel("How to use 10 paradoxes", "0.0", "How to use 10 paradoxes")).toBe("¶1");
    expect(citeLabel("The Tail End", "1.27")).toBe("The Tail End ¶28");
    expect(citeLabel("A very long chapter title about many things", "3.2")).toBe("A very long…  ¶3".replace("  ", " "));
  });

  it("renders model-emitted graph JSON with concept/nodes/edges as an SVG diagram instead of raw JSON", () => {
    const raw = [
      "The synthesis is yours already.",
      "",
      "```json",
      JSON.stringify({
        concept: "library synthesis loop",
        nodes: [
          { id: "perceive", label: "Honest perception" },
          { id: "position", label: "Leverage and positioning" },
          { id: "compound", label: "Compounding self-audit" },
          { id: "evidence", label: "Reality grades the map" },
        ],
        edges: [
          { from: "perceive", to: "position", label: "guides" },
          { from: "position", to: "compound", label: "amplifies" },
          { from: "compound", to: "evidence", label: "tests" },
          { from: "evidence", to: "perceive", label: "corrects" },
        ],
      }, null, 2),
      "```",
    ].join("\n");
    const html = renderAnswer(raw);
    expect(html).toContain("<svg");
    expect(html).toContain("library synthesis loop");
    expect(html).not.toContain('"concept"');
    expect(html).not.toContain("<pre>");
  });

  it("suppresses unparseable ```diagram fences instead of dumping raw JSON to the reader", () => {
    const html = renderAnswer("Intro\n\n```diagram\n{not valid json\n```\n\nOutro");
    expect(html).toContain("Intro");
    expect(html).toContain("Outro");
    expect(html).not.toContain("not valid json");
  });
  it("shows each passage once per paragraph, at its last use", () => {
    const html = renderAnswer("Faith [1.61]. Facts [1.61]. Rule [1.62]. Again [1.61].\n\nNext [1.61].", { sent: new Set(["1.61", "1.62"]) });
    const paras = html.split("</p>");
    expect((paras[0].match(/data-cite="1.61"/g) || []).length).toBe(1);
    expect(paras[0].indexOf('data-cite="1.62"')).toBeLessThan(paras[0].indexOf('data-cite="1.61"'));
    expect((paras[1].match(/data-cite="1.61"/g) || []).length).toBe(1);
    expect(paras[0]).toContain("Faith. Facts.");
  });
  it("keeps a repeated chip the sentence uses as a word, so no sentence loses its words", () => {
    // a model's answer about a podcast: "a follow-up under [0.59], where ... [0.59]." read "a follow-up under, where"
    const html = renderAnswer("The passage under [0.59], where he ties it back, is the key [0.59].", { sent: new Set(["0.59"]) });
    expect((html.match(/data-cite="0.59"/g) || []).length).toBe(2);
    expect(html).not.toMatch(/under,/);
  });
  it("two places of one source side by side are one number, not the same number twice", () => {
    const o = { sent: new Set(["1.5", "1.9", "2.3"]), label: (id: string) => id.split(".")[0] };
    const chips = (text: string) => [...renderAnswer(text, o).matchAll(/data-cite="([^"]+)"/g)].map(m => m[1]);
    expect(chips("Both agree [1.5, 1.9].")).toEqual(["1.5"]);
    expect(chips("Both agree [1.5] [1.9][2.3].")).toEqual(["1.5", "2.3"]);
    expect(chips("One thing [1.5] and another [1.9].")).toEqual(["1.5", "1.9"]);
  });
});
