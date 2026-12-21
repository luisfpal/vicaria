// Substack, newsletter, and web article extractor -> clean offline EPUB 3 package.
// Zero new dependencies: reuses htmlparser2 + fflate already bundled for EPUB parsing.
// Security: strips scripts, forms, iframes, trackers, and remote images; only clean semantic prose remains.
import { parseDocument, DomUtils } from "htmlparser2";
import type { AnyNode, Element } from "domhandler";
import { zipSync, strToU8 } from "fflate";
import { youtubeIdFromUrl } from "./yt-id";
export { youtubeIdFromUrl };
import type { ContentKind } from "./types";

export interface ArticleImage { id: string; href: string; mime: string; bytes: Uint8Array; cover?: boolean }
export interface ExtractedArticle {
  title: string;
  author: string;
  lang: string;
  sourceUrl?: string;
  kind?: ContentKind;
  platform?: string;
  bodyHtml: string;
  wordCount: number;
  images?: ArticleImage[];
}

const TRACKING_PARAMS = /^(utm_.*|si|sci|fbclid|gclid|igshid|mc_cid|mc_eid|ref|ref_src|feature|t|s)$/i;

export function cleanTrackingUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    for (const k of [...u.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(k)) u.searchParams.delete(k);
    }
    return u.toString();
  } catch {
    return raw.trim();
  }
}

export function detectPlatform(url?: string): { kind: ContentKind; label: string; badge: string } {
  if (!url) return { kind: "article", label: "Article", badge: "Article" };
  try {
    const h = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
    if (/spotify\.com$/i.test(h)) return { kind: "podcast", label: "Spotify", badge: "Podcast · Spotify" };
    if (/podcasts\.apple\.com$|overcast\.fm$|pocketcasts\.com$|pca\.st$/i.test(h)) return { kind: "podcast", label: "Podcast", badge: "Podcast" };
    if (/^((m|music)\.)?youtube(-nocookie)?\.com$|^youtu\.be$/i.test(h)) return { kind: "video", label: "YouTube", badge: "Video · YouTube" };
    if (/^(mobile\.)?(x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com$/i.test(h)) return { kind: "post", label: "X", badge: "Post · X" };
    if (/substack\.com$/i.test(h)) return { kind: "article", label: "Substack", badge: "Article · Substack" };
    if (/arxiv\.org$/i.test(h)) return { kind: "article", label: "arXiv", badge: "Paper · arXiv" };
    if (/wikipedia\.org$/i.test(h)) return { kind: "article", label: "Wikipedia", badge: "Article · Wikipedia" };
    return { kind: "article", label: h, badge: `Article · ${h}` };
  } catch {
    return { kind: "article", label: "Web", badge: "Article" };
  }
}

const isEl = (n: AnyNode | null | undefined): n is Element =>
  !!n && (n.type === "tag" || n.type === "script" || n.type === "style");

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const DROP_TAGS = new Set([
  "head", "title", "meta", "link",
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

// Page furniture a reader should never see or hear: navigation and archive links, share and read-more prompts,
// comment counts, back-to-top, sign-up and copyright lines (all seen in the built-in essays, 2026-12-06).
const FURNITURE_RE = /^(?:read more|continue reading|share(?: this)?|tweet|comments?(?: back to top)?|back to top|subscribe(?: now)?|sign up\b.*|feeds?|archives?(?: \u00bb)?|most popular\b.*|related (?:posts|articles)|you (?:may|might) also like\b.*|leave a (?:comment|reply)|posted in\b.*|filed under\b.*|tags?:.*|know more|references)$/i;
const COPYRIGHT_RE = /^(?:\u00a9|\(c\)|copyright\b)|all rights reserved|\bunder copyright\b|\breproduced here with the permission\b|^in academic work, please cite\b/i;
// a site's own promotion inside the body: sign-up, subscription, patronage and shop lines
const PROMO_RE = /^(?:if you (?:like|enjoy|enjoyed)\b[^,]{0,60},\s*)?(?:sign up|subscribe)\b|\bvisit our patreon\b|^to support\b.{0,60}\bpatreon\b|^buy it here\b|^we made a (?:fancy )?pdf\b|\bplease consider (?:making a donation|donating|supporting us)\b|^if you value (?:these|this|our) (?:resources|work|site)\b/i;
// a short paragraph is page furniture when every sentence in it is: "This material remains under copyright ... If you
// value these resources, please consider making a donation" is two sentences, each one a notice
const boilerplate = (txt: string) => {
  if (txt.length > 600) return false;
  const ss = txt.split(/(?<=[.!?])\s+(?=[A-Z\u00a9(])/);
  return ss.length <= 4 && ss.every(x => x.length <= 260 && (COPYRIGHT_RE.test(x) || PROMO_RE.test(x)));
};
const COUNT_RE = /\b\d+\s+comments?\b|\btweet\b/i;
const textOf = (el: Element) => DomUtils.textContent(el).replace(/\s+/g, " ").trim();
function linkShare(el: Element): number {
  const txt = textOf(el); if (!txt) return 0;
  const links = (DomUtils.findAll(n => isEl(n) && n.name.toLowerCase() === "a", el.children) as Element[]).reduce((n, a) => n + textOf(a).length, 0);
  return links / txt.length;
}
function isFurniture(el: Element): boolean {
  const tag = el.name.toLowerCase();
  if (/^h[1-6]$/.test(tag)) return false; // headings stay, even when they are links
  const txt = textOf(el);
  if (!txt) return false;
  if (txt.length <= 80 && FURNITURE_RE.test(txt.replace(/[.:!\s]+$/, ""))) return true;
  if (boilerplate(txt)) return true;
  if (txt.length <= 80 && COUNT_RE.test(txt) && linkShare(el) > 0.3) return true;
  if (tag === "ul" || tag === "ol") {
    const items = el.children.filter(c => isEl(c) && c.name.toLowerCase() === "li") as Element[];
    return items.length > 0 && items.filter(li => linkShare(li) > 0.7 && textOf(li).length < 120).length / items.length >= 0.6;
  }
  return txt.length < 120 && linkShare(el) > 0.7;
}

const BLOCK_TAGS = new Set([
  "h1", "h2", "h3", "h4", "h5", "h6", "p", "blockquote", "ul", "ol", "li", "pre", "hr",
]);

function proseLength(el: Element): number {
  let len = 0;
  let looseLen = 0;
  const walk = (nodes: AnyNode[]) => {
    for (const n of nodes) {
      if (n.type === "text") {
        const txt = n.data.replace(/\s+/g, " ").trim();
        if (txt.length >= 40) looseLen += txt.length;
        continue;
      }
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
  return len >= 180 ? len : Math.max(len, looseLen);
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

// Margin notes (Tufte-style sidenotes, "MarginNote" spans) sit inside a sentence in the page's markup and show in the
// margin on a wide screen; kept in place they split the sentence on a phone and in the voice. They become footnotes:
// a note number where they were, the note itself in an aside the reader opens on a tap (and the voice skips).
const SIDE_NOTE_RE = /\b(?:side|margin)[-_]?note\b/i;

function serializeClean(nodes: AnyNode[], notes: string[] = []): string {
  const out: string[] = [];
  let inlineBuf: string[] = [];
  let blockDepth = 0;

  const flushInline = () => {
    if (!inlineBuf.length) return;
    const raw = inlineBuf.join("");
    inlineBuf = [];
    // Split bare text runs separated by <br/><br/> (e.g. Paul Graham essays) into real <p> paragraphs.
    const chunks = raw.split(/(?:<br\s*\/>\s*){2,}/gi);
    for (const chunk of chunks) {
      const cleaned = chunk.replace(/^(?:\s|<br\s*\/>)+|(?:\s|<br\s*\/>)+$/gi, "").trim();
      const plain = cleaned.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      if (plain && !(plain.length <= 80 && FURNITURE_RE.test(plain)) && !boilerplate(plain)) out.push(`<p>${cleaned}</p>`);
    }
  };

  const push = (s: string) => {
    if (blockDepth > 0) out.push(s);
    else inlineBuf.push(s);
  };

  const walk = (ns: AnyNode[]) => {
    for (const n of ns) {
      if (n.type === "text") {
        const t = n.data.replace(/\s+/g, " ");
        if (t.trim()) push(esc(t));
        else if (t.length) push(" ");
        continue;
      }
      if (!isEl(n) || isNoise(n)) continue;
      const tag = n.name.toLowerCase();
      if ((BLOCK_TAGS.has(tag) || tag === "div" || tag === "section") && isFurniture(n)) continue;
      if (SIDE_NOTE_RE.test(n.attribs.class || "")) {
        const body = serializeClean(n.children, notes);
        if (body) { const k = notes.length + 1; notes.push(`<aside epub:type="footnote" id="sn${k}">${body}</aside>`); push(`<sup><a epub:type="noteref" href="#sn${k}">${k}</a></sup>`); }
        continue;
      }
      if (!KEEP_TAGS.has(tag)) {
        walk(n.children);
        continue;
      }
      if (tag === "hr") {
        if (blockDepth === 0) flushInline();
        out.push("<hr/>");
        continue;
      }
      if (tag === "br") {
        push("<br/>");
        continue;
      }
      if (tag === "a") {
        const href = (n.attribs.href || "").trim();
        if (/^https?:\/\//i.test(href) && !/[\u0000-\u001f]/.test(href)) {
          push(`<a href="${esc(href)}">`);
          walk(n.children);
          push("</a>");
        } else {
          walk(n.children);
        }
        continue;
      }
      const isBlock = BLOCK_TAGS.has(tag);
      if (isBlock && blockDepth === 0) flushInline();
      // Demote extra h1 inside article body to h2 so the article title stays the single h1
      const emit = tag === "h1" ? "h2" : tag;
      if (isBlock) {
        blockDepth++;
        out.push(`<${emit}>`);
        walk(n.children);
        out.push(`</${emit}>`);
        blockDepth--;
      } else {
        push(`<${emit}>`);
        walk(n.children);
        push(`</${emit}>`);
      }
    }
  };
  walk(nodes);
  flushInline();
  return out.join("").replace(/<(p|li|blockquote|h[2-6])>\s*<\/\1>/g, "").trim();
}

// A fragment of a page (one chapter of a book, say) as clean, well-formed XHTML: the elements whose class matches
// `drop` go first (a site's own headers and navigation) with anything hidden, then the same cleaning an article gets.
export function cleanFragment(html: string, drop?: RegExp): string {
  const doc = parseDocument(html, { decodeEntities: true });
  const hidden = (n: Element) => /display\s*:\s*none/i.test(n.attribs.style || "");
  for (const e of DomUtils.findAll(n => hidden(n) || !!drop && (drop.test(n.attribs.class || "") || drop.test(n.attribs.id || "")), doc.children) as Element[]) DomUtils.removeElement(e);
  const notes: string[] = [];
  const body = serializeClean(doc.children, notes);
  return body + notes.join("");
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

// A page title without the site's name or promotional tails: "Politics and the English Language | The Orwell
// Foundation" is "Politics and the English Language". When the page's own h1 is inside the title, it is the title.
function cleanTitle(raw: string, h1: string, sites: string[]): string {
  const low = (x: string) => x.toLowerCase().replace(/^www\./, "").trim();
  if (h1 && h1.length >= 4 && low(raw).includes(low(h1)) && h1.length < raw.length) return h1.slice(0, 220);
  const names = sites.filter(Boolean).map(low);
  const parts = raw.split(/\s+[|\u2013\u2014-]\s+|\s*[|\u00b7]\s*/).map(x => x.trim()).filter(Boolean);
  const kept = parts.filter(p => !names.some(n => low(p) === n || low(p).replace(/\s+/g, "") === n.replace(/\s+/g, "")) && !/^(summary|full (essay|text)|transcript|blog|home)\b/i.test(p));
  return (kept.length ? kept.join(" - ") : raw).slice(0, 220).trim() || "Saved article";
}

// "by Vannevar Bush" near the top of the page: a short run of capitalised words after "by"
function bylineAuthor(root: AnyNode[]): string {
  const els = DomUtils.findAll(n => isEl(n) && /author|byline/i.test(`${n.attribs.class || ""} ${n.attribs.rel || ""} ${n.attribs.itemprop || ""}`), root) as Element[];
  for (const el of els) { const t = textOf(el).replace(/^by\s+/i, ""); if (/^[A-Z][\w.'-]+(?:\s+[A-Z][\w.'-]+){1,3}$/.test(t)) return t; }
  // a byline is its own short line: "By Name", or a bare "by" followed by the name in its own element; never a "by"
  // inside prose ("discovered by Alan Turing in 1936")
  const name = /^[A-Z][\w.'-]+(?:\s+[A-Z][\w.'-]+){1,3}$/;
  const texts: AnyNode[] = [];
  const walk = (ns: AnyNode[]) => { for (const n of ns) { if (texts.length > 400) return; if (n.type === "text") texts.push(n); else if (isEl(n) && !DROP_TAGS.has(n.name.toLowerCase())) walk(n.children); } };
  walk(root);
  for (const n of texts) {
    const own = (n as unknown as { data: string }).data.replace(/\s+/g, " ").trim();
    const m = /^by\s+(.+)$/i.exec(own);
    if (m && own.length < 60 && name.test(m[1].replace(/[.,]$/, ""))) return m[1].replace(/[.,]$/, "");
    if (/^by$/i.test(own) && n.next && isEl(n.next)) { const t = textOf(n.next); if (name.test(t)) return t; }
  }
  return "";
}

// The page's back matter after the essay ends: how to cite it, its license, its revision history. Each such section
// is a heading and a short paragraph or two; only trailing ones go, so an essay that discusses licenses keeps them.
const END_MATTER_RE = /^(?:citing this (?:work|note|essay|article|post)|how to cite(?: this)?|cite this (?:work|note|essay|article|post|page)|licen[cs]e|copyright|history|revision history|version history|changelog)$/i;
function dropEndMatter(html: string): string {
  for (;;) {
    const heads = [...html.matchAll(/<h([2-6])>(.*?)<\/h\1>/g)];
    const last = heads[heads.length - 1];
    if (!last) return html;
    const label = last[2].replace(/<[^>]+>/g, "").trim(), tail = html.slice(last.index! + last[0].length);
    if (!END_MATTER_RE.test(label) || tail.replace(/<[^>]+>/g, "").length > 600) return html;
    html = html.slice(0, last.index).trimEnd();
  }
}

// classes matched as whole names: "reference" is a footnote marker, "reference-text" the note itself, which stays
const MW_FURNITURE = /(?<![\w-])(ws-noexport|ws-header|wsbox-[\w-]+|noprint|mw-editsection|reference|ambox|navbox|headertemplate|hatnote|dablink|pagenum|ws-pagenum|shortdescription|infobox|mw-empty-elt|sistersitebox)(?![\w-])/;
// a paragraph that advertises rather than says (Paul Graham's essays open with one, and end with a list of
// translations) is dropped wherever it stands; so is a heading left at the very end with nothing under it
const PROMOS = [/^Want to start a startup\? Get funded by Y Combinator\.?$/i, /^([A-Z][a-z]+ ){1,2}Translation( ([A-Z][a-z]+ ){1,2}Translation)*$/];
function dropPromos(html: string): string {
  return html.replace(/(<h[2-6]\b[^>]*>[\s\S]*?<\/h[2-6]>\s*)+$/, "").replace(/<p\b[^>]*>([\s\S]*?)<\/p>/g, (m, inner: string) => PROMOS.some(r => r.test(inner.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim())) ? "" : m);
}
export function extractArticle(html: string, sourceUrl?: string): ExtractedArticle {
  const doc = parseDocument(html, { decodeEntities: true });
  const htmlEl = DomUtils.findOne(n => isEl(n) && n.name.toLowerCase() === "html", doc.children, true) as Element | null;
  const said = ((htmlEl?.attribs.lang || "").split(/[-_]/)[0] || "").toLowerCase().replace(/[^a-z]/g, "");

  const h1 = DomUtils.findOne(n => isEl(n) && n.name.toLowerCase() === "h1", doc.children, true) as Element | null;
  const titleEl = DomUtils.findOne(n => isEl(n) && n.name.toLowerCase() === "title", doc.children, true) as Element | null;
  let host = "";
  if (sourceUrl) {
    try { host = new URL(sourceUrl).hostname.replace(/^www\./, ""); } catch { /* ignore */ }
  }
  const site = metaContent(doc.children, ["og:site_name", "application-name"]);
  const rawTitle =
    metaContent(doc.children, ["og:title", "twitter:title"]) ||
    (titleEl ? DomUtils.textContent(titleEl).replace(/\s+/g, " ").trim() : "") ||
    (h1 ? DomUtils.textContent(h1).replace(/\s+/g, " ").trim() : "") ||
    "Saved article";
  const title = cleanTitle(rawTitle, h1 ? textOf(h1) : "", [site, host, "Substack"]);

  // a person, from the page's metadata or its byline; never the site's domain
  const person = (x: string) => x && !/^[\w.-]+\.[a-z]{2,}$/i.test(x) && x.toLowerCase() !== host ? x : "";
  const author = (
    person(metaContent(doc.children, ["author", "article:author", "parsely-author", "twitter:creator"]).replace(/^@/, "")) ||
    person(jsonLdAuthor(doc.children)) ||
    person(bylineAuthor(doc.children)) ||
    person(site) ||
    ""
  ).slice(0, 140);

  // a MediaWiki page (Wikisource, Wikipedia): its content block, without the wiki's own furniture (the header
  // template, "[edit]", hatnotes, page numbers, navigation boxes). A Wikisource essay began "From Wikisource For works
  // with similar titles..." until 2026-12-09.
  const wiki = DomUtils.findOne(n => isEl(n) && /\bmw-parser-output\b/.test(n.attribs.class || ""), doc.children, true) as Element | null;
  if (wiki) {
    const body = cleanFragment(DomUtils.getOuterHTML(wiki), MW_FURNITURE);
    const wc = DomUtils.textContent(parseDocument(body)).split(/\s+/).filter(Boolean).length;
    if (wc >= 15) return { title, author, lang: said || guessLang(DomUtils.textContent(parseDocument(body))), sourceUrl, bodyHtml: dropPromos(body), wordCount: wc };
  }
  const main = findMainContainer(doc.children);
  let notes: string[] = [];
  let bodyHtml = main ? serializeClean(main.children, notes) : "";
  // old pages (no body, no article, text between bare <p> tags): read the whole document
  if (bodyHtml.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length < 60) {
    const wholeNotes: string[] = [], whole = serializeClean(doc.children, wholeNotes);
    if (whole.length > bodyHtml.length) { bodyHtml = whole; notes = wholeNotes; }
  }
  bodyHtml = dropPromos(dropEndMatter(bodyHtml)) + notes.join("");
  // the title once, as the page's own h1: a heading repeating it at the top of the body goes
  bodyHtml = bodyHtml.replace(new RegExp(`^<h2>${esc(title).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</h2>`), "");
  const plainText = DomUtils.textContent(parseDocument(bodyHtml)).replace(/\s+/g, " ").trim();
  const wordCount = plainText ? plainText.split(/\s+/).length : 0;
  if (wordCount < 15) {
    throw new ArticleError("noText");
  }
  return { title, author, lang: said || guessLang(plainText), sourceUrl, bodyHtml, wordCount };
}

// The language of a text from its most common short words, for pasted text, posts and transcripts that carry no
// lang attribute (they were all saved as English, so a Spanish article was read aloud by an English voice). A clear
// winner needs 8 hits and twice the runner-up; otherwise the fallback.
const STOP: Record<string, Set<string>> = {
  en: new Set("the and of to is that it was for with as on are this be not have you they but from by".split(" ")),
  es: new Set("el la los las de que y en un una es por con para no se lo como más pero su del al".split(" ")),
  fr: new Set("le la les de des et est que un une pour dans qui pas sur au du ne se ce avec".split(" ")),
  de: new Set("der die das und ist nicht ein eine zu mit den sich auf für von dem des auch".split(" ")),
  it: new Set("il di che e la per un una non sono del della è con gli si come anche".split(" ")),
  pt: new Set("o a os as de que e um uma não para com por mais do da em se como mas".split(" ")),
};
export function guessLang(text: string, fallback = "en"): string {
  const words = text.toLowerCase().split(/[^a-záéíóúñüàèìòùçâêîôûäöß]+/).slice(0, 4000);
  const n = Object.fromEntries(Object.keys(STOP).map(l => [l, 0])) as Record<string, number>;
  for (const w of words) for (const l in STOP) if (STOP[l].has(w)) n[l]++;
  const [a, b] = Object.entries(n).sort((x, y) => y[1] - x[1]);
  return a[1] >= 8 && a[1] >= 2 * b[1] ? a[0] : fallback;
}

export function articleFromText(title: string, rawText: string, author = "Saved article", sourceUrl?: string): ExtractedArticle {
  const cleanTitle = title.trim().slice(0, 220) || "Saved article";
  const cleanAuthor = author.trim().slice(0, 140) || "Saved article";
  const blocks = rawText.replace(/\r\n/g, "\n").trim().split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  if (!blocks.length) throw new ArticleError("empty");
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
  return { title: cleanTitle, author: cleanAuthor, lang: guessLang(rawText), sourceUrl, bodyHtml: htmlParts.join("\n"), wordCount };
}

// Package an extracted article, video, podcast, or post into a clean, standards-compliant EPUB 3 archive.
export function buildArticleEpub(article: ExtractedArticle): Uint8Array {
  const id = `urn:vicaria:article:${Date.now().toString(36)}`;
  const safeTitle = esc(article.title);
  const safeAuthor = esc(article.author);
  const safeLang = esc(article.lang || "en");
  const cleanUrl = article.sourceUrl ? cleanTrackingUrl(article.sourceUrl) : "";
  const plat = detectPlatform(cleanUrl);
  const kind: ContentKind = article.kind || plat.kind;
  const sourceLabel = article.platform || plat.label;
  const sourceLine = cleanUrl && /^https?:\/\//i.test(cleanUrl)
    ? `<p class="src"><a href="${esc(cleanUrl)}">${esc(sourceLabel)} · Open original ↗</a></p>`
    : "";

  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

  const imgs = article.images ?? [];
  const imgManifest = imgs
    .map(im => `<item id="${esc(im.id)}" href="${esc(im.href)}" media-type="${esc(im.mime)}"${im.cover ? ' properties="cover-image"' : ""}/>`)
    .join("\n    ");

  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="${safeLang}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">${id}</dc:identifier>
    <dc:title>${safeTitle}</dc:title>
    <dc:creator>${safeAuthor}</dc:creator>
    <dc:language>${safeLang}</dc:language>
    <dc:type>${esc(kind)}</dc:type>
    ${cleanUrl ? `<dc:source>${esc(cleanUrl)}</dc:source>` : ""}
    <meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d{3}Z$/, "Z")}</meta>
    <meta property="vicaria:kind">${esc(kind)}</meta>
    ${cleanUrl ? `<meta property="vicaria:source">${esc(cleanUrl)}</meta>` : ""}
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="article" href="article.xhtml" media-type="application/xhtml+xml"/>
    ${imgManifest}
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
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${safeLang}">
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

  const zipEntries: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8(containerXml),
    "OEBPS/content.opf": strToU8(opf),
    "OEBPS/nav.xhtml": strToU8(nav),
    "OEBPS/article.xhtml": strToU8(xhtml),
  };
  for (const im of imgs) zipEntries[`OEBPS/${im.href}`] = im.bytes;
  return zipSync(zipEntries as never, { level: 6 });
}

// ---- YouTube video transcript & X/Twitter post helpers ----
export function xStatusFromUrl(url: string): { user: string; id: string; isArticle?: boolean } | null {
  try {
    const u = new URL(url);
    // x.com and twitter.com, and the share fixers people paste (fxtwitter, vxtwitter, fixupx, fixvx)
    if (!/^(www\.|mobile\.)?(x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com$/i.test(u.hostname)) return null;
    const m = u.pathname.replace(/^\/i\/web\//, "/i/").match(/^\/([A-Za-z0-9_]+)\/(status|article)\/(\d+)/);
    return m ? (m[2] === "article" ? { user: m[1], id: m[3], isArticle: true } : { user: m[1], id: m[3] }) : null;
  } catch { return null; }
}

// One key per thing a link points at, so the same post, video or page shared again (other host spelling, tracking
// parameters, a trailing slash) is recognised before anything is fetched.
export function sourceKey(url: string): string {
  const raw = url.trim(), full = /^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`;
  const yt = youtubeIdFromUrl(full); if (yt) return `yt:${yt}`;
  const x = xStatusFromUrl(full); if (x) return `x:${x.id}`;
  try {
    const u = new URL(full);
    const keep = [...u.searchParams].filter(([k]) => !/^(utm_.*|fbclid|gclid|mc_[a-z]+|ref|ref_src|s|t|si|igsh|share)$/i.test(k)).sort();
    return u.hostname.toLowerCase().replace(/^(www|m|mobile)\./, "") + u.pathname.replace(/\/+$/, "") + (keep.length ? "?" + new URLSearchParams(keep) : "");
  } catch { return raw; }
}

export interface XArticleBlock {
  type?: string;
  text?: string;
  entityRanges?: { key: number | string; offset: number; length: number }[];
  inlineStyleRanges?: { style?: string; offset: number; length: number }[];
}
export interface XEntity { type?: string; data?: { url?: string; mediaItems?: { mediaId?: string }[]; tweetId?: string } }
// X's article body arrives as Draft.js blocks: an entity map holds links, dividers and pictures, keyed by number,
// sent either as a list of {key, value} or as an object.
export function xEntities(map: unknown): Map<string, XEntity> {
  const out = new Map<string, XEntity>();
  if (Array.isArray(map)) for (const e of map) { if (e && e.value) out.set(String(e.key), e.value as XEntity); }
  else if (map && typeof map === "object") for (const [k, v] of Object.entries(map)) out.set(k, v as XEntity);
  return out;
}
export function xArticleMediaIds(blocks: XArticleBlock[], map: unknown): string[] {
  const ents = xEntities(map), ids: string[] = [];
  for (const b of blocks) {
    if (b.type !== "atomic") continue;
    for (const r of b.entityRanges || []) for (const m of ents.get(String(r.key))?.data?.mediaItems || []) if (m.mediaId) ids.push(m.mediaId);
  }
  return ids;
}
const ZW = /[\u200b-\u200d\u2060\ufeff]/g;
// Bold, italic and links inside one block, as X marked them (offsets count UTF-16 units, as JavaScript strings do).
function xInline(b: XArticleBlock, ents: Map<string, XEntity>): string {
  const text = String(b.text || "");
  const cuts = new Set<number>([0, text.length]);
  const styles = (b.inlineStyleRanges || []).filter(r => /^(bold|italic)$/i.test(r.style || ""));
  const links = (b.entityRanges || []).map(r => ({ ...r, url: ents.get(String(r.key))?.data?.url })).filter(r => r.url && /^https?:\/\//i.test(r.url));
  for (const r of [...styles, ...links]) { cuts.add(Math.max(0, r.offset)); cuts.add(Math.min(text.length, r.offset + r.length)); }
  const at = [...cuts].sort((x, y) => x - y);
  let out = "";
  for (let i = 0; i + 1 < at.length; i++) {
    const [from, to] = [at[i], at[i + 1]];
    let seg = esc(text.slice(from, to).replace(ZW, "").replace(/\s+/g, " "));
    if (!seg) continue;
    const on = (r: { offset: number; length: number }) => r.offset <= from && to <= r.offset + r.length;
    if (styles.some(r => on(r) && /italic/i.test(r.style!))) seg = `<em>${seg}</em>`;
    if (styles.some(r => on(r) && /bold/i.test(r.style!))) seg = `<strong>${seg}</strong>`;
    const link = links.find(on);
    if (link) seg = `<a href="${esc(link.url!)}">${seg}</a>`;
    out += seg;
  }
  return out.trim().replace(/<\/(strong|em)>(\s*)<\1>/g, "$2");
}
export function xArticleBlocksToHtml(
  blocks: XArticleBlock[],
  entityMap?: unknown,
  picture?: (mediaId: string) => { href: string; alt: string } | null,
): string {
  const ents = xEntities(entityMap);
  const out: string[] = [];
  let listTag: "ul" | "ol" | null = null;
  const closeList = () => { if (listTag) { out.push(`</${listTag}>`); listTag = null; } };
  for (const b of blocks) {
    const tp = b.type || "unstyled";
    if (tp === "atomic") {
      closeList();
      for (const r of b.entityRanges || []) {
        const e = ents.get(String(r.key));
        if (e?.type === "DIVIDER") out.push("<hr/>");
        for (const m of e?.data?.mediaItems || []) {
          const pic = m.mediaId && picture ? picture(m.mediaId) : null;
          if (pic) out.push(`<figure><img src="${esc(pic.href)}" alt="${esc(pic.alt)}"/></figure>`);
        }
      }
      continue;
    }
    const html = xInline(b, ents);
    if (!html.replace(/<[^>]+>/g, "").trim()) continue;
    if (tp === "unordered-list-item" || tp === "ordered-list-item") {
      const want = tp === "ordered-list-item" ? "ol" : "ul";
      if (listTag !== want) { closeList(); listTag = want; out.push(`<${want}>`); }
      out.push(`<li>${html}</li>`);
      continue;
    }
    closeList();
    // headings read as headings, not as bold paragraphs
    const plain = html.replace(/^<strong>([\s\S]*)<\/strong>$/, "$1");
    if (tp === "header-one" || tp === "header-two") out.push(`<h2>${plain}</h2>`);
    else if (tp === "header-three") out.push(`<h3>${plain}</h3>`);
    else if (tp === "blockquote") out.push(`<blockquote><p>${html}</p></blockquote>`);
    else if (tp === "code-block") out.push(`<pre>${esc(String(b.text || ""))}</pre>`);
    else out.push(`<p>${html}</p>`);
  }
  closeList();
  return out.join("\n");
}

// A caption track as prose: YouTube's older format (<text start="s">) and its newer one (<p t="ms">, words inside
// <s>) alike. Paragraphs break at a sentence end once about 45 seconds have passed, so a transcript reads and is
// read aloud like an essay; no timestamps in the text, which the voice would read out.
const CUES = /\s*[\[(](?:music|laughter|laughs|applause|cheers|cheering|silence|risas|aplausos|música|musica|rires|musique)[\])]\s*/gi;
// "Talk | Speaker | Channel": the talk as the title and the speaker as the author, not the channel (TED's form)
export function videoTitleAuthor(title: string, channel: string): { title: string; author: string } {
  const parts = title.split(/\s+\|\s+/).map(x => x.trim()).filter(Boolean);
  if (parts.length >= 2 && parts[parts.length - 1].toLowerCase() === channel.toLowerCase()) {
    parts.pop();
    if (parts.length === 2) return { title: parts[0], author: parts[1] };
    return { title: parts.join(" | "), author: channel };
  }
  return { title, author: channel };
}
export interface VideoChapter { at: number; title: string }

/** Parse chapter timestamps like "0:00 Intro", "03:45 Lesson 1", "1:02:15 Conclusion" from a YouTube description. */
export function parseDescriptionChapters(desc: string): VideoChapter[] {
  if (!desc) return [];
  const out: VideoChapter[] = [];
  for (const rawLine of desc.replace(/\r\n/g, "\n").split("\n")) {
    const line = rawLine.trim();
    const m = line.match(/^(?:[-•*]\s*)?(?:\[|\()?(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\]|\))?\s*[-\u2013\u2014|:]?\s+(.{2,100})$/);
    if (!m) continue;
    const at = m[3] != null ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : (+m[1]) * 60 + (+m[2]);
    const title = m[4].replace(/^\s*[-\u2013\u2014|:]\s*/, "").trim();
    if (!title || /^https?:\/\//i.test(title)) continue;
    if (out.length && at <= out[out.length - 1].at) continue;
    out.push({ at, title });
    if (out.length >= 40) break;
  }
  return out.length >= 2 ? out : [];
}

export function formatTimestamp(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

export function youtubeXmlToArticle(
  xml: string,
  meta: { title: string; author: string; lang: string; sourceUrl: string; chapters?: VideoChapter[]; images?: ArticleImage[]; timestamps?: boolean },
): ExtractedArticle {
  const doc = parseDocument(xml, { xmlMode: true });
  const cues = (DomUtils.findAll(n => isEl(n) && (n.name === "text" || n.name === "p"), doc.children) as Element[])
    .map(e => ({ at: e.name === "p" ? Number(e.attribs.t || 0) / 1000 : Number(e.attribs.start || 0), text: DomUtils.textContent(e).replace(/\s+/g, " ").trim() }))
    // sound cues are not words anyone said: "[Music]", "(Laughter)", "(Applause)" (the voice would read them out)
    .map(c => ({ ...c, text: c.text.replace(CUES, "").replace(/\s+/g, " ").trim() }))
    .filter(c => c.text);
  const chapters = meta.chapters ?? [];
  const withTs = !!meta.timestamps || chapters.length > 0;
  let chapIdx = 0;
  const htmlBlocks: string[] = [];
  const plainParts: string[] = [];
  let buf: string[] = [], from = -1;
  const flush = () => {
    if (!buf.length) return;
    const text = buf.join(" ");
    const sec = Math.max(0, Math.floor(from));
    htmlBlocks.push(withTs ? `<p id="yt-${sec}">${esc(text)}</p>` : `<p>${esc(text)}</p>`);
    plainParts.push(text);
    buf = [];
    from = -1;
  };
  for (const c of cues) {
    // ">>" marks a new speaker in auto-captions: never read aloud, and a natural place for a new paragraph
    const turn = /^\s*>>/.test(c.text);
    c.text = c.text.replace(/\s*>>\s*/g, " ").trim();
    if (!c.text) continue;
    if (turn && buf.length && c.at - from >= 20) { flush(); from = c.at; }
    while (chapIdx < chapters.length && c.at >= chapters[chapIdx].at - 1) {
      flush();
      const ch = chapters[chapIdx++];
      htmlBlocks.push(`<h2 id="yt-${Math.max(0, Math.floor(ch.at))}">${esc(ch.title)}</h2>`);
    }
    if (from < 0) from = c.at;
    // auto-captions often carry no punctuation at all: past a minute the paragraph breaks anyway, so a long talk is
    // never one block (Listen, marks, seeking and Ask's citations all work paragraph by paragraph)
    if (buf.length && ((c.at - from >= 45 && /[.?!…"”]$/.test(buf[buf.length - 1])) || c.at - from >= 60)) {
      flush();
      from = c.at;
    }
    buf.push(c.text);
  }
  flush();
  if (!plainParts.length) throw new ArticleError("noCaptions");
  const bodyHtml = htmlBlocks.join("\n");
  const wordCount = plainParts.join(" ").split(/\s+/).filter(Boolean).length;
  return {
    title: meta.title,
    author: meta.author,
    lang: meta.lang,
    sourceUrl: meta.sourceUrl,
    bodyHtml,
    wordCount,
    ...(meta.images?.length ? { images: meta.images } : {}),
  };
}

// Detect the language of a short title + description (e.g. a YouTube video) so caption track selection never falls
// back to an alphabetically-first unrelated language like Arabic on a Spanish video.
function detectVideoLang(title?: string, description?: string): string {
  const sample = `${title || ""} ${description || ""}`.trim();
  if (!sample) return "";
  if (/[\u0600-\u06FF]{4,}/.test(sample)) return "ar";
  if (/[\u0590-\u05FF]{4,}/.test(sample)) return "he";
  if (/[\u3040-\u30FF]{3,}/.test(sample)) return "ja";
  if (/[\uAC00-\uD7AF]{3,}/.test(sample)) return "ko";
  if (/[\u4E00-\u9FFF]{4,}/.test(sample)) return "zh";
  if (/[\u0400-\u04FF]{4,}/.test(sample)) return "ru";
  const longGuess = guessLang(sample, "");
  if (longGuess) return longGuess;
  const words = sample.toLowerCase().split(/[^a-záéíóúñüàèìòùçâêîôûäöß]+/).slice(0, 400);
  const n = Object.fromEntries(Object.keys(STOP).map(l => [l, 0])) as Record<string, number>;
  for (const w of words) for (const l in STOP) if (STOP[l].has(w)) n[l]++;
  // Spanish inverted punctuation / ñ are strong signals even in a short title
  if (/[¡¿ñ]/i.test(sample)) n.es += 2;
  const [a, b] = Object.entries(n).sort((x, y) => y[1] - x[1]);
  return a[1] >= 2 && a[1] > b[1] ? a[0] : "";
}

// The caption track to read: match the video's spoken/title language first (preferring a human-written track over
// auto-generated captions), then YouTube's default audio caption track, then the reader's language, then English,
// then any ASR track, and only as a last resort the first track.
export interface CaptionTrack { baseUrl: string; languageCode: string; kind?: string }
export interface CaptionPickHint {
  title?: string;
  description?: string;
  preferredLang?: string;
  defaultTrackIndex?: number;
}
export function pickCaptionTrack(tracks: CaptionTrack[], hint?: CaptionPickHint): CaptionTrack | null {
  if (!tracks.length) return null;
  const base = (c?: string) => (c || "").toLowerCase().split(/[-_]/)[0];
  const written = tracks.filter(t => t.kind !== "asr");
  const asrTracks = tracks.filter(t => t.kind === "asr");
  const forLang = (lang: string): CaptionTrack | undefined => {
    const l = base(lang);
    if (!l) return undefined;
    return written.find(t => base(t.languageCode) === l) || asrTracks.find(t => base(t.languageCode) === l);
  };

  const textLang = detectVideoLang(hint?.title, hint?.description);
  if (textLang) {
    const hit = forLang(textLang);
    if (hit) return hit;
  }

  const defIdx = hint?.defaultTrackIndex;
  if (typeof defIdx === "number" && defIdx >= 0 && defIdx < tracks.length) {
    const defTrack = tracks[defIdx];
    const defLang = base(defTrack.languageCode);
    if (!textLang || defLang === textLang) return forLang(defLang) || defTrack;
  }

  const spoken = base(asrTracks[0]?.languageCode);
  if (spoken) {
    const hit = forLang(spoken);
    if (hit) return hit;
  }

  if (hint?.preferredLang) {
    const hit = forLang(hint.preferredLang);
    if (hit) return hit;
  }

  return forLang("en") || asrTracks[0] || tracks[0] || null;
}

export function spotifyEpisodeFromUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (!/spotify\.com$/i.test(u.hostname)) return null;
    const m = u.pathname.match(/\/episode\/([A-Za-z0-9]+)/);
    return m ? m[1] : null;
  } catch { return null; }
}

// Clean podcast show notes: strip sponsor blocks, newsletter/social promos, "More episodes like this", and parse chapters.
export function formatPodcastShowNotes(rawDesc: string): { summaryHtml: string; chaptersHtml: string } {
  let txt = rawDesc
    .replace(/\r\n/g, "\n")
    .replace(/More episodes like this[\s\S]*$/i, "")
    .replace(/HomeSearchYour Library[\s\S]*$/i, "")
    .replace(/-{3,}\s*(?:Thank you to the sponsors|Sponsors|Follow |Newsletter:|Members get|\*Note:\*)[\s\S]*$/i, "")
    .replace(/Learn more about your ad choices\.[\s\S]*$/i, "")
    .trim();

  let chaptersHtml = "";
  const chapIdx = txt.search(/(?:-{3,}\s*)?Chapters?\s*:/i);
  if (chapIdx >= 0) {
    const chapRaw = txt.slice(chapIdx).replace(/^(?:-{3,}\s*)?Chapters?\s*:\s*/i, "").trim();
    txt = txt.slice(0, chapIdx).replace(/-{3,}\s*$/, "").trim();
    const items = chapRaw
      .split(/\(\s*[\d:]*\s*\)|[\n•]+/)
      .map(s => s.replace(/^[\d:.\s\-]+/, "").trim())
      .filter(s => s.length >= 3 && !/^https?:\/\//i.test(s));
    if (items.length) {
      chaptersHtml = `<h2>Topics Covered</h2><ul>${items.slice(0, 40).map(c => `<li>${esc(c)}</li>`).join("")}</ul>`;
    }
  }

  const paras = txt
    .split(/\n{2,}/)
    .map(p => p.replace(/\s+/g, " ").trim())
    .filter(p => p.length > 0);
  const summaryHtml = paras.length
    ? `<h2>Episode Overview</h2>${paras.map(p => `<p>${esc(p)}</p>`).join("\n")}`
    : "";
  return { summaryHtml, chaptersHtml };
}

// Parse VTT or SRT podcast transcript into speaker-structured conversation blocks.
export function parseTranscriptToHtml(raw: string): string {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const blocks: { speaker: string; text: string }[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t || /^WEBVTT/i.test(t) || /^\d+$/.test(t) || /^\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}\s*-->/.test(t)) continue;
    const clean = t.replace(/<[^>]+>/g, "").trim();
    if (!clean) continue;
    const spk = clean.match(/^([A-Z][A-Za-z .'-]{1,28}):\s+(.+)$/);
    if (spk) {
      const last = blocks[blocks.length - 1];
      if (last && last.speaker === spk[1] && last.text.length < 420) last.text += " " + spk[2];
      else blocks.push({ speaker: spk[1], text: spk[2] });
    } else {
      const last = blocks[blocks.length - 1];
      if (last && last.text.length < 420) last.text += " " + clean;
      else blocks.push({ speaker: "", text: clean });
    }
  }
  if (!blocks.length) return "";
  return `<h2>Transcript</h2>` + blocks.map(b =>
    b.speaker ? `<p><strong>${esc(b.speaker)}:</strong> ${esc(b.text)}</p>` : `<p>${esc(b.text)}</p>`,
  ).join("\n");
}

// Why a link could not be saved, as a code the screens turn into the reader's language (core holds no strings).
export type ArticleProblem = "noText" | "empty" | "noCaptions" | "https" | "media" | "video" | "x";
export class ArticleError extends Error { constructor(public problem: ArticleProblem) { super(problem); } }
// the Android client version YouTube's player API is asked as (src-tauri native_youtube_player)
export const YOUTUBE_CLIENT = "20.10.38";
export const isMediaUrl = (url: string) => !!youtubeIdFromUrl(url) || !!spotifyEpisodeFromUrl(url);

export interface AudioStreamPick { url: string; mime: string; bitrate: number }

/** Pick the cleanest compact audio-only stream from a YouTube InnerTube player JSON (preferring MP4/AAC for universal decodeAudioData). */
export function pickAudioStreamUrl(playerJson: {
  streamingData?: {
    adaptiveFormats?: { url?: string; mimeType?: string; bitrate?: number; contentLength?: string }[];
  };
}): AudioStreamPick | null {
  const fmts = (playerJson?.streamingData?.adaptiveFormats ?? [])
    .filter(f => typeof f.url === "string" && /^https:\/\/[^/]*googlevideo\.com\//i.test(f.url) && /^audio\//i.test(f.mimeType || ""));
  if (!fmts.length) return null;
  const mp4 = fmts.filter(f => /^audio\/mp4/i.test(f.mimeType || ""));
  const pool = mp4.length ? mp4 : fmts;
  pool.sort((a, b) => (a.bitrate ?? 9e9) - (b.bitrate ?? 9e9));
  const best = pool[0];
  return { url: best.url!, mime: best.mimeType || "audio/mp4", bitrate: best.bitrate ?? 0 };
}

// Link ingestion: X post/thread, Substack, or web essay -> clean EPUB bytes. General import is text-first, so
// YouTube and Spotify links are refused unless a caller opts in with `allowMedia` (a dedicated media flow).
export async function fetchArticleEpub(
  rawUrl: string,
  fetchText: (u: string) => Promise<string>,
  // player: YouTube's player API answer for a video id, which only the apps can ask for (src-tauri native_youtube_player)
  // describeImages: optional Vision AI hook to transcribe slides/figures into searchable, highlightable <figcaption> text
  // transcribeAudio: optional zero-API-key on-device Whisper transcription from InnerTube audio stream
  // transcribeVideo: optional Gemini native YouTube video understanding fallback (logged-in CLI or API key)
  // fetchBytes: optional binary fetcher to embed YouTube thumbnails as EPUB covers
  // allowWatchOnly: save a watch-first distraction-free video card with title/chapters/overview even when no transcript is available yet
  opts: {
    allowMedia?: boolean;
    allowWatchOnly?: boolean;
    player?: (videoId: string) => Promise<string>;
    transcribeAudio?: (stream: AudioStreamPick, meta: { title?: string; author?: string; lang?: string }) => Promise<{ title: string; author: string; lang: string; bodyHtml: string; wordCount: number } | null>;
    transcribeVideo?: (videoId: string, meta: { title?: string; author?: string; lang?: string }) => Promise<{ title: string; author: string; lang: string; bodyHtml: string; wordCount: number } | null>;
    fetchBytes?: (url: string) => Promise<Uint8Array | null>;
    describeImages?: (imgs: { mime: string; bytes: Uint8Array }[], context: string, lang: string) => Promise<string[]>;
  } = {},
): Promise<{ title: string; bytes: Uint8Array; filename: string; sourceKind: "youtube" | "podcast" | "x" | "essay"; watchOnly?: boolean }> {
  const clean = cleanTrackingUrl(rawUrl);
  if (!/^https:\/\//i.test(clean)) throw new ArticleError("https");
  if (youtubeIdFromUrl(clean) && !opts.player && !opts.transcribeVideo && !opts.allowWatchOnly) throw new ArticleError("video");
  if (spotifyEpisodeFromUrl(clean) && !opts.allowMedia) throw new ArticleError("media");

  const ytId = youtubeIdFromUrl(clean);
  if (ytId && (opts.player || opts.transcribeVideo || opts.allowWatchOnly)) {
    // Tier 1: YouTube InnerTube player API caption tracks (instant, zero API key, ~95% of videos)
    // Tier 2: Local on-device Whisper STT from InnerTube audio stream (zero API key, works for captionless videos)
    // Tier 3: Gemini native YouTube video understanding (desktop signed-in Gemini CLI or API key)
    // Tier 4: Watch-first distraction-free video entry (title + thumbnail + chapters/overview, zero dead-ends)
    let j: {
      videoDetails?: { title?: string; author?: string; shortDescription?: string };
      captions?: {
        playerCaptionsTracklistRenderer?: {
          captionTracks?: CaptionTrack[];
          audioTracks?: { defaultCaptionTrackIndex?: number }[];
        };
      };
      streamingData?: { adaptiveFormats?: { url?: string; mimeType?: string; bitrate?: number; contentLength?: string }[] };
    } = {};
    if (opts.player) {
      try { j = JSON.parse(await opts.player(ytId)); } catch { j = {}; }
    }
    const watchUrl = `https://www.youtube.com/watch?v=${ytId}`;
    // If on Web without Tauri player, resolve real title/author CORS-free via noembed
    if (!j.videoDetails?.title && opts.allowWatchOnly) {
      try {
        const oe = JSON.parse(await fetchText(`https://noembed.com/embed?url=${encodeURIComponent(watchUrl)}`)) as { title?: string; author_name?: string };
        if (oe.title) j.videoDetails = { title: oe.title, author: oe.author_name || "YouTube" };
      } catch { /* ignore */ }
    }
    // Fetch YouTube video thumbnail as EPUB cover when possible (best-effort)
    const images: ArticleImage[] = [];
    if (opts.fetchBytes) {
      try {
        const bytes = await opts.fetchBytes(`https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`);
        if (bytes && bytes.length > 50 && bytes.length < 3 * 1024 * 1024) {
          images.push({ id: "ytcover", href: "cover.jpg", mime: "image/jpeg", bytes, cover: true });
        }
      } catch { /* cover is optional */ }
    }
    const named = videoTitleAuthor(j.videoDetails?.title || "YouTube video", j.videoDetails?.author || "YouTube");
    const chapters = parseDescriptionChapters(j.videoDetails?.shortDescription || "");
    const capList = j.captions?.playerCaptionsTracklistRenderer;
    const track = pickCaptionTrack(capList?.captionTracks ?? [], {
      title: named.title,
      description: j.videoDetails?.shortDescription,
      defaultTrackIndex: capList?.audioTracks?.[0]?.defaultCaptionTrackIndex,
    });

    let art: ExtractedArticle | null = null;
    if (track) {
      try {
        art = youtubeXmlToArticle(await fetchText(track.baseUrl), {
          title: named.title.slice(0, 220),
          author: named.author.slice(0, 140),
          lang: track.languageCode.split("-")[0] || "en",
          sourceUrl: watchUrl,
          chapters,
          images,
          timestamps: true,
        });
      } catch {
        art = null;
      }
    }
    // Tier 2: Zero-API-key on-device Whisper transcription from InnerTube audio stream
    if (!art && opts.transcribeAudio) {
      const streamPick = pickAudioStreamUrl(j);
      if (streamPick) {
        const local = await opts.transcribeAudio(streamPick, {
          title: j.videoDetails?.title ? named.title : undefined,
          author: j.videoDetails?.author ? named.author : undefined,
        }).catch(() => null);
        if (local) {
          const lNamed = videoTitleAuthor(local.title, local.author);
          art = {
            title: lNamed.title.slice(0, 220),
            author: lNamed.author.slice(0, 140),
            lang: local.lang || "en",
            sourceUrl: watchUrl,
            bodyHtml: local.bodyHtml,
            wordCount: local.wordCount,
            ...(images.length ? { images } : {}),
          };
        }
      }
    }
    // Tier 3: Gemini native video understanding (signed-in CLI or API key)
    if (!art && opts.transcribeVideo) {
      const gem = await opts.transcribeVideo(ytId, {
        title: j.videoDetails?.title ? named.title : undefined,
        author: j.videoDetails?.author ? named.author : undefined,
      }).catch(() => null);
      if (gem) {
        const gNamed = videoTitleAuthor(gem.title, gem.author);
        art = {
          title: gNamed.title.slice(0, 220),
          author: gNamed.author.slice(0, 140),
          lang: gem.lang || "en",
          sourceUrl: watchUrl,
          bodyHtml: gem.bodyHtml,
          wordCount: gem.wordCount,
          ...(images.length ? { images } : {}),
        };
      }
    }
    // Tier 4: Watch-first distraction-free save when no transcript exists yet (zero dead-end wall)
    const watchOnly = !art;
    if (!art && opts.allowWatchOnly && j.videoDetails?.title) {
      const parts: string[] = [];
      if (chapters.length) {
        for (const ch of chapters) parts.push(`<h2 id="yt-${ch.at}">${esc(ch.title)}</h2>`);
      }
      const desc = (j.videoDetails.shortDescription || "")
        .replace(/\r\n/g, "\n")
        .split(/\n{2,}/)
        .map(p => p.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim())
        .filter(p => p.length >= 20)
        .slice(0, 8);
      for (const p of desc) parts.push(`<p>${esc(p)}</p>`);
      if (!parts.length) {
        parts.push(`<p>${esc(named.title)} by ${esc(named.author)}.</p>`);
      }
      const htmlBody = parts.join("\n");
      art = {
        title: named.title.slice(0, 220),
        author: named.author.slice(0, 140),
        lang: "en",
        sourceUrl: watchUrl,
        bodyHtml: htmlBody,
        wordCount: htmlBody.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length,
        ...(images.length ? { images } : {}),
      };
    }
    if (!art) throw new ArticleError("noCaptions");
    art.kind = "video";
    art.platform = "YouTube";
    const slug = art.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "youtube-video";
    return { title: art.title, bytes: buildArticleEpub(art), filename: `${slug}.epub`, sourceKind: "youtube", watchOnly };
  }

  const spId = spotifyEpisodeFromUrl(clean);
  if (spId) {
    const epUrl = `https://open.spotify.com/episode/${spId}`;
    let title = "Spotify Episode";
    let showName = "Spotify";
    let rawDesc = "";
    try {
      const oe = JSON.parse(await fetchText(`https://open.spotify.com/oembed?url=${encodeURIComponent(epUrl)}`)) as { title?: string; provider_name?: string };
      if (oe.title) title = oe.title.trim();
    } catch { /* continue with page HTML */ }
    try {
      const html = await fetchText(epUrl);
      const doc = parseDocument(html, { decodeEntities: true });
      const ogTitle = metaContent(doc.children, ["og:title", "twitter:title"]);
      const ogDesc = metaContent(doc.children, ["og:description", "description"]);
      if (ogTitle && title === "Spotify Episode") title = ogTitle.replace(/\s*-\s*Spotify.*$/i, "").trim();
      const showMatch = ogDesc.match(/^Listen to this episode from (.+?) on Spotify\.\s*/i);
      if (showMatch) {
        showName = showMatch[1].trim();
        rawDesc = ogDesc.slice(showMatch[0].length);
      } else {
        rawDesc = ogDesc;
      }
      // Also check JSON-LD description which often contains the full show notes
      const ldScripts = DomUtils.findAll(n => isEl(n) && n.name.toLowerCase() === "script" && (n.attribs.type || "").includes("ld+json"), doc.children) as Element[];
      for (const s of ldScripts) {
        try {
          const d = JSON.parse(DomUtils.textContent(s)) as { name?: string; description?: string; partOfSeries?: { name?: string } };
          if (d?.partOfSeries?.name) showName = d.partOfSeries.name.trim();
          if (d?.description && d.description.length > rawDesc.length) rawDesc = d.description;
        } catch { /* ignore */ }
      }
    } catch { /* continue with what we have */ }

    const { summaryHtml, chaptersHtml } = formatPodcastShowNotes(rawDesc || title);
    let transcriptHtml = "";
    // Try to locate the show's public RSS feed via iTunes Search to pull an official <podcast:transcript> when available
    if (showName && showName !== "Spotify") {
      try {
        const itunes = JSON.parse(await fetchText(`https://itunes.apple.com/search?media=podcast&limit=2&term=${encodeURIComponent(showName)}`)) as { results?: { feedUrl?: string }[] };
        const feedUrl = itunes.results?.[0]?.feedUrl;
        if (feedUrl && /^https:\/\//i.test(feedUrl)) {
          const rss = await fetchText(feedUrl);
          const normNeedle = title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 36);
          const itemMatches = rss.split(/<item\b/i).slice(1, 30);
          for (const item of itemMatches) {
            const itemTitle = (item.match(/<title[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i)?.[1] || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
            if (normNeedle && itemTitle.includes(normNeedle)) {
              const trUrl = item.match(/<podcast:transcript[^>]+url="([^"]+)"/i)?.[1];
              if (trUrl && /^https:\/\//i.test(trUrl)) {
                const trRaw = await fetchText(trUrl);
                transcriptHtml = parseTranscriptToHtml(trRaw);
              }
              break;
            }
          }
        }
      } catch { /* RSS transcript lookup is best-effort */ }
    }

    const bodyHtml = [summaryHtml, chaptersHtml, transcriptHtml].filter(Boolean).join("\n") || `<p>${esc(title)}</p>`;
    const plain = DomUtils.textContent(parseDocument(bodyHtml)).replace(/\s+/g, " ").trim();
    const art: ExtractedArticle = {
      title,
      author: showName,
      lang: guessLang(plain),
      sourceUrl: epUrl,
      kind: "podcast",
      platform: "Spotify",
      bodyHtml,
      wordCount: plain.split(/\s+/).filter(Boolean).length,
    };
    const bytes = buildArticleEpub(art);
    const slug = art.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "podcast-episode";
    return { title: art.title, bytes, filename: `${slug}.epub`, sourceKind: "podcast" };
  }

  const xPost = xStatusFromUrl(clean);
  if (xPost) {
    interface FxTweet {
      text?: string;
      author?: { name?: string; screen_name?: string };
      article?: {
        title?: string;
        preview_text?: string;
        cover_media?: { media_info?: { original_img_url?: string } };
        content?: { blocks?: XArticleBlock[]; entityMap?: unknown };
        media_entities?: { media_id?: string; media_info?: { original_img_url?: string } }[];
      };
      quote?: FxTweet;
      lang?: string;
      media?: { all?: { type?: string; url?: string; altText?: string; thumbnail_url?: string; duration?: number }[]; photos?: { url?: string; altText?: string }[] };
      url?: string;
    }
    const raw = await fetchText(`https://api.fxtwitter.com/${xPost.user}/status/${xPost.id}`);
    const j = JSON.parse(raw) as { tweet?: FxTweet };
    const tw = j?.tweet;
    if (!tw) throw new ArticleError("x");

    const isArticle = !!(tw.article?.content?.blocks?.length || tw.article?.title || xPost.isArticle);
    const parts: string[] = [];
    const articleBody = tw.article?.content?.blocks?.length ? tw.article.content : null;

    // Download photos / carousel slides (and X Article cover) into the EPUB so they work 100% offline.
    // Optimize pbs.twimg.com URLs to compressed medium JPEGs (~50-80 KB instead of 1-2 MB raw PNGs) for mobile storage.
    const optimizeXImgUrl = (raw: string): string => {
      try {
        const u = new URL(raw);
        if (/^pbs\.twimg\.com$/i.test(u.hostname) && u.pathname.startsWith("/media/")) {
          u.pathname = u.pathname.replace(/\.(png|jpe?g|webp)$/i, "");
          u.searchParams.set("format", "jpg");
          u.searchParams.set("name", "medium");
          return u.toString();
        }
      } catch { /* keep original */ }
      return raw;
    };
    const imgs: NonNullable<ExtractedArticle["images"]> = [];
    const fetchImg = async (url: string, idx: number, alt: string, cover: boolean) => {
      if (typeof fetch === "undefined" || !/^https:\/\//i.test(url)) return null;
      try {
        const res = await fetch(optimizeXImgUrl(url));
        if (!res.ok) return null;
        const buf = new Uint8Array(await res.arrayBuffer());
        if (!buf.length || buf.length > 4 * 1024 * 1024) return null;
        const mime = (res.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
        const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
        const href = `img-${idx}.${ext}`;
        imgs.push({ id: `img${idx}`, href, mime, bytes: buf, cover });
        return { href, alt };
      } catch { return null; }
    };

    if (articleBody) {
      // pictures inside the article, downloaded like the cover so the article reads offline
      const urlOf = new Map((tw.article?.media_entities || []).map(m => [String(m.media_id), m.media_info?.original_img_url || ""]));
      const got = new Map<string, { href: string; alt: string }>();
      const ids = xArticleMediaIds(articleBody.blocks!, articleBody.entityMap).filter(id => urlOf.get(id)).slice(0, 24);
      for (const [k, id] of ids.entries()) {
        const pic = await fetchImg(urlOf.get(id)!, 100 + k, "", false);
        if (pic) got.set(id, pic);
      }
      parts.push(xArticleBlocksToHtml(articleBody.blocks!, articleBody.entityMap, id => got.get(id) ?? null));
    } else if (tw.article?.preview_text) {
      parts.push(...tw.article.preview_text.split(/\n+/).map(p => p.trim()).filter(Boolean).map(p => `<p>${esc(p)}</p>`));
    } else if (tw.text) {
      const cleaned = tw.text.replace(/https?:\/\/t\.co\/\S+/g, "").trim();
      if (cleaned) parts.push(...cleaned.split(/\n{2,}|\n/).map(p => p.trim()).filter(Boolean).map(p => `<p>${esc(p)}</p>`));
    }

    const coverUrl = tw.article?.cover_media?.media_info?.original_img_url;
    if (coverUrl) {
      const got = await fetchImg(coverUrl, 0, tw.article?.title || "", true);
      if (got) parts.unshift(`<figure><img src="${esc(got.href)}" alt="${esc(got.alt)}"/></figure>`);
    }

    const photos = (
      (tw.media?.all || []).filter(m => m.type === "photo" && m.url).length
        ? (tw.media?.all || []).filter(m => m.type === "photo" && m.url)
        : (tw.media?.photos || []).filter(m => m.url)
    ).slice(0, 24);
    const slideEntries: { href: string; alt: string; mime: string; bytes: Uint8Array }[] = [];
    for (let k = 0; k < photos.length; k += 6) {
      const batch = await Promise.all(
        photos.slice(k, k + 6).map(async (m, j) => {
          const got = await fetchImg(m.url!, imgs.length + j + 1, m.altText || `Slide ${k + j + 1}`, !coverUrl && k === 0 && j === 0);
          if (!got) return null;
          const stored = imgs.find(im => im.href === got.href);
          return stored ? { ...got, mime: stored.mime, bytes: stored.bytes } : null;
        }),
      );
      for (const got of batch) if (got) slideEntries.push(got);
    }

    const firstLine = (tw.text || "").replace(/https?:\/\/\S+/g, "").split(/\n/)[0]?.replace(/:\s*$/, "").trim() || "";
    const title = tw.article?.title || (firstLine.length >= 6 ? firstLine.slice(0, 100) : `Post by @${xPost.user}`);

    let captions: string[] = [];
    if (slideEntries.length > 0 && opts.describeImages) {
      try {
        captions = await opts.describeImages(slideEntries.map(s => ({ mime: s.mime, bytes: s.bytes })), title, tw.lang || "en");
      } catch { captions = []; }
    }
    for (let k = 0; k < slideEntries.length; k++) {
      const s = slideEntries[k];
      const cap = (captions[k] || "").trim();
      // the picture, then its words as ordinary paragraphs: read aloud, searched and marked like the rest of the post
      // the picture is the content; its words wait folded under it (search, Ask and Listen use them, a tap shows them):
      // printed under every slide they read as the post twice, the second time worse ("How to Use / Leverage / ealth")
      parts.push(`<figure><img src="${esc(s.href)}" alt="${esc(s.alt)}"/></figure>`);
      const paras = cap.split(/\n\s*\n/).map(x => x.replace(/\s+/g, " ").trim()).filter(Boolean);
      if (paras.length) parts.push(`<div epub:type="imgtext">${paras.map(x => `<p>${esc(x)}</p>`).join("")}</div>`);
    }

    // a video cannot live in the EPUB: its still, stored like a photo, and a link to watch it on X ("Starship flight
    // videos" quoted four launch videos and imported as one line of text, the videos gone without a trace)
    let pic = 300;
    const videosOf = async (t: FxTweet, url: string) => {
      const out: string[] = [];
      for (const v of (t.media?.all || []).filter(m => m.type === "video" || m.type === "gif").slice(0, 8)) {
        const still = v.thumbnail_url ? await fetchImg(v.thumbnail_url, pic++, "", false) : null;
        if (still) out.push(`<figure><img src="${esc(still.href)}" alt=""/></figure>`);
        const len = v.duration ? ` · ${formatTimestamp(Math.round(v.duration))}` : "";
        out.push(`<p><a href="${esc(url)}">▶ ${v.type === "gif" ? "GIF" : "Video"}${len}</a></p>`);
      }
      return out;
    };
    parts.push(...await videosOf(tw, clean));

    if (tw.quote) {
      const qUrl = tw.quote.url || clean;
      const qPics: string[] = [];
      for (const m of (tw.quote.media?.all || []).filter(m => m.type === "photo" && m.url).slice(0, 8)) {
        const got = await fetchImg(m.url!, pic++, m.altText || "", false);
        if (got) qPics.push(`<figure><img src="${esc(got.href)}" alt="${esc(got.alt)}"/></figure>`);
      }
      qPics.push(...await videosOf(tw.quote, qUrl));
      const qAuthor = tw.quote.author?.name || (tw.quote.author?.screen_name ? `@${tw.quote.author.screen_name}` : "");
      const qBody = tw.quote.article?.content?.blocks?.length
        ? xArticleBlocksToHtml(tw.quote.article.content.blocks)
        : (tw.quote.text || "").replace(/https?:\/\/t\.co\/\S+/g, "").trim().split(/\n+/).filter(Boolean).map(p => `<p>${esc(p)}</p>`).join("\n");
      if (qBody) {
        parts.push(`<blockquote>${qAuthor ? `<p><strong>${esc(qAuthor)}</strong></p>` : ""}${qBody}${qPics.join("")}</blockquote>`);
      } else if (qPics.length) parts.push(`<blockquote>${qPics.join("")}</blockquote>`);
    }

    // a post's first line is its title: the heading said it, the body said it again (often with a colon before slides)
    const bare = (x: string) => x.replace(/<[^>]+>/g, "").replace(/[\s:.…!?]+$/u, "").trim().toLowerCase();
    if (!isArticle && parts.length > 1 && parts[0].startsWith("<p>") && bare(parts[0]) === bare(esc(title))) parts.shift();
    const bodyHtml = parts.filter(Boolean).join("\n");
    if (!bodyHtml.trim()) throw new ArticleError("x");
    const author = tw.author?.name || `@${xPost.user}`;
    const plain = DomUtils.textContent(parseDocument(bodyHtml)).replace(/\s+/g, " ").trim();
    const art: ExtractedArticle = {
      title,
      author,
      lang: guessLang(plain || title),
      sourceUrl: clean,
      bodyHtml,
      wordCount: plain.split(/\s+/).filter(Boolean).length,
      kind: isArticle ? "article" : "post",
      platform: "X",
      ...(imgs.length ? { images: imgs } : {}),
    };
    const bytes = buildArticleEpub(art);
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "x-post";
    return { title: art.title, bytes, filename: `${slug}.epub`, sourceKind: "x" };
  }

  const html = await fetchText(clean);
  const art = extractArticle(html, clean);
  art.kind = "article";
  const bytes = buildArticleEpub(art);
  const slug = art.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "essay";
  return { title: art.title, bytes, filename: `${slug}.epub`, sourceKind: "essay" };
}
