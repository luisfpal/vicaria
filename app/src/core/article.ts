// Substack, newsletter, and web article extractor -> clean offline EPUB 3 package.
// Zero new dependencies: reuses htmlparser2 + fflate already bundled for EPUB parsing.
// Security: strips scripts, forms, iframes, trackers, and remote images; only clean semantic prose remains.
import { mendLost } from "./lost-letters";
import { keepPictures, pictureAddress, pictureHtml } from "./pictures";
import { formatTimestamp } from "./timestamp";
import { parseDocument, DomUtils } from "htmlparser2";
import type { AnyNode, Element } from "domhandler";
import { zipSync, strToU8 } from "fflate";
import { youtubeIdFromUrl } from "./yt-id";
import { dropAdReads } from "./spoken";
import { cuesToHtml, isPodcastUrl, notesLines, notesSummary, parseTranscript, pickTranscript, pageEpisode, resolveEpisode, spreadTimes, type Cue, type Episode } from "./podcast-source";
import { known } from "./essays";
import { neverAnItem } from "./file-link";
import { xThread, type XPost } from "./x-thread";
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
  audioUrl?: string;     // a podcast episode's own audio file (the publisher's feed enclosure)
  audioSec?: number;     // its length from the feed, shown before the file is fetched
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

const NOISE_CLASS_RE = /\b(subscribe|subscription|comments?|comment-list|share-?bar|social|cookie|consent|newsletter|sidebar|related-posts?|recommended|footer|navbar|breadcrumb|promo|banner|modal|popup|like-button|post-ufi|pencraft-button)\b/i;

const KEEP_TAGS = new Set([
  "h1", "h2", "h3", "h4", "h5", "h6", "p", "blockquote", "ul", "ol", "li",
  "pre", "code", "em", "i", "strong", "b", "u", "s", "sub", "sup", "hr", "br", "a",
]);

// one picture drawn twice, for wide screens and for narrow ones, of which a page shows one ("s:hidden", "hidden md:block")
const SOME_WIDTHS = /(?:^|\s)(?:[\w-]+:hidden|hidden(?=\s(?:.*\s)?[\w-]+:(?:block|flex|grid|inline)))(?=\s|$)/;
const again = (el: Element) => {
  if (!SOME_WIDTHS.test(el.attribs.class || "")) return false;
  const was = DomUtils.prevElementSibling(el) as Element | null, pic = (e: Element) => /^(img|picture)$/i.test(e.name) || named(e, "img").length > 0;
  return !!was && SOME_WIDTHS.test(was.attribs.class || "") && pic(el) && pic(was) && textOf(el) === textOf(was);
};
const isNoise = (el: Element) => DROP_TAGS.has(el.name.toLowerCase()) || marked(el);
// what the page itself marks as not part of the article
function marked(el: Element): boolean {
  const tag = el.name.toLowerCase();
  if (el.attribs.hidden != null || el.attribs["aria-hidden"] === "true") return true;
  const role = (el.attribs.role || "").toLowerCase();
  if (role === "navigation" || role === "banner" || role === "contentinfo" || role === "complementary" || role === "dialog") return true;
  if (/display\s*:\s*none/i.test(el.attribs.style || "") && DomUtils.textContent(el).length < 3000) return true; // a box the page shows on a click, not an article that waits for its script
  const sig = `${el.attribs.class || ""} ${el.attribs.id || ""}`;
  if (NOISE_CLASS_RE.test(sig) && tag !== "article" && tag !== "main" && tag !== "body") return true;
  // "paywall" is also what Wired and Tom's Hardware call the article itself: only a short prompt to subscribe is noise
  if (/paywall/i.test(sig)) { const txt = textOf(el); return txt.length < 400 && /\bsubscri|\bsign (?:in|up)\b|\blog ?in\b/i.test(txt); }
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
  if (txt.length <= 80 && FURNITURE_RE.test(txt.replace(/^[\s·•|]+|[.:!\s]+$/g, ""))) return true;
  if (boilerplate(txt)) return true;
  if (txt.length <= 80 && COUNT_RE.test(txt) && linkShare(el) > 0.3) return true;
  if (tag === "ul" || tag === "ol") {
    // a menu, or the page's own contents: short labels, or links into the same page. References, further reading and a
    // year of posts are links too, and they are the article
    const items = el.children.filter(c => isEl(c) && c.name.toLowerCase() === "li") as Element[], links = items.filter(li => linkShare(li) > 0.7);
    if (links.length < items.length * 0.6 || !items.length) return false;
    const inside = (named(el, "a").filter(a => a.attribs.href)).filter(a => a.attribs.href.startsWith("#")).length;
    return inside > links.length / 2 || links.reduce((n, li) => n + textOf(li).length, 0) / links.length < 28;
  }
  return tag !== "li" && txt.length < (tag === "p" ? 40 : 120) && linkShare(el) > 0.7; // an item goes or stays with its list
}

const BLOCK_TAGS = new Set([
  "h1", "h2", "h3", "h4", "h5", "h6", "p", "blockquote", "ul", "ol", "li", "pre", "hr",
]);

const BOX_TAGS = new Set(["div", "section", "article", "main", "table", "tr", "caption", "dl", "dt", "dd", "address", "center", "details", "summary"]);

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

const inside = (el: Element, yes: (e: Element) => boolean): Element | null => { for (let e = el.parent as Element | null; e && isEl(e); e = e.parent as Element | null) if (yes(e)) return e; return null; };

function findMainContainer(root: AnyNode[]): Element[] {
  const all = DomUtils.findAll(n => isEl(n), root) as Element[];
  // 1. What the site itself calls the body of its article: the longest one, with the other pieces of the same article
  // (Ars Technica cuts one into several)
  const named = all.filter(el => /\b(?:available-content|body markup|(?:post|entry|article|story)[-_]*(?:content|body))\b/i.test(el.attribs.class || "") || el.attribs.itemprop === "articleBody");
  const long = named.map(el => ({ el, n: proseLength(el) })), main = [...long].sort((a, b) => b.n - a.n)[0];
  if (main && main.n >= 180) {
    // its other pieces: all in the same <article>; where there is none (Quanta), the long ones in the same part of the page
    const article = inside(main.el, e => e.name.toLowerCase() === "article"), home = article ?? inside(main.el, e => e.name.toLowerCase() === "main") ?? main.el.parent, body = [main.el];
    for (const { el, n } of long) if ((article || n >= 180) && inside(el, e => e === home) && !body.some(b => b === el || inside(el, e => e === b) || inside(b, e => e === el))) body.push(el);
    return named.filter(el => body.includes(el));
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
  if (best && bestScore >= 180) return [best];

  // 3. Fallback: best <section>/<div> container by prose density
  for (const el of all) {
    const tag = el.name.toLowerCase();
    if (tag !== "div" && tag !== "section" && tag !== "body") continue;
    if (isNoise(el)) continue;
    const sc = proseLength(el);
    if (sc > bestScore) { bestScore = sc; best = el; }
  }
  return [best || all.find(e => e.name.toLowerCase() === "body")].filter(e => !!e);
}

// Margin notes (Tufte-style sidenotes, "MarginNote" spans) sit inside a sentence in the page's markup and show in the
// margin on a wide screen; kept in place they split the sentence on a phone and in the voice. They become footnotes:
// a note number where they were, the note itself in an aside the reader opens on a tap (and the voice skips).
const SIDE_NOTE_RE = /\b(?:side|margin)[-_]?note\b/i;

// Code as it stands in the page: its lines and its indents, without line numbers and "Copy" buttons
function codeText(pre: Element): string {
  let out = "";
  const walk = (ns: AnyNode[]) => { for (const n of ns) {
    if (n.type === "text") { out += n.data; continue; }
    if (!isEl(n) || n.attribs.hidden != null || /^(?:button|style|script|svg)$/i.test(n.name) || /\b(?:gutter|line-?(?:no|nos|numbers?)|lineno|linenos|lnt?|copy(?:-button)?)\b/i.test(n.attribs.class || "")) continue;
    if (/^br$/i.test(n.name)) { out += "\n"; continue; }
    walk(n.children);
    if (/^(?:div|p|li|tr)$/i.test(n.name) && out && !out.endsWith("\n")) out += "\n";
  } };
  walk(pre.children);
  return out.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").replace(/^(?:[ \t]*\n)+|\s+$/g, "");
}

// A formula as it stands in the page, without the TeX it was made from: that would be read as more text
function mathml(el: Element): string {
  const tag = el.name.toLowerCase();
  if (!/^(?:m[a-z]+|semantics|none)$/.test(tag)) return "";
  const attrs = Object.entries(el.attribs).filter(([k]) => /^(?!on|id$|class$|style$|href$|src$|about$|typeof$)[a-z]+$/.test(k)).map(([k, v]) => ` ${k}="${esc(v)}"`).join("");
  return `<${tag}${attrs}>${el.children.map(c => c.type === "text" ? esc(c.data) : isEl(c) ? mathml(c) : "").join("")}</${tag}>`;
}

const named = (el: Element, ...tags: string[]) => DomUtils.findAll(n => isEl(n) && tags.includes(n.name.toLowerCase()), el.children) as Element[];

// A table of facts, not one that places the parts of an old page: rows of short cells, no table inside another
function dataRows(table: Element): Element[][] | null {
  if (/^(?:presentation|none)$/.test(table.attribs.role ?? "") || named(table, "table").length) return null;
  const rows = named(table, "tr").map(tr => tr.children.filter(c => isEl(c) && /^t[dh]$/i.test(c.name)) as Element[]).filter(cells => cells.length);
  const long = rows.flat().map(c => textOf(c).length), full = (c: Element) => !!textOf(c) || named(c, "img", "math").length > 0;
  if (linkShare(table) > 0.85 || named(table, "pre").length) return null; // a row of links; code beside its line numbers
  if (rows.filter(cells => cells.filter(full).length > 1).length < 2 || Math.max(...long) > 600 || long.reduce((a, b) => a + b, 0) / long.length > 200) return null;
  return rows;
}

// `base`: the page's address, for the callers that keep its pictures; without it an article is its words
function serializeClean(nodes: AnyNode[], notes: string[] = [], base = ""): string {
  const out: string[] = [];
  let inlineBuf: string[] = [];
  let blockDepth = 0;
  // a picture inside a line of text stands after that paragraph
  let line = 0, waiting: string[] = [], late: Element | null = null;
  const picture = (img: Element, caption = "") => {
    const url = pictureAddress(img, base); late = url ? null : img; if (!url) return false;
    const fig = `<figure>${pictureHtml(url, img.attribs.alt ?? "")}${caption}</figure>`;
    if (line) waiting.push(fig); else { if (!blockDepth) flushInline(); out.push(fig); }
    return true;
  };
  const table = (el: Element, rows: Element[][]) => {
    if (!blockDepth) flushInline();
    const cell = (c: Element) => {
      const tag = c.name.toLowerCase() === "th" || (c.parent?.parent as Element | null)?.name?.toLowerCase() === "thead" ? "th" : "td";
      const span = ["colspan", "rowspan"].map(k => /^\d{1,3}$/.test(c.attribs[k] ?? "") && +c.attribs[k] > 1 ? ` ${k}="${c.attribs[k]}"` : "").join("");
      return `<${tag}${span}>${serializeClean(c.children, notes, base).replace(/^<p>((?:(?!<p>)[\s\S])*)<\/p>$/, "$1")}</${tag}>`;
    };
    const cap = named(el, "caption")[0], said = cap && serializeClean(cap.children, notes).replace(/<\/?p>/g, " ").trim();
    out.push(`<table>${said ? `<caption>${said}</caption>` : ""}${rows.map(cells => `<tr>${cells.map(cell).join("")}</tr>`).join("")}</table>`);
  };

  const flushInline = () => {
    if (!inlineBuf.length) return;
    const raw = inlineBuf.join("");
    inlineBuf = [];
    // Split bare text runs separated by <br/><br/> (e.g. Paul Graham essays) into real <p> paragraphs.
    const chunks = raw.split(/(?:<br\s*\/>\s*){2,}/gi);
    for (const chunk of chunks) {
      const cleaned = chunk.replace(/^(?:\s|<br\s*\/>)+|(?:\s|<br\s*\/>)+$/gi, "").trim();
      const plain = cleaned.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      if (plain && !/^[|·•,;:/-]{1,2}$/.test(plain) && !(plain.length <= 80 && FURNITURE_RE.test(plain.replace(/^[\s·•|]+/, ""))) && !boilerplate(plain)) out.push(`<p>${cleaned}</p>`);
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
      if (!isEl(n)) continue;
      const tag = n.name.toLowerCase();
      if (base && again(n)) continue;
      if (base && !marked(n)) {
        if (tag === "img") { picture(n); continue; }
        if (tag === "picture") {
          const img = named(n, "img")[0], other = named(n, "source").map(x => x.attribs.srcset ?? x.attribs["data-srcset"]).filter(Boolean)[0];
          if (img && !picture(img) && other) picture({ ...img, attribs: { ...img.attribs, srcset: other } } as unknown as Element);
          continue;
        }
        if (tag === "noscript" && late) { const img = named(n, "img")[0]; if (img) picture(img); continue; } // the address a script would have filled in
        // beside the text, but nothing to the side of it: a portrait, a drawing (Quanta's pages lost all theirs)
        if (tag === "aside") {
          const figs = named(n, "figure").filter(f => named(f, "img").length > 0);
          if (figs.length && textOf(n).length - figs.reduce((k, f) => k + textOf(f).length, 0) < 40) { walk(figs); continue; }
        }
        if (tag === "figure") {
          const cap = named(n, "figcaption")[0], said = cap && serializeClean(cap.children, notes).replace(/^<p>((?:(?!<p>)[\s\S])*)<\/p>$/, "$1");
          if (cap) DomUtils.removeElement(cap);
          const at = out.length, was = waiting.length;
          if (named(n, "img", "table", "pre", "blockquote", "math").length) walk(n.children);
          if (said && (out.length > at || waiting.length > was)) {
            const list = waiting.length > was ? waiting : out, last = list.at(-1)!;
            if (last.endsWith("</figure>") && !last.includes("<figcaption>")) list[list.length - 1] = last.replace(/<\/figure>$/, `<figcaption>${said}</figcaption></figure>`); else list.push(`<p>${said.replace(/<\/?p>/g, " ")}</p>`);
          }
          continue;
        }
      }
      if (isNoise(n)) continue;
      const rows = base && tag === "table" && !line ? dataRows(n) : null;
      if (rows) { table(n, rows); continue; }
      if ((BLOCK_TAGS.has(tag) || tag === "div" || tag === "section") && isFurniture(n)) continue;
      if (SIDE_NOTE_RE.test(n.attribs.class || "")) {
        const body = serializeClean(n.children, notes, base);
        if (body) { const k = notes.length + 1; notes.push(`<aside epub:type="footnote" id="sn${k}">${body}</aside>`); push(`<sup><a epub:type="noteref" href="#sn${k}">${k}</a></sup>`); }
        continue;
      }
      if (tag === "pre") {
        const code = codeText(n); if (!code || /^[\d\s]+$/.test(code) && /\d\n+\d/.test(code)) continue; // the numbers of the lines, in a box of their own
        if (!blockDepth) flushInline();
        out.push(`<pre>${esc(code)}</pre>`);
        continue;
      }
      if (tag === "math") { push(mathml(n)); continue; }
      if (tag === "d-math") { const tex = esc(DomUtils.textContent(n)); push("block" in n.attribs ? `$$${tex}$$` : `\\(${tex}\\)`); continue; } // Distill's
      if (!KEEP_TAGS.has(tag)) {
        // what stands in two boxes of the page, or in two cells, are not one word
        const box = BOX_TAGS.has(tag) && blockDepth === 0;
        if (box) flushInline();
        walk(n.children);
        if (box) flushInline(); else if (/^t[dh]$/.test(tag) || BOX_TAGS.has(tag)) push(" ");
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
        const holds = /^(?:p|pre|h[1-6])$/.test(tag);
        out.push(`<${emit}>`);
        if (holds) line++;
        walk(n.children);
        out.push(`</${emit}>`);
        if (holds && !--line) { out.push(...waiting); waiting = []; }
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
  return out.join("").replace(/<a href="[^"]*">\s*<\/a>/g, "").replace(/<(p|li|blockquote|h[2-6])>\s*<\/\1>/g, "").trim();
}

// A fragment of a page (one chapter of a book, say) as clean, well-formed XHTML: the elements whose class matches
// `drop` go first (a site's own headers and navigation) with anything hidden, then the same cleaning an article gets.
export function cleanFragment(html: string, drop?: RegExp, base = ""): string {
  const doc = parseDocument(html, { decodeEntities: true });
  const hidden = (n: Element) => /display\s*:\s*none/i.test(n.attribs.style || "");
  for (const e of DomUtils.findAll(n => hidden(n) || !!drop && (drop.test(n.attribs.class || "") || drop.test(n.attribs.id || "")), doc.children) as Element[]) DomUtils.removeElement(e);
  const notes: string[] = [];
  const body = serializeClean(doc.children, notes, base);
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
      const arr = Array.isArray(data) ? [...data] : [data];
      for (const item of arr) {
        if (Array.isArray(item?.["@graph"])) arr.push(...item["@graph"]); // what stands in a list of its own is read after the rest
        if (/review|rating|comment/i.test(String(item?.["@type"] ?? ""))) continue; // a reader who left a review did not write the page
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
  // the site's name at the end, longer or shorter than its address says it: "LessWrong", "Project Gutenberg"
  const label = names.map(n => n.split(".")).filter(n => n.length > 1).map(n => n.at(-2)!).filter(n => n.length > 4), end = low(kept.at(-1) ?? "").replace(/\s+/g, "");
  if (kept.length > 1 && end.length < 30 && label.some(n => end.includes(n))) kept.pop();
  return (kept.length ? kept.join(" - ") : raw).slice(0, 220).trim() || "Saved article";
}

// "by Vannevar Bush" near the top of the page: a short run of capitalised words after "by"
function bylineAuthor(root: AnyNode[]): string {
  const els = DomUtils.findAll(n => isEl(n) && /author|byline/i.test(`${n.attribs.class || ""} ${n.attribs.rel || ""} ${n.attribs.itemprop || ""}`), root) as Element[];
  const saysOther = (n: AnyNode | null): boolean => !!n && ((isEl(n) && /review|comment/i.test(`${n.attribs.class || ""} ${n.attribs.id || ""} ${n.attribs["data-testid"] || ""}`)) || saysOther(n.parent as AnyNode | null));
  for (const el of els) if (!saysOther(el)) { const t = textOf(el).replace(/^by\s+/i, ""); if (/^[A-Z][\w.'-]+(?:\s+[A-Z][\w.'-]+){1,3}$/.test(t)) return t; }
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
// translations) is dropped wherever it stands; so is a heading left at the very end with nothing under it. Read from
// the end: one expression for "the last headings" ran from the first heading to the last, and took all between them
const PROMOS = [/^Want to start a startup\? Get funded by Y Combinator\.?$/i, /^([A-Z][a-z]+ ){1,2}Translation( ([A-Z][a-z]+ ){1,2}Translation)*$/];
function dropPromos(html: string): string {
  for (let end; (end = /<\/h([2-6])>$/.exec(html = html.trimEnd()));) html = html.slice(0, Math.max(0, html.lastIndexOf(`<h${end[1]}>`)));
  return html.replace(/<p\b[^>]*>([\s\S]*?)<\/p>/g, (m, inner: string) => PROMOS.some(r => r.test(inner.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim())) ? "" : m);
}
// a wall in place of the page: it asks for JavaScript, or for proof that a person is reading
const WALL_RE = /\bjavascript\b.{0,60}\b(?:disabled|required|not available|enabled?)\b|\b(?:enable|activate|turn on|aktiviere|habilita|activa|activez)\b.{0,20}\bjavascript\b|\bautomated check\b|\b(?:are you|you are) (?:a )?(?:human|robot)\b|\byou have been blocked\b|\bunusual traffic\b|\bchecking your browser\b/i;
// `pictures`: keep them too, by their addresses on the web (keepPictures fetches them), and the tables as tables
export function extractArticle(html: string, sourceUrl?: string, pictures = false): ExtractedArticle {
  html = mendLost(html);
  const doc = parseDocument(html, { decodeEntities: true });
  let base = "";
  if (pictures && sourceUrl) { const said = (DomUtils.findOne(n => isEl(n) && n.name.toLowerCase() === "base", doc.children, true) as Element | null)?.attribs.href; try { base = new URL(said || "", sourceUrl).href; } catch { base = sourceUrl; } }
  const htmlEl = DomUtils.findOne(n => isEl(n) && n.name.toLowerCase() === "html", doc.children, true) as Element | null;
  const said = ((htmlEl?.attribs.lang || "").split(/[-_]/)[0] || "").toLowerCase().replace(/[^a-z]/g, "");

  const titleEl = DomUtils.findOne(n => isEl(n) && n.name.toLowerCase() === "title", doc.children, true) as Element | null;
  let host = "";
  if (sourceUrl) {
    try { host = new URL(sourceUrl).hostname.replace(/^www\./, ""); } catch { /* ignore */ }
  }
  const site = metaContent(doc.children, ["og:site_name", "application-name"]);
  // many sites put their own name in the first h1 ("Lex Fridman" above every episode): the title is another one
  const bare = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const siteNames = [site, host, host.split(".")[0]].map(bare).filter(Boolean);
  const h1 = (DomUtils.findAll(n => isEl(n) && n.name.toLowerCase() === "h1", doc.children) as Element[]).find(e => !siteNames.includes(bare(textOf(e)))) ?? null;
  const rawTitle =
    metaContent(doc.children, ["og:title", "twitter:title"]) ||
    (titleEl ? DomUtils.textContent(titleEl).replace(/\s+/g, " ").trim() : "") ||
    (h1 ? DomUtils.textContent(h1).replace(/\s+/g, " ").trim() : "") ||
    "Saved article";
  // a person, from the page's metadata or its byline; never the site's domain, or the address of a profile
  const wikiName = host.match(/(?:^|\.)wiki([a-z]+)\.org$/)?.[1];
  const person = (said: string) => {
    const x = said.replace(/^by\s+/i, "");
    if (wikiName && /wikimedia/i.test(x)) return `Wiki${wikiName}`;
    return x && !/^[\w.-]+\.[a-z]{2,}$|:\/\/|^\//i.test(x) && x.toLowerCase() !== host ? x : "";
  };
  const author = (
    person(metaContent(doc.children, ["author", "article:author", "parsely-author"])) ||
    person(jsonLdAuthor(doc.children)) ||
    person(bylineAuthor(doc.children)) ||
    person(site) ||
    person(metaContent(doc.children, ["twitter:creator"]).replace(/^@/, "")) || // an account's name, when the page names nobody
    ""
  ).slice(0, 140);

  const title = cleanTitle(rawTitle, h1 ? textOf(h1) : "", [site, host, author, "Substack"]);

  // a MediaWiki page (Wikisource, Wikipedia): its content block, without the wiki's own furniture (the header
  // template, "[edit]", hatnotes, page numbers, navigation boxes). A Wikisource essay began "From Wikisource For works
  // with similar titles..." until 2026-12-09.
  // The longest one: a star or a lock in the page's corner is such a block too, and comes first
  const wiki = (DomUtils.findAll(n => isEl(n) && /\bmw-parser-output\b/.test(n.attribs.class || ""), doc.children) as Element[])
    .map(e => ({ e, n: DomUtils.textContent(e).length })).sort((a, b) => b.n - a.n)[0]?.e;
  if (wiki) {
    const body = cleanFragment(DomUtils.getOuterHTML(wiki), MW_FURNITURE, base);
    const wc = DomUtils.textContent(parseDocument(body)).split(/\s+/).filter(Boolean).length;
    if (wc >= 15) return { title, author, lang: said || guessLang(DomUtils.textContent(parseDocument(body))), sourceUrl, bodyHtml: dropPromos(body), wordCount: wc };
  }
  const main = findMainContainer(doc.children);
  let notes: string[] = [];
  let bodyHtml = main.map(el => serializeClean(el.children, notes, base)).join("");
  // old pages (no body, no article, text between bare <p> tags): read the whole document
  if (bodyHtml.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length < 60) {
    const wholeNotes: string[] = [], whole = serializeClean(doc.children, wholeNotes, base);
    if (whole.length > bodyHtml.length) { bodyHtml = whole; notes = wholeNotes; }
  }
  bodyHtml = dropPromos(dropEndMatter(bodyHtml)) + notes.join("");
  // the title once, as the page's own h1: a heading repeating it at the top of the body goes
  bodyHtml = bodyHtml.replace(new RegExp(`^<h2>${esc(title).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</h2>`), "");
  const plainText = DomUtils.textContent(parseDocument(bodyHtml)).replace(/\s+/g, " ").trim();
  const wordCount = plainText ? plainText.split(/\s+/).length : 0;
  // the page names a place for its article and leaves it empty: a script fills it in the browser. What was left, the thanks
  // and the list of authors, was saved as if it were the article (a paper on distill.pub, 1,857 words). An essay that has an
  // empty <article> beside it, a card for a script to fill, is still an essay
  const places: Element[] = [], seek = (ns: AnyNode[]) => { for (const n of ns) if (isEl(n) && !isNoise(n)) { if (/^(d-)?article$/i.test(n.name) || n.attribs.itemprop === "articleBody") places.push(n); else seek(n.children); } };
  seek(doc.children);
  const unbuilt = places.length > 0 && (wordCount < 400 || places.some(e => !/^article$/i.test(e.name))) && places.every(e => !textOf(e).trim() && !DomUtils.findOne(n => /^(img|picture|video|table)$/i.test(n.name), [e], true));
  const wall = unbuilt || wordCount < 150 && WALL_RE.test(plainText);
  if (wordCount < 15 || wall) throw new ArticleError(wall ? "closed" : "noText");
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
    ? `<p class="src"><a href="${esc(cleanUrl)}">${esc(sourceLabel)} · Open original</a></p>`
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
    ${article.audioUrl && /^https:\/\//i.test(article.audioUrl) ? `<meta property="vicaria:audio">${esc(article.audioUrl)}</meta>` : ""}
    ${article.audioUrl && article.audioSec && article.audioSec > 0 ? `<meta property="vicaria:duration">${Math.round(article.audioSec)}</meta>` : ""}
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
  cues.splice(0, cues.length, ...(dropAdReads(cues) as typeof cues));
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
export function detectVideoLang(title?: string, description?: string): string {
  const sample = `${title || ""} ${description || ""}`.trim();
  if (!sample) return "";
  // A script names the language only when it carries a real share of the letters: one credit line in another
  // script ("Russian dub by …") must not turn an English video Russian.
  const letters = (sample.match(/\p{L}/gu) || []).length || 1;
  const share = (re: RegExp) => (sample.match(re) || []).length / letters;
  for (const [re, l] of [[/[\u3040-\u30FF]/g, "ja"], [/[\uAC00-\uD7AF]/g, "ko"], [/[\u0600-\u06FF]/g, "ar"],
    [/[\u0590-\u05FF]/g, "he"], [/[\u4E00-\u9FFF]/g, "zh"], [/[\u0400-\u04FF]/g, "ru"]] as const) {
    if (share(re) >= (l === "zh" ? 0.3 : 0.4) && (l !== "zh" || share(/[\u3040-\u30FF]/g) < 0.05)) return l;
  }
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

// The caption track to read: the spoken language (the auto-caption track's), preferring a human-written track in it;
// else the title's language, then YouTube's default caption track, then the reader's language, then English, then
// the first track.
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

  // A single auto-caption track is generated from the video's original speech. When YouTube serves multiple
  // ASR tracks (auto-dubbed videos, often sorted alphabetically starting with "ar"), match the title/description
  // or default audio track first so a Spanish or English video never picks Arabic.
  if (asrTracks.length === 1) {
    const spoken = base(asrTracks[0].languageCode);
    if (spoken) return forLang(spoken) || asrTracks[0];
  }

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

  if (hint?.preferredLang) {
    const hit = forLang(hint.preferredLang);
    if (hit) return hit;
  }

  return forLang("en") || asrTracks[0] || tracks[0] || null;
}

// Why a link could not be saved, as a code the screens turn into the reader's language (core holds no strings).
export type ArticleProblem = "noText" | "empty" | "file" | "noCaptions" | "https" | "media" | "video" | "x" | "noEpisode" | NonNullable<ReturnType<typeof neverAnItem>>;
export class ArticleError extends Error { constructor(public problem: ArticleProblem) { super(problem); } }
// the Android client version YouTube's player API is asked as (src-tauri native_youtube_player)
export const YOUTUBE_CLIENT = "20.10.38";
export const isMediaUrl = (url: string) => !!youtubeIdFromUrl(url) || isPodcastUrl(url);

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

export interface SavedLink { title: string; bytes: Uint8Array; filename: string; sourceKind: "youtube" | "podcast" | "x" | "essay"; watchOnly?: boolean; needsTranscript?: boolean; lang?: string }

const slugOf = (title: string, fallback: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || fallback;

// A podcast episode as a document: the opening of its notes, then the conversation with a time on every paragraph
// (the publisher's transcript, or one written from the audio), chapters from the notes as headings. Without a
// transcript yet, the chapters alone, so the episode can still be played and found by its parts.
async function podcastEpub(
  url: string,
  fetchText: (u: string) => Promise<string>,
  opts: { fetchFeed?: (u: string) => Promise<string>; transcribePodcast?: (ep: Episode) => Promise<Cue[]>; fetchBytes?: (u: string) => Promise<Uint8Array | null> },
  known?: Episode,
): Promise<SavedLink> {
  const ep = known ?? await resolveEpisode(url, { text: fetchText, feed: opts.fetchFeed });
  if (!ep) throw new ArticleError("noEpisode");
  const chapters = parseDescriptionChapters(notesLines(ep.notesHtml));
  let cues: Cue[] = [];
  const link = pickTranscript(ep.transcripts);
  if (link) cues = spreadTimes(parseTranscript(await fetchText(link.url).catch(() => ""), link.type), ep.durationSec);
  if (!cues.length && opts.transcribePodcast) cues = await opts.transcribePodcast(ep);
  const notes = notesSummary(ep.notesHtml).map(p => `<p>${esc(p)}</p>`);
  const body = cues.length ? cuesToHtml(dropAdReads(cues), chapters) : chapters.map(c => `<h2 id="yt-${c.at}">${esc(c.title)}</h2>`).join("\n");
  const bodyHtml = [...notes, body].filter(Boolean).join("\n") || `<p>${esc(ep.title)}</p>`;
  const plain = DomUtils.textContent(parseDocument(bodyHtml)).replace(/\s+/g, " ").trim();
  const images: ArticleImage[] = [];
  if (ep.image && opts.fetchBytes) {
    const img = await opts.fetchBytes(ep.image).catch(() => null);
    const mime = img && img[0] === 0xff && img[1] === 0xd8 ? "image/jpeg" : img && img[0] === 0x89 && img[1] === 0x50 ? "image/png" : "";
    if (img && mime && img.length <= 2 * 1024 * 1024) images.push({ id: "podcover", href: mime === "image/png" ? "cover.png" : "cover.jpg", mime, bytes: img, cover: true });
  }
  const host = (() => { try { return new URL(url).hostname; } catch { return ""; } })();
  const art: ExtractedArticle = {
    title: ep.title,
    author: ep.show,
    lang: guessLang(plain),
    sourceUrl: url,
    kind: "podcast",
    platform: /spotify/.test(host) ? "Spotify" : /apple/.test(host) ? "Apple Podcasts" : ep.show,
    bodyHtml,
    wordCount: plain.split(/\s+/).filter(Boolean).length,
    audioUrl: ep.audioUrl,
    ...(ep.durationSec ? { audioSec: ep.durationSec } : {}),
    ...(images.length ? { images } : {}),
  };
  return { title: art.title, bytes: buildArticleEpub(art), filename: `${slugOf(art.title, "podcast-episode")}.epub`, sourceKind: "podcast", needsTranscript: !cues.length };
}

const figure = (p: { href: string; alt: string }) => `<figure><img src="${esc(p.href)}" alt="${esc(p.alt)}"/></figure>`;
// a long first line gives its first sentence as the title, or as many whole words as fit
const postTitle = (line: string) => line.length <= 100 ? line : /^.{12,100}?[.!?\u2026](?=\s)/u.exec(line)?.[0] ?? `${line.slice(0, 97).replace(/\s+\S*$/, "")}\u2026`;

// A post on X as one item: the whole thread its author wrote, or an answer to somebody with the words it answers
async function savePost(shared: { user: string; id: string; isArticle?: boolean }, clean: string, fetchText: (u: string) => Promise<string>, describeImages?: (imgs: { mime: string; bytes: Uint8Array }[], context: string, lang: string) => Promise<string[]>): Promise<SavedLink> {
  const thread = await xThread(shared.user, shared.id, fetchText);
  if (!thread) throw new ArticleError("x");
  const { posts, answers } = thread, tw = posts[0], alone = posts.length === 1;
  const isArticle = !!(tw.article?.content?.blocks?.length || tw.article?.title || shared.isArticle);
  // whichever post was shared, the item is the thread, named by its first
  const sourceUrl = !tw.id || tw.id === shared.id ? clean : `https://x.com/${tw.author!.screen_name}/status/${tw.id}`;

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
      return { href, alt, mime, bytes: buf };
    } catch { return null; }
  };
  const photosOf = (p: XPost) => { const all = (p.media?.all || []).filter(m => m.type === "photo" && m.url); return all.length ? all : (p.media?.photos || []).filter(m => m.url); };

  // an address that X shortened stands for the post's own picture or quote; any other is a link, shown as its site
  const lines = (s = "") => s.replace(/https?:\/\/t\.co\/\S+/g, "").split(/\n+/).map(x => x.trim()).filter(Boolean);
  const linked = (s: string) => s.split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]])/).map((x, i) => i % 2 ? `<a href="${esc(x)}">${esc(x.replace(/^https?:\/\/(?:www\.)?|[/?#].*$/g, ""))}</a>` : esc(x)).join("");
  // "2/ I run everything in the cloud", then the tip itself: a thread written in chapters. Elsewhere the number stays a number
  const COUNT = /^(\d{1,3})\/\d{0,3}\s+/, counted = !alone && posts.filter(p => COUNT.test(lines(p.text)[0] ?? "")).length > 1;
  const number = (x: string, n: number) => x.replace(COUNT, (all, k: string) => counted && (+k === n || +k === n + 1) ? `${k}. ` : all);
  const headed = (p: XPost) => { const l = lines(p.text); return l.length > 1 && l[0].length <= 110 && /^\d{1,3}\s*[/.)]/.test(l[0]); }, chapters = posts.filter(headed).length > 2;
  const words = (p: XPost, n: number) => lines(p.text).map((x, i) => i ? `<p>${linked(x)}</p>` : chapters && headed(p) ? `<h2>${linked(number(x, n))}</h2>` : `<p>${linked(number(x, n))}</p>`);

  const firstLine = number((tw.text || "").replace(/https?:\/\/\S+/g, "").split(/\n/)[0] ?? "", 0).replace(/^1\. /, "").replace(/(?:[\s:]|🧵|👇|⬇️)+$/u, "").trim();
  const title = tw.article?.title || (firstLine.length >= 6 ? postTitle(firstLine) : `Post by @${tw.author?.screen_name ?? shared.user}`);

  // a video cannot live in the EPUB: its still, stored like a photo, and a link to watch it on X ("Starship flight
  // videos" quoted four launch videos and imported as one line of text, the videos gone without a trace)
  const videosOf = async (p: XPost, url: string, from: number) => {
    const out: string[] = [];
    for (const [k, v] of (p.media?.all || []).filter(m => m.type === "video" || m.type === "gif").slice(0, 8).entries()) {
      const still = v.thumbnail_url ? await fetchImg(v.thumbnail_url, from + k, "", false) : null;
      if (still) out.push(figure(still));
      const len = v.duration ? ` · ${formatTimestamp(Math.round(v.duration))}` : "";
      out.push(`<p><a href="${esc(url)}">▶ ${v.type === "gif" ? "GIF" : "Video"}${len}</a></p>`);
    }
    return out;
  };
  // somebody else's post, with its author's name
  const quoted = async (q: XPost, from: number) => {
    const pics: string[] = [];
    for (const [k, m] of photosOf(q).slice(0, 8).entries()) { const got = await fetchImg(m.url!, from + k, m.altText || "", false); if (got) pics.push(figure(got)); }
    pics.push(...await videosOf(q, q.url || sourceUrl, from + 10));
    const name = q.author?.name || (q.author?.screen_name ? `@${q.author.screen_name}` : "");
    const said = q.article?.content?.blocks?.length ? xArticleBlocksToHtml(q.article.content.blocks) : lines(q.text).map(x => `<p>${linked(x)}</p>`).join("\n");
    return said || pics.length ? `<blockquote>${name ? `<p><strong>${esc(name)}</strong></p>` : ""}${said}${pics.join("")}</blockquote>` : "";
  };

  const postHtml = async (p: XPost, n: number): Promise<string[]> => {
    const parts: string[] = [], at = n * 1000, article = p.article; // the numbers of a post's pictures start here
    if (article?.content?.blocks?.length) {
      // pictures inside the article, downloaded like the cover so the article reads offline
      const { blocks, entityMap } = article.content, urlOf = new Map((article.media_entities || []).map(m => [String(m.media_id), m.media_info?.original_img_url || ""]));
      const got = new Map<string, { href: string; alt: string }>();
      for (const [k, id] of xArticleMediaIds(blocks, entityMap).filter(id => urlOf.get(id)).slice(0, 24).entries()) {
        const pic = await fetchImg(urlOf.get(id)!, at + 100 + k, "", false);
        if (pic) got.set(id, pic);
      }
      parts.push(xArticleBlocksToHtml(blocks, entityMap, id => got.get(id) ?? null));
    } else if (article?.preview_text) parts.push(...article.preview_text.split(/\n+/).map(x => x.trim()).filter(Boolean).map(x => `<p>${esc(x)}</p>`));
    else parts.push(...words(p, n));

    const coverUrl = article?.cover_media?.media_info?.original_img_url;
    if (coverUrl) { const got = await fetchImg(coverUrl, at, article?.title || "", !n); if (got) parts.unshift(figure(got)); }

    const photos = photosOf(p).slice(0, 24), slides: { href: string; alt: string; mime: string; bytes: Uint8Array }[] = [];
    for (let k = 0; k < photos.length; k += 6) {
      const batch = await Promise.all(photos.slice(k, k + 6).map((m, j) => fetchImg(m.url!, at + 1 + k + j, m.altText || `Slide ${k + j + 1}`, !coverUrl && !n && !k && !j)));
      for (const got of batch) if (got) slides.push(got);
    }
    // the pictures of a post with hardly a word are its words; beside a written one, in a thread, they are only looked at
    let captions: string[] = [];
    if (slides.length && describeImages && (alone || (p.text ?? "").length < 140)) {
      try { captions = await describeImages(slides.map(s => ({ mime: s.mime, bytes: s.bytes })), title, p.lang || "en"); } catch { captions = []; }
    }
    for (const [k, s] of slides.entries()) {
      // the picture is the content; its words wait folded under it (search, Ask and Listen use them, a tap shows them):
      // printed under every slide they read as the post twice, the second time worse ("How to Use / Leverage / ealth")
      parts.push(figure(s));
      const paras = (captions[k] || "").split(/\n\s*\n/).map(x => x.replace(/\s+/g, " ").trim()).filter(Boolean);
      if (paras.length) parts.push(`<div epub:type="imgtext">${paras.map(x => `<p>${esc(x)}</p>`).join("")}</div>`);
    }
    parts.push(...await videosOf(p, n ? p.url || sourceUrl : sourceUrl, at + 300));
    if (p.quote) parts.push(await quoted(p.quote, at + 400));
    return parts;
  };

  const parts = answers ? [await quoted(answers, 900)] : [];
  for (const [n, p] of posts.entries()) parts.push(...await postHtml(p, n));
  // a post's first line is its title: the heading said it, the body said it again (often with a colon before slides)
  const bare = (x: string) => x.replace(/<[^>]+>/g, "").replace(/(?:[\s:.…!?]|🧵|👇|⬇️)+$/u, "").trim().toLowerCase();
  if (!isArticle && parts.length > 1 && parts[0].startsWith("<p>") && bare(parts[0]) === bare(esc(title))) parts.shift();
  const bodyHtml = parts.filter(Boolean).join("\n");
  if (!bodyHtml.trim()) throw new ArticleError("x");
  const plain = DomUtils.textContent(parseDocument(bodyHtml)).replace(/\s+/g, " ").trim();
  const bytes = buildArticleEpub({
    title, sourceUrl, bodyHtml, author: tw.author?.name || `@${shared.user}`, lang: guessLang(plain || title), wordCount: plain.split(/\s+/).filter(Boolean).length,
    kind: isArticle ? "article" : "post", platform: "X", ...(imgs.length ? { images: imgs } : {}),
  });
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "x-post";
  return { title, bytes, filename: `${slug}.epub`, sourceKind: "x" };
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
  // fetchBytes: optional binary fetcher, for the pictures of an article and for YouTube thumbnails as EPUB covers
  // allowWatchOnly: save a watch-first distraction-free video card with title/chapters/overview even when no transcript is available yet
  opts: {
    allowMedia?: boolean;
    // a podcast's feed, read from its start (a long show's feed is megabytes; the episode is usually near the top)
    fetchFeed?: (url: string) => Promise<string>;
    // write a transcript from the episode's audio when the publisher offers none
    transcribePodcast?: (ep: Episode) => Promise<Cue[]>;
    allowWatchOnly?: boolean;
    player?: (videoId: string) => Promise<string>;
    transcribeAudio?: (stream: AudioStreamPick, meta: { title?: string; author?: string; lang?: string }) => Promise<{ title: string; author: string; lang: string; bodyHtml: string; wordCount: number } | null>;
    transcribeVideo?: (videoId: string, meta: { title?: string; author?: string; lang?: string }) => Promise<{ title: string; author: string; lang: string; bodyHtml: string; wordCount: number } | null>;
    fetchBytes?: (url: string) => Promise<Uint8Array | null>;
    describeImages?: (imgs: { mime: string; bytes: Uint8Array }[], context: string, lang: string) => Promise<string[]>;
  } = {},
): Promise<SavedLink> {
  const clean = cleanTrackingUrl(rawUrl);
  if (!/^https:\/\//i.test(clean)) throw new ArticleError("https");
  const never = (u: string) => { const what = neverAnItem(u); if (what) throw new ArticleError(what); };
  never(clean);
  if (youtubeIdFromUrl(clean) && !opts.player && !opts.transcribeVideo && !opts.allowWatchOnly) throw new ArticleError("video");
  if (isPodcastUrl(clean)) {
    if (!opts.allowMedia) throw new ArticleError("media");
    return podcastEpub(clean, fetchText, opts);
  }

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
      // what the video is about, as for a podcast's notes: no sponsors, links, plugs or the list of times
      const desc = notesSummary((j.videoDetails.shortDescription || "").replace(/\r\n/g, "\n").split(/\n{2,}/).map(p => `<p>${esc(p)}</p>`).join(""))
        .filter(p => p.length >= 20);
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
    return { title: art.title, bytes: buildArticleEpub(art), filename: `${slug}.epub`, sourceKind: "youtube", watchOnly, lang: art.lang };
  }

  const xPost = xStatusFromUrl(clean);
  if (xPost) return savePost(xPost, clean, fetchText, opts.describeImages);

  const html = await fetchText(clean);
  if (/^(%PDF-|PK\x03\x04)/.test(html) || /[\0-\x08]/.test(html.slice(0, 1000))) throw new ArticleError("file"); // its bytes are not a text to read
  never(/<link\b[^>]*\brel=["']?canonical\b[^>]*>/i.exec(html)?.[0].match(/\bhref=["']?([^"'\s>]+)/i)?.[1] ?? ""); // a short address says what it is only here
  const ep = opts.fetchFeed ? await pageEpisode(html, clean, { text: fetchText, feed: opts.fetchFeed }) : null;
  if (ep) return podcastEpub(clean, fetchText, opts, ep);
  const art = extractArticle(html, clean, !!opts.fetchBytes), it = known(clean);
  if (it.title) art.title = it.title;
  if (it.title || !art.author) art.author = it.author ?? "";
  art.kind = "article";
  if (/mathjax|katex|<d-math/i.test(html)) art.bodyHtml = await (await import("./tex")).drawTex(art.bodyHtml).catch(() => art.bodyHtml);
  if (opts.fetchBytes) { const kept = await keepPictures(art.bodyHtml, opts.fetchBytes); art.bodyHtml = kept.html; art.images = kept.images; }
  const bytes = buildArticleEpub(art);
  const slug = art.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "essay";
  return { title: art.title, bytes, filename: `${slug}.epub`, sourceKind: "essay" };
}
