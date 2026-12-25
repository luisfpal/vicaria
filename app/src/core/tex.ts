// Formulas written as TeX: $x$, $$x$$, \(x\), \[x\]. A dollar before a space is money, and so is one before a digit unless what follows is written as math.
export const TEX = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$(?=[^\s$\d]|\d+(?:[.,]\d+)*\$|\d[^$\n]{0,60}?[\\^_{])((?:\\\$|[^$\n])+?)(?<=[^\s\\])\$(?!\d)/g;

// The TeX in a saved page drawn as MathML, which every reader shows without a font or a style sheet of its own; the TeX
// goes with it, for search and Ask. Code stays as it is, and so does TeX that KaTeX does not know.
export async function drawTex(html: string): Promise<string> {
  const { default: katex } = await import("katex");
  const plain = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const coded = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return html.replace(/(<(pre|code|math)\b[\s\S]*?<\/\2>|<[^>]*>)|[^<]+/g, (run: string, tag?: string) => tag ? run : run.replace(TEX, (all: string, a?: string, b?: string, c?: string, d?: string) => {
    const tex = plain(a ?? b ?? c ?? d!).trim();
    try { return /<math[\s\S]*<\/math>/.exec(katex.renderToString(tex, { displayMode: (a ?? b) != null, throwOnError: true, output: "mathml" }))![0].replace(/<annotation[\s\S]*?<\/annotation>/, "").replace("<math", () => `<math alttext="${coded(tex)}"`); }
    catch { return all; }
  }).replace(/(<\/math>)\s+(?=[.,;:](?:\s|$))/g, "$1"));
}
