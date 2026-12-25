// A PDF section as plain text that reflows: the same blocks (so marks, places and searches are the same), each a
// paragraph, a heading where its type is clearly larger than the page's body text, and a quiet page number between pages.
export function pdfTextHtml(html: string): string {
  const out: string[] = [];
  const pages = html.split(/(?=<div class="pdfpage")/).filter(Boolean);
  for (const pg of pages) {
    const n = +(pg.match(/data-page="(\d+)"/)?.[1] ?? 0);
    // a block's number keeps its closing quote, and with it the mark of what is not the text (a chart's label)
    const blocks = [...pg.matchAll(/<p class="pl" data-b="(\d+"(?: data-aside)?)[^>]*>(.*?)<\/p>/g)].map(m => {
      const size = +(m[2].match(/font-size:([\d.]+)cqw/)?.[1] ?? 0);
      return { b: m[1], size, text: m[2].replace(/<\/?span[^>]*>/g, "") };
    });
    const sizes = blocks.filter(x => x.text.length > 80).map(x => x.size).sort((a, b) => a - b);
    const body = sizes[sizes.length >> 1] || 0;
    out.push(`<div class="pdfno" aria-hidden="true">${n + 1}</div>`);
    // a paper's headings are set in 12 point over 10, or a hair larger than the text and numbered ("3.2 Results")
    const heading = (x: { size: number; text: string }) => x.text.length < 120 && (x.size > body * 1.17 || x.size > body * 1.05 && /^(\d+|[A-Z])(\.\d+)*\.?\s\p{Lu}[^.]{2,70}$/u.test(x.text));
    for (const x of blocks) {
      const tag = !body ? "p" : x.size > body * 1.6 ? "h2" : heading(x) ? "h3" : "p";
      out.push(`<${tag} data-b="${x.b}>${x.text}</${tag}>`);
    }
  }
  if (!/data-b="\d+"[^>]*>[^<]/.test(out.join(""))) out.unshift('<p class="muted pdfnone">These pages are pictures, with no text to show here. Choose "Pages as printed" in Text settings to see them.</p>');
  return out.join("");
}
