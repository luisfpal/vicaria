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
  // the classics a first launch offers since 1.0.2, chosen by the author: books to live by, in chapters
  { file: "meditations-en.epub", lang: "en", title: "Meditations", author: "Marcus Aurelius", year: 1862, minWords: 40000,
    from: { se: "https://standardebooks.org/ebooks/marcus-aurelius/meditations/george-long/text/single-page", ids: Array.from({ length: 12 }, (_, i) => [`book-${i + 1}`, `Book ${i + 1}`]) },
    rights: "Public domain. Translated by George Long. Text from the Standard Ebooks edition, dedicated to the public domain (CC0 1.0)." },
  { file: "shortness-of-life.epub", lang: "en", title: "On the Shortness of Life", author: "Seneca", year: 1889,
    from: { se: "https://standardebooks.org/ebooks/seneca/dialogues/aubrey-stewart/text/single-page", id: "on-the-shortness-of-life" },
    rights: "Public domain. Translated by Aubrey Stewart. Text from the Standard Ebooks edition, dedicated to the public domain (CC0 1.0)." },
  { file: "meditaciones.epub", lang: "es", title: "Meditaciones", author: "Marco Aurelio", year: 1785, minWords: 30000,
    from: { wikisource: ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"].map(n => [`Soliloquios/Libro ${n}`, `Libro ${n}`]) },
    rights: "Dominio público. Traducción de Jacinto Díaz de Miranda (Soliloquios). Texto de Wikisource en español." },
  { file: "brevedad-de-la-vida.epub", lang: "es", title: "De la brevedad de la vida", author: "Séneca", year: 1884,
    from: { wikisource: "De la brevedad de la vida" },
    rights: "Dominio público. Traducción de Pedro Fernández Navarrete. Texto de Wikisource en español." },
];

const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const decode = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const paragraphs = html => [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)]
  .map(m => decode(m[1].replace(/<br\s*\/?>/g, " ").replace(/<[^>]+>/g, "")).replace(/[⁠­]/g, "").replace(/\s+/g, " ").trim())
  .filter(p => p.length > 1);

async function text(url, init, tries = 4) {
  const r = await fetch(url, { headers: { "user-agent": "VicariaBuild/1.0 (public-domain texts for a reading app)" }, ...init });
  // asked to slow down: wait as long as the server says, then try again
  if (r.status === 429 && tries > 1) { await new Promise(ok => setTimeout(ok, 1000 * (+r.headers.get("retry-after") || 15))); return text(url, init, tries - 1); }
  if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.text();
}
// a section of a Standard Ebooks page by its id, without pictures, captions or note numbers
function seSection(page, id) {
    const at = page.search(new RegExp(`<(section|article)[^>]*\\bid="${id}"`)); if (at < 0) throw new Error(`${id}: not in the page`);
    const tag = page.slice(at).match(/^<(section|article)/)[1]; let depth = 0, end = at;
    for (const m of page.slice(at).matchAll(new RegExp(`<(/?)${tag}\\b`, "g"))) { depth += m[1] ? -1 : 1; if (!depth) { end = at + m.index + m[0].length; break; } }
    // pictures and their captions ("This is the picture of...") read oddly without the pictures
    return paragraphs(page.slice(at, end).replace(/<figure[\s\S]*?<\/figure>/g, "").replace(/<a[^>]*noteref[^>]*>[\s\S]*?<\/a>/g, ""));
}
async function wikisource(title) {
  const api = new URL("https://es.wikisource.org/w/api.php");
  for (const [k, v] of Object.entries({ action: "parse", page: title, prop: "text", format: "json", formatversion: "2" })) api.searchParams.set(k, v);
  // footnote marks and the notes themselves are left out: a voice would read "[1]" aloud
  const html = JSON.parse(await text(api.href)).parse.text.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<sup id="cite&#95;ref-[^"]*-[1-9]" class="reference">[\s\S]*?<\/p>/g, "</p>").replace(/<sup[\s\S]*?<\/sup>/g, "").replace(/<(div|ol)[^>]*class="[^"]*\breferences?\b[\s\S]*?<\/\1>/g, "");
  // a translator's note is the text after the second mark of the same note (an id ending in -1, -2...), up to the end of
  // its paragraph; above, it goes with its mark. The chapter index is a paragraph
  // of numerals ("I - II - III ..."): both are left out, and so are the note marks in the text
  return paragraphs(html).filter(p => !/^\[\d+\]/.test(p) && !/^[IVXLC]+( - [IVXLC]+)+\s*$/.test(p)).map(p => p.replace(/\s?\[\d+\]/g, ""));
}
// the text: one run of paragraphs, or chapters with their headings ([heading, paragraphs])
async function source(s) {
  if (s.from.se) {
    const page = await text(s.from.se), url = `https://standardebooks.org/ebooks/${s.from.se.split("/ebooks/")[1].split("/text/")[0]}`;
    if (s.from.ids) return { chapters: s.from.ids.map(([id, head]) => [head, seSection(page, id)]), url };
    return { paras: seSection(page, s.from.id), url };
  }
  const w = s.from.wikisource;
  // one page at a time: Wikisource refuses quick bursts (429)
  if (Array.isArray(w)) { const chapters = []; for (const [page, head] of w) { chapters.push([head, await wikisource(page)]); await new Promise(r => setTimeout(r, 1500)); } return { chapters, url: `https://es.wikisource.org/wiki/${encodeURIComponent(w[0][0].split("/")[0].replace(/ /g, "_"))}` }; }
  return { paras: await wikisource(w), url: `https://es.wikisource.org/wiki/${encodeURIComponent(w.replace(/ /g, "_"))}` };
}

function epub(s, paras, url, chapters) {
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
${chapters ? chapters.map(([h, ps]) => `<h2>${esc(h)}</h2>\n${ps.map(p => `<p>${esc(p)}</p>`).join("\n")}`).join("\n") : paras.map(p => `<p>${esc(p)}</p>`).join("\n")}
</section></body></html>`;
  return zipSync({ mimetype: [strToU8("application/epub+zip"), { level: 0 }], "META-INF/container.xml": strToU8(container), "OEBPS/content.opf": strToU8(opf), "OEBPS/nav.xhtml": strToU8(nav), "OEBPS/story.xhtml": strToU8(story) });
}

const only = process.argv.slice(2);
for (const s of STORIES.filter(s => !only.length || only.includes(s.file))) {
  const { paras: one, chapters, url } = await source(s);
  const paras = one ?? chapters.flatMap(c => c[1]);
  if (s.dropcap && !paras[0].startsWith(s.dropcap)) paras[0] = s.dropcap + paras[0];
  const words = paras.reduce((n, p) => n + p.split(/\s+/).length, 0);
  if (words < (s.minWords ?? 800) || chapters?.some(c => c[1].length < 3)) throw new Error(`${s.title}: only ${words} words, the source changed`);
  const bytes = epub(s, paras, url, chapters);
  writeFileSync(new URL(`../public/classics/${s.file}`, import.meta.url), bytes);
  console.log(`${s.file}: ${paras.length} paragraphs, ${words} words (${Math.round(words / 230)} min to read), ${bytes.length} bytes`);
  console.log(`  begins: ${paras[0].slice(0, 110)}\n  ends:   ${paras.at(-1).slice(-110)}`);
}
