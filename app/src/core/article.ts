// Substack, newsletter, and web article extractor -> clean offline EPUB 3 package.
// Zero new dependencies: reuses htmlparser2 + fflate already bundled for EPUB parsing.
// Security: strips scripts, forms, iframes, trackers, and remote images; only clean semantic prose remains.
import { parseDocument, DomUtils } from "htmlparser2";
import type { AnyNode, Element } from "domhandler";
import { zipSync, strToU8 } from "fflate";

export interface ExtractedArticle {
  title: string;
  author: string;
  lang: string;
  sourceUrl?: string;
  bodyHtml: string;
  wordCount: number;
}

const isEl = (n: AnyNode | null | undefined): n is Element =>
  !!n && (n.type === "tag" || n.type === "script" || n.type === "style");

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const DROP_TAGS = new Set([
  "script", "style", "noscript", "template", "iframe", "object", "embed", "applet",
  "form", "input", "button", "select", "textarea", "nav", "header", "footer",
  "aside", "svg", "canvas", "audio", "video", "source", "figure", "img", "picture",
]);

const NOISE_CLASS_RE = /\b(subscribe|subscription|paywall|comments?|comment-list|share-?bar|social|cookie|consent|newsletter|sidebar|related-posts?|recommended|footer|navbar|breadcrumb|promo|banner|modal|popup|like-button|post-ufi|pencraft-button)\b/i;

const KEEP_TAGS = new Set([
  "h1", "h2", "h3", "h4", "h5", "h6", "p", "blockquote", "ul", "ol", "li",
  "pre", "code", "em", "i", "strong", "b", "u", "s", "sub", "sup", "hr", "br", "a",
]);

function isNoise(el: Element): boolean {
  const tag = el.name.toLowerCase();
  if (DROP_TAGS.has(tag)) return true;
  if (el.attribs.hidden != null || el.attribs["aria-hidden"] === "true") return true;
  const role = (el.attribs.role || "").toLowerCase();
  if (role === "navigation" || role === "banner" || role === "contentinfo" || role === "complementary" || role === "dialog") return true;
  const sig = `${el.attribs.class || ""} ${el.attribs.id || ""}`;
  if (NOISE_CLASS_RE.test(sig) && tag !== "article" && tag !== "main" && tag !== "body") return true;
  return false;
}

function proseLength(el: Element): number {
  let len = 0;
  const walk = (nodes: AnyNode[]) => {
    for (const n of nodes) {
      if (!isEl(n) || isNoise(n)) continue;
      const t = n.name.toLowerCase();
      if (t === "p" || t === "blockquote" || t === "li") {
        const txt = DomUtils.textContent(n).replace(/\s+/g, " ").trim();
        if (txt.length >= 25) len += txt.length;
      } else {
        walk(n.children);
      }
    }
  };
  walk(el.children);
  return len;
}

function findMainContainer(root: AnyNode[]): Element | null {
  const all = DomUtils.findAll(n => isEl(n), root) as Element[];
  // 1. Substack / newsletter specific clean body selectors
  for (const el of all) {
    const cls = el.attribs.class || "";
    if (/\b(available-content|body markup|post-content|entry-content|article-content)\b/i.test(cls)) {
      if (proseLength(el) >= 180) return el;
    }
  }
  // 2. Semantic <article> or <main>
  const semantic = all.filter(e => {
    const tag = e.name.toLowerCase();
    return tag === "article" || tag === "main" || (e.attribs.role || "").toLowerCase() === "main";
  });
  let best: Element | null = null;
  let bestScore = 0;
  for (const el of semantic) {
    const sc = proseLength(el);
    if (sc > bestScore) { bestScore = sc; best = el; }
  }
  if (best && bestScore >= 180) return best;

  // 3. Fallback: best <section>/<div> container by prose density
  for (const el of all) {
    const tag = el.name.toLowerCase();
    if (tag !== "div" && tag !== "section" && tag !== "body") continue;
    if (isNoise(el)) continue;
    const sc = proseLength(el);
    if (sc > bestScore) { bestScore = sc; best = el; }
  }
  return best || (all.find(e => e.name.toLowerCase() === "body") ?? null);
}

function serializeClean(nodes: AnyNode[]): string {
  const out: string[] = [];
  const walk = (ns: AnyNode[]) => {
    for (const n of ns) {
      if (n.type === "text") {
        const t = n.data.replace(/\s+/g, " ");
        if (t.trim()) out.push(esc(t));
        else if (t.length) out.push(" ");
        continue;
      }
      if (!isEl(n) || isNoise(n)) continue;
      const tag = n.name.toLowerCase();
      if (!KEEP_TAGS.has(tag)) {
        walk(n.children);
        continue;
      }
      if (tag === "br" || tag === "hr") {
        out.push(`<${tag}/>`);
        continue;
      }
      if (tag === "a") {
        const href = (n.attribs.href || "").trim();
        if (/^https?:\/\//i.test(href) && !/[\u0000-\u001f]/.test(href)) {
          out.push(`<a href="${esc(href)}">`);
          walk(n.children);
          out.push("</a>");
        } else {
          walk(n.children);
        }
        continue;
      }
      // Demote extra h1 inside article body to h2 so the article title stays the single h1
      const emit = tag === "h1" ? "h2" : tag;
      out.push(`<${emit}>`);
      walk(n.children);
      out.push(`</${emit}>`);
    }
  };
  walk(nodes);
  return out.join("").replace(/<(p|li|blockquote|h[2-6])>\s*<\/\1>/g, "").trim();
}

function metaContent(root: AnyNode[], keys: string[]): string {
  const metas = DomUtils.findAll(n => isEl(n) && n.name.toLowerCase() === "meta", root) as Element[];
  for (const k of keys) {
    const m = metas.find(el => (el.attribs.property || el.attribs.name || "").toLowerCase() === k);
    const val = (m?.attribs.content || "").replace(/\s+/g, " ").trim();
    if (val) return val;
  }
  return "";
}

function jsonLdAuthor(root: AnyNode[]): string {
  const scripts = DomUtils.findAll(
    n => isEl(n) && n.name.toLowerCase() === "script" && (n.attribs.type || "").toLowerCase().includes("ld+json"),
    root,
  ) as Element[];
  for (const s of scripts) {
    try {
      const data = JSON.parse(DomUtils.textContent(s));
      const arr = Array.isArray(data) ? data : [data];
      for (const item of arr) {
        const a = item?.author;
        if (typeof a === "string" && a.trim()) return a.trim();
        if (a && typeof a.name === "string" && a.name.trim()) return a.name.trim();
        if (Array.isArray(a) && typeof a[0]?.name === "string" && a[0].name.trim()) return a[0].name.trim();
      }
    } catch { /* ignore invalid json-ld */ }
  }
  return "";
}

export function extractArticle(html: string, sourceUrl?: string): ExtractedArticle {
  const doc = parseDocument(html, { decodeEntities: true });
  const htmlEl = DomUtils.findOne(n => isEl(n) && n.name.toLowerCase() === "html", doc.children, true) as Element | null;
  const lang = ((htmlEl?.attribs.lang || "en").split(/[-_]/)[0] || "en").toLowerCase().replace(/[^a-z]/g, "") || "en";

  const h1 = DomUtils.findOne(n => isEl(n) && n.name.toLowerCase() === "h1", doc.children, true) as Element | null;
  const titleEl = DomUtils.findOne(n => isEl(n) && n.name.toLowerCase() === "title", doc.children, true) as Element | null;
  const rawTitle =
    metaContent(doc.children, ["og:title", "twitter:title"]) ||
    (h1 ? DomUtils.textContent(h1).replace(/\s+/g, " ").trim() : "") ||
    (titleEl ? DomUtils.textContent(titleEl).replace(/\s+/g, " ").trim() : "") ||
    "Saved article";
  const title = rawTitle.replace(/\s*[|\-]\s*Substack\s*$/i, "").trim().slice(0, 220) || "Saved article";

  let host = "";
  if (sourceUrl) {
    try { host = new URL(sourceUrl).hostname.replace(/^www\./, ""); } catch { /* ignore */ }
  }
  const author = (
    metaContent(doc.children, ["author", "article:author", "parsely-author"]) ||
    jsonLdAuthor(doc.children) ||
    metaContent(doc.children, ["og:site_name"]) ||
    host ||
    "Web article"
  ).slice(0, 140);

  const main = findMainContainer(doc.children);
  const bodyHtml = main ? serializeClean(main.children) : "";
  const plainText = DomUtils.textContent(parseDocument(bodyHtml)).replace(/\s+/g, " ").trim();
  const wordCount = plainText ? plainText.split(/\s+/).length : 0;
  if (wordCount < 15) {
    throw new Error("Could not find readable article text on this page.");
  }
  return { title, author, lang, sourceUrl, bodyHtml, wordCount };
}

export function articleFromText(title: string, rawText: string, author = "Saved article", sourceUrl?: string): ExtractedArticle {
  const cleanTitle = title.trim().slice(0, 220) || "Saved article";
  const cleanAuthor = author.trim().slice(0, 140) || "Saved article";
  const blocks = rawText.replace(/\r\n/g, "\n").trim().split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  if (!blocks.length) throw new Error("Paste the article text first.");
  const htmlParts = blocks.map(b => {
    const h = b.match(/^(#{1,4})\s+(.+)$/);
    if (h) {
      const lvl = Math.min(4, Math.max(2, h[1].length + 1));
      return `<h${lvl}>${esc(h[2].trim())}</h${lvl}>`;
    }
    if (b.startsWith("> ")) {
      return `<blockquote><p>${esc(b.replace(/^>\s?/gm, "").trim())}</p></blockquote>`;
    }
    return `<p>${esc(b).replace(/\n/g, "<br/>")}</p>`;
  });
  const wordCount = rawText.trim().split(/\s+/).length;
  return { title: cleanTitle, author: cleanAuthor, lang: "en", sourceUrl, bodyHtml: htmlParts.join("\n"), wordCount };
}

// Package an extracted article into a clean, standards-compliant EPUB 3 archive.
export function buildArticleEpub(article: ExtractedArticle): Uint8Array {
  const id = `urn:vicaria:article:${Date.now().toString(36)}`;
  const safeTitle = esc(article.title);
  const safeAuthor = esc(article.author);
  const safeLang = esc(article.lang || "en");
  const sourceLine = article.sourceUrl && /^https?:\/\//i.test(article.sourceUrl)
    ? `<p class="src"><a href="${esc(article.sourceUrl)}">${esc(article.sourceUrl)}</a></p>`
    : "";

  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="${safeLang}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">${id}</dc:identifier>
    <dc:title>${safeTitle}</dc:title>
    <dc:creator>${safeAuthor}</dc:creator>
    <dc:language>${safeLang}</dc:language>
    <meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d{3}Z$/, "Z")}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="article" href="article.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="article"/>
  </spine>
</package>`;

  const nav = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${safeLang}">
<head><title>${safeTitle}</title></head>
<body><nav epub:type="toc"><ol><li><a href="article.xhtml">${safeTitle}</a></li></ol></nav></body>
</html>`;

  const xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${safeLang}">
<head><title>${safeTitle}</title></head>
<body>
  <article>
    <h1>${safeTitle}</h1>
    <p><em>${safeAuthor}</em></p>
    ${sourceLine}
    <hr/>
    ${article.bodyHtml}
  </article>
</body>
</html>`;

  return zipSync({
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8(containerXml),
    "OEBPS/content.opf": strToU8(opf),
    "OEBPS/nav.xhtml": strToU8(nav),
    "OEBPS/article.xhtml": strToU8(xhtml),
  }, { level: 6 });
}

// ---- YouTube video transcript & X/Twitter post helpers ----
export function youtubeIdFromUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (/^(www\.|m\.)?youtube\.com$/i.test(u.hostname)) {
      if (u.pathname === "/watch") return u.searchParams.get("v");
      const m = u.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})/);
      return m ? m[1] : null;
    }
    if (/^youtu\.be$/i.test(u.hostname)) {
      const m = u.pathname.match(/^\/([A-Za-z0-9_-]{11})/);
      return m ? m[1] : null;
    }
  } catch { /* ignore */ }
  return null;
}

export function xStatusFromUrl(url: string): { user: string; id: string } | null {
  try {
    const u = new URL(url);
    if (!/^(www\.|mobile\.)?(x\.com|twitter\.com)$/i.test(u.hostname)) return null;
    const m = u.pathname.match(/^\/([A-Za-z0-9_]+)\/status\/(\d+)/);
    return m ? { user: m[1], id: m[2] } : null;
  } catch { return null; }
}

export function parseYoutubeCaptionTrack(watchHtml: string): { title: string; author: string; captionUrl: string; lang: string } | null {
  const titleMatch = watchHtml.match(/"title"\s*:\s*"((?:\\.|[^"\\])*)"/);
  const authorMatch = watchHtml.match(/"author"\s*:\s*"((?:\\.|[^"\\])*)"/);
  const capMatch = watchHtml.match(/"captionTracks"\s*:\s*(\[[\s\S]*?\])/);
  if (!capMatch) return null;
  try {
    const tracks = JSON.parse(capMatch[1]) as { baseUrl?: string; languageCode?: string; kind?: string }[];
    const pick = tracks.find(tr => tr.languageCode?.startsWith("en") && tr.kind !== "asr")
      || tracks.find(tr => tr.languageCode?.startsWith("en"))
      || tracks.find(tr => tr.languageCode?.startsWith("es"))
      || tracks[0];
    if (!pick?.baseUrl) return null;
    const unesc = (s: string) => { try { return JSON.parse(`"${s}"`); } catch { return s; } };
    return {
      title: titleMatch ? unesc(titleMatch[1]) : "YouTube Talk",
      author: authorMatch ? unesc(authorMatch[1]) : "YouTube",
      captionUrl: pick.baseUrl,
      lang: (pick.languageCode || "en").slice(0, 2),
    };
  } catch { return null; }
}

export function youtubeXmlToArticle(xml: string, meta: { title: string; author: string; lang: string; sourceUrl: string }): ExtractedArticle {
  const doc = parseDocument(xml, { xmlMode: true });
  const nodes = DomUtils.findAll(n => isEl(n) && n.name === "text", doc.children);
  const paras: string[] = [];
  let buf: string[] = [];
  let bucketStart = -1;
  const fmtTime = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

  for (const node of nodes) {
    const start = Number((node as Element).attribs.start || 0);
    const txt = DomUtils.textContent(node).replace(/\s+/g, " ").trim();
    if (!txt) continue;
    if (bucketStart < 0) bucketStart = start;
    if (start - bucketStart >= 45 && buf.length) {
      paras.push(`[${fmtTime(bucketStart)}] ${buf.join(" ")}`);
      buf = [];
      bucketStart = start;
    }
    buf.push(txt);
  }
  if (buf.length) paras.push(`[${fmtTime(Math.max(0, bucketStart))}] ${buf.join(" ")}`);
  if (!paras.length) throw new Error("No captions were found for this video.");
  const bodyHtml = paras.map(p => `<p>${esc(p)}</p>`).join("\n");
  const wordCount = paras.join(" ").split(/\s+/).filter(Boolean).length;
  return { title: meta.title, author: meta.author, lang: meta.lang, sourceUrl: meta.sourceUrl, bodyHtml, wordCount };
}

// Unified content ingestion pipeline: YouTube video, X post/thread, Substack, or web essay -> clean EPUB bytes.
export async function fetchArticleEpub(
  rawUrl: string,
  fetchText: (u: string) => Promise<string>,
): Promise<{ title: string; bytes: Uint8Array; filename: string; sourceKind: "youtube" | "x" | "essay" }> {
  const clean = rawUrl.trim();
  if (!/^https:\/\//i.test(clean)) throw new Error("Only HTTPS links are supported.");

  const ytId = youtubeIdFromUrl(clean);
  if (ytId) {
    const html = await fetchText(`https://www.youtube.com/watch?v=${ytId}`);
    const meta = parseYoutubeCaptionTrack(html);
    if (!meta) throw new Error("No captions available for this YouTube video.");
    const xml = await fetchText(meta.captionUrl);
    const art = youtubeXmlToArticle(xml, { title: meta.title, author: meta.author, lang: meta.lang, sourceUrl: clean });
    const bytes = buildArticleEpub(art);
    const slug = art.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "youtube-talk";
    return { title: art.title, bytes, filename: `${slug}.epub`, sourceKind: "youtube" };
  }

  const xPost = xStatusFromUrl(clean);
  if (xPost) {
    const raw = await fetchText(`https://api.fxtwitter.com/${xPost.user}/status/${xPost.id}`);
    const j = JSON.parse(raw) as { tweet?: { text?: string; article?: { title?: string; preview_text?: string }; author?: { name?: string } } };
    const tw = j?.tweet;
    const body = tw?.article?.preview_text || tw?.text || "";
    if (!body.trim()) throw new Error("Could not read this X post.");
    const title = tw?.article?.title || `Post by @${xPost.user}`;
    const author = tw?.author?.name || `@${xPost.user}`;
    const art = articleFromText(title, body, author, clean);
    const bytes = buildArticleEpub(art);
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "x-post";
    return { title: art.title, bytes, filename: `${slug}.epub`, sourceKind: "x" };
  }

  const html = await fetchText(clean);
  const art = extractArticle(html, clean);
  const bytes = buildArticleEpub(art);
  const slug = art.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "essay";
  return { title: art.title, bytes, filename: `${slug}.epub`, sourceKind: "essay" };
}
