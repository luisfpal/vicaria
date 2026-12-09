// Books from Wikisource, built on the device from MediaWiki's own API, which answers browsers (origin=*). Wikisource's
// export service sits behind a proof-of-work bot wall (checked 2026-12-08), so the book is assembled here: the work's
// page links its parts as subpages in reading order ("Marianela/I", "Marianela/II"); a part that only lists parts of
// its own (a volume) is opened one level further; each part's text, cleaned, becomes a chapter of an EPUB.
import { zipSync, strToU8 } from "fflate";

export type WsLang = "en" | "es";
export interface WsHit { title: string; lang: WsLang }
export interface WsBook { title: string; author: string; lang: WsLang; url: string; chapters: { title: string; html: string }[] }
type Get = (url: string) => Promise<unknown>;
// Wikimedia's rules for clients like this one (mediawiki.org, "Wikimedia APIs/Rate limits" and "API:Etiquette", read
// 2026-12-08): say who you are (a browser does it with Api-User-Agent), at most three requests at once, about 200 a
// minute, and after a 429 wait as long as Retry-After says (5 s doubling when it says nothing). An unidentified
// client gets 10 a minute: measured the same day, a bare client was refused on its first request.
const WHO = { "Api-User-Agent": "Vicaria (https://github.com/luisfpal/vicaria)" };
export const SPACING_MS = 350; // one request start every 350 ms: about 170 a minute
export function pacedGet(onWait: (seconds: number) => void = () => {}, f: typeof fetch = (...a) => fetch(...a), sleep = (ms: number) => new Promise(r => setTimeout(r, ms))): Get {
  let next = 0;
  return async url => {
    for (let tries = 0; ; tries++) {
      const now = Date.now(), at = Math.max(now, next); next = at + SPACING_MS;
      if (at > now) await sleep(at - now);
      const r = await f(url, { headers: WHO });
      if ((r.status === 429 || r.status === 503) && tries < 3) {
        const s = Math.min(60, Number(r.headers.get("retry-after")) || 5 * 2 ** tries);
        onWait(s); await sleep(s * 1000); next = Date.now() + SPACING_MS; continue;
      }
      if (!r.ok) throw new Error(`Wikisource answered ${r.status}`);
      return r.json();
    }
  };
}
const api = (lang: WsLang, params: Record<string, string>) =>
  `https://${lang}.wikisource.org/w/api.php?` + new URLSearchParams({ format: "json", formatversion: "2", origin: "*", ...params });
const AUTHOR_NS: Record<WsLang, string> = { en: "Author", es: "Autor" };
export const MAX_PARTS = 400;
// headers, the previous and next boxes, notices and edit links: Wikisource's own furniture, never the text
const FURNITURE = /\b(ws-noexport|ws-header|wsbox-[\w-]+|noprint|mw-editsection|reference|ambox|navbox|headertemplate)\b/;

const under = (title: string) => title.replace(/ /g, "_");
const unwiki = (href: string) => { try { return decodeURIComponent(href).replace(/_/g, " "); } catch { return href.replace(/_/g, " "); } };

// Works, not chapters: a search finds "Marianela/XXII" as readily as "Marianela"
export async function searchWikisource(q: string, lang: WsLang, get: Get = pacedGet()): Promise<WsHit[]> {
  const j = await get(api(lang, { action: "query", list: "search", srsearch: q, srnamespace: "0", srlimit: "20" })) as { query?: { search?: { title: string }[] } };
  const seen = new Set<string>(), out: WsHit[] = [];
  for (const { title } of j.query?.search ?? []) {
    const work = title.split("/")[0];
    if (!seen.has(work)) { seen.add(work); out.push({ title: work, lang }); }
  }
  return out.slice(0, 6);
}

// The subpages a page links to, in the order they appear: the parts of the work in reading order
export function partsOf(html: string, title: string): string[] {
  const pre = "/wiki/" + under(title) + "/", out: string[] = [];
  for (const m of html.matchAll(/href="([^"#?]+)/g)) {
    const href = unwiki(m[1]).replace(/ /g, "_");
    if (!href.startsWith(pre)) continue;
    const t = unwiki(m[1].slice(6));
    if (!out.includes(t)) out.push(t);
  }
  return out;
}
export function authorOf(html: string, lang: WsLang): string {
  const m = html.match(new RegExp(`href="/wiki/${AUTHOR_NS[lang]}:([^"#?]+)"`));
  return m ? unwiki(m[1]) : "";
}
const words = (html: string) => html.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length;

export async function wikisourceBook(hit: WsHit, onStep: (done: number, of: number) => void = () => {}, get: Get = pacedGet()): Promise<WsBook> {
  // the cleaner (htmlparser2) loads only to build a book, never to search
  const { cleanFragment } = await import("./article");
  const page = async (t: string) => ((await get(api(hit.lang, { action: "parse", page: t, prop: "text", disableeditsection: "1", redirects: "1" }))) as { parse?: { text?: string } }).parse?.text ?? "";
  const main = await page(hit.title);
  if (!main) throw new Error("Wikisource has no such page");
  const author = authorOf(main, hit.lang);
  let parts = partsOf(main, hit.title).slice(0, MAX_PARTS);
  const fetched = new Map<string, string>();
  // two at a time, paced by `get`: inside Wikimedia's limits for any reader on any network
  const fetchAll = async (ts: string[]) => {
    let i = 0;
    const one = async () => { while (i < ts.length) { const t = ts[i++]; fetched.set(t, await page(t)); onStep(fetched.size, Math.max(fetched.size, parts.length)); } };
    await Promise.all([one(), one()]);
  };
  await fetchAll(parts);
  // a volume that only lists its chapters is opened one level further
  const flat: string[] = [];
  for (const p of parts) {
    const sub = partsOf(fetched.get(p) ?? "", p);
    if (sub.length >= 2 && words(cleanFragment(fetched.get(p) ?? "", FURNITURE)) < 400) flat.push(...sub); else flat.push(p);
  }
  if (flat.length !== parts.length) { parts = flat.slice(0, MAX_PARTS); await fetchAll(parts.filter(p => !fetched.has(p))); }
  const chapters = (parts.length ? parts : [hit.title]).map(t => ({ title: t.split("/").pop() || t, html: cleanFragment(parts.length ? fetched.get(t) ?? "" : main, FURNITURE) })).filter(c => words(c.html) > 0);
  if (!chapters.length) throw new Error("This page has no text to read");
  return { title: hit.title, author: author || "Wikisource", lang: hit.lang, url: `https://${hit.lang}.wikisource.org/wiki/${encodeURIComponent(under(hit.title))}`, chapters };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export function bookEpub(b: WsBook): Uint8Array {
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = { mimetype: [strToU8("application/epub+zip"), { level: 0 }] };
  files["META-INF/container.xml"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  const page = (title: string, body: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${b.lang}"><head><title>${esc(title)}</title></head><body>${body}</body></html>`;
  // a chapter that opens with its own heading keeps it alone ("I" twice read as a mistake); the title still names it in
  // the contents
  const own = (html: string) => /<h[1-4]>/.test(html.slice(0, 600));
  b.chapters.forEach((c, i) => { files[`OEBPS/c${i}.xhtml`] = strToU8(page(c.title, `<section>${own(c.html) ? "" : `<h2>${esc(c.title)}</h2>`}${c.html}</section>`)); });
  files["OEBPS/nav.xhtml"] = strToU8(page(b.title, `<nav epub:type="toc"><ol>${b.chapters.map((c, i) => `<li><a href="c${i}.xhtml">${esc(c.title)}</a></li>`).join("")}</ol></nav>`));
  files["OEBPS/content.opf"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="${b.lang}"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">${esc(b.url)}</dc:identifier><dc:title>${esc(b.title)}</dc:title><dc:creator>${esc(b.author)}</dc:creator><dc:language>${b.lang}</dc:language>
<dc:source>${esc(b.url)}</dc:source><dc:rights>Public domain, from Wikisource</dc:rights><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta><meta property="vicaria:kind">book</meta></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${b.chapters.map((_, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest>
<spine>${b.chapters.map((_, i) => `<itemref idref="c${i}"/>`).join("")}</spine></package>`);
  return zipSync(files, { level: 6 });
}
