// Builds the short stories a first launch offers ("Start here", src/ui/start-here.tsx) as small EPUB 3 files in
// public/classics/. Every text is in the public domain: Standard Ebooks editions (CC0 dedication) for English,
// Spanish Wikisource for Spanish. The files are committed; run this again only to rebuild them.
// Usage: node scripts/make-start-here.mjs [file.epub ...]  (only the files named; rebuilding a file changes its bytes,
// and so the id of a copy a reader already added)
import { writeFileSync } from "node:fs";
import { zipSync, strToU8 } from "fflate";

const STORIES = [
  { file: "gift-of-the-magi.epub", lang: "en", title: "The Gift of the Magi", author: "O. Henry", year: 1905,
    from: { se: "https://standardebooks.org/ebooks/o-henry/short-fiction/text/single-page", id: "the-gift-of-the-magi" },
    rights: "Public domain in the United States. Text from the Standard Ebooks edition, dedicated to the public domain (CC0 1.0)." },
  { file: "tell-tale-heart.epub", lang: "en", title: "The Tell-Tale Heart", author: "Edgar Allan Poe", year: 1843,
    from: { se: "https://standardebooks.org/ebooks/edgar-allan-poe/short-fiction/text/single-page", id: "the-telltale-heart" },
    rights: "Public domain in the United States. Text from the Standard Ebooks edition, dedicated to the public domain (CC0 1.0)." },
  // for all ages: a parent can hand these to a child (the others are a murder and a slow death)
  { file: "how-the-whale-got-his-throat.epub", lang: "en", title: "How the Whale Got His Throat", author: "Rudyard Kipling", year: 1902,
    from: { se: "https://standardebooks.org/ebooks/rudyard-kipling/just-so-stories/text/single-page", id: "how-the-whale-got-his-throat" },
    rights: "Public domain in the United States. Text from the Standard Ebooks edition, dedicated to the public domain (CC0 1.0)." },
  { file: "la-tortuga-gigante.epub", lang: "es", title: "La tortuga gigante", author: "Horacio Quiroga", year: 1918,
    from: { wikisource: "La tortuga gigante" }, dropcap: "H", // the 1918 edition's illustrated initial is an image
    rights: "Dominio público. Texto de Wikisource en español." },
  { file: "almohadon-de-pluma.epub", lang: "es", title: "El almohadón de pluma", author: "Horacio Quiroga", year: 1907,
    from: { wikisource: "El almohadón de pluma" },
    rights: "Dominio público. Texto de Wikisource en español." },
  { file: "rayo-de-luna.epub", lang: "es", title: "El rayo de luna", author: "Gustavo Adolfo Bécquer", year: 1862,
    from: { wikisource: "El rayo de luna" },
    rights: "Dominio público. Texto de Wikisource en español." },
];

const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const decode = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const paragraphs = html => [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)]
  .map(m => decode(m[1].replace(/<br\s*\/?>/g, " ").replace(/<[^>]+>/g, "")).replace(/[⁠­]/g, "").replace(/\s+/g, " ").trim())
  .filter(p => p.length > 1);

async function text(url, init) { const r = await fetch(url, { headers: { "user-agent": "VicariaBuild/1.0 (public-domain texts for a reading app)" }, ...init }); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.text(); }
async function source(s) {
  if (s.from.se) {
    const page = await text(s.from.se);
    const at = page.search(new RegExp(`<(section|article)[^>]*\\bid="${s.from.id}"`)); if (at < 0) throw new Error(`${s.title}: not in ${s.from.se}`);
    const tag = page.slice(at).match(/^<(section|article)/)[1]; let depth = 0, end = at;
    for (const m of page.slice(at).matchAll(new RegExp(`<(/?)${tag}\\b`, "g"))) { depth += m[1] ? -1 : 1; if (!depth) { end = at + m.index + m[0].length; break; } }
    // pictures and their captions ("This is the picture of...") read oddly without the pictures
    return { paras: paragraphs(page.slice(at, end).replace(/<figure[\s\S]*?<\/figure>/g, "")), url: `https://standardebooks.org/ebooks/${s.from.se.split("/ebooks/")[1].split("/text/")[0]}` };
  }
  const api = new URL("https://es.wikisource.org/w/api.php");
  for (const [k, v] of Object.entries({ action: "parse", page: s.from.wikisource, prop: "text", format: "json", formatversion: "2" })) api.searchParams.set(k, v);
  const html = JSON.parse(await text(api.href)).parse.text.replace(/<style[\s\S]*?<\/style>/g, "");
  return { paras: paragraphs(html), url: `https://es.wikisource.org/wiki/${encodeURIComponent(s.from.wikisource.replace(/ /g, "_"))}` };
}

function epub(s, paras, url) {
  const id = `urn:vicaria:start:${s.file.replace(/\.epub$/, "")}`;
  const container = `<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="${s.lang}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">${id}</dc:identifier><dc:title>${esc(s.title)}</dc:title><dc:creator>${esc(s.author)}</dc:creator>
    <dc:language>${s.lang}</dc:language><dc:date>${s.year}</dc:date><dc:source>${esc(url)}</dc:source><dc:rights>${esc(s.rights)}</dc:rights>
    <meta property="dcterms:modified">2026-12-07T00:00:00Z</meta>
  </metadata>
  <manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="story" href="story.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine><itemref idref="story"/></spine>
</package>`;
  const nav = `<?xml version="1.0" encoding="UTF-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${s.lang}"><head><title>${esc(s.title)}</title></head><body><nav epub:type="toc"><ol><li><a href="story.xhtml">${esc(s.title)}</a></li></ol></nav></body></html>`;
  const story = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${s.lang}">
<head><title>${esc(s.title)}</title></head>
<body><section epub:type="bodymatter">
<h1>${esc(s.title)}</h1>
<p><em>${esc(s.author)}</em></p>
${paras.map(p => `<p>${esc(p)}</p>`).join("\n")}
</section></body></html>`;
  return zipSync({ mimetype: [strToU8("application/epub+zip"), { level: 0 }], "META-INF/container.xml": strToU8(container), "OEBPS/content.opf": strToU8(opf), "OEBPS/nav.xhtml": strToU8(nav), "OEBPS/story.xhtml": strToU8(story) });
}

const only = process.argv.slice(2);
for (const s of STORIES.filter(s => !only.length || only.includes(s.file))) {
  const { paras, url } = await source(s);
  if (s.dropcap && !paras[0].startsWith(s.dropcap)) paras[0] = s.dropcap + paras[0];
  const words = paras.reduce((n, p) => n + p.split(/\s+/).length, 0);
  if (words < 800) throw new Error(`${s.title}: only ${words} words, the source changed`);
  const bytes = epub(s, paras, url);
  writeFileSync(new URL(`../public/classics/${s.file}`, import.meta.url), bytes);
  console.log(`${s.file}: ${paras.length} paragraphs, ${words} words (${Math.round(words / 230)} min to read), ${bytes.length} bytes`);
}
