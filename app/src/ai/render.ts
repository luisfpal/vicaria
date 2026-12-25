// Answers are Markdown with math ($...$, $$...$$, \(...\), \[...\]), Mermaid diagrams (```mermaid) and citations
// ([12.4], ids of passages that were sent). Rendering is safe for text from a model: raw HTML is shown as text, links
// only open http(s) pages in a new tab, and images are never loaded (a model could put the reader's data in an image
// address). KaTeX and Mermaid are passed in only once loaded, so a plain answer costs neither.
import { Marked, type Tokens } from "marked";
import { renderDiagram } from "./diagram";
import { TEX } from "../core/tex";

type Slot = { k: "math"; tex: string; display: boolean } | { k: "cite"; ids: string[] } | { k: "ts"; sec: number; label: string };
export interface KatexLike { renderToString(tex: string, o: { displayMode: boolean; throwOnError: boolean; output?: "html" | "htmlAndMathml" | "mathml" }): string }
export interface RenderOpts { sent?: Set<string>; katex?: KatexLike | null; label?: (id: string) => string; videoTimestamps?: boolean }

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const OPEN = "\uE000", CLOSE = "\uE001"; // private-use characters: never in a model's answer, kept as they are by marked
const CITE_WS = /([ \t]*)\[(\d+\.\d+(?:\s*[,;]\s*\d+\.\d+)*)\]/g;
const TS_RE = /\[(\d{1,2}):(\d{2})(?::(\d{2}))?\]/g;

// math and citations become slots, outside code (fenced blocks and inline code are left exactly as written)
function protect(md: string, sent: Set<string> | undefined, slots: Slot[], videoTimestamps = false): string {
  const parts = md.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g);
  return parts.map((p, i) => {
    if (i % 2) return p;
    p = p.replace(TEX, (_m, a, b, c, d) => { slots.push({ k: "math", tex: (a ?? b ?? c ?? d).trim(), display: a !== undefined || b !== undefined }); return OPEN + (slots.length - 1) + CLOSE; });
    if (videoTimestamps) {
      p = p.replace(TS_RE, (_m, a: string, b: string, c?: string) => {
        const sec = c != null ? (+a) * 3600 + (+b) * 60 + (+c) : (+a) * 60 + (+b);
        const label = c != null ? `${a}:${b}:${c}` : `${a}:${b}`;
        slots.push({ k: "ts", sec, label });
        return OPEN + (slots.length - 1) + CLOSE;
      });
    }
    // a citation of a passage that was not sent is dropped with the space before it ("the target [9.9]." was "the target .")
    return p.replace(CITE_WS, (_m, ws: string, list: string) => {
      const ids = list.split(/\s*[,;]\s*/).filter(id => !sent || sent.has(id));
      if (!ids.length) return "";
      slots.push({ k: "cite", ids }); return ws + OPEN + (slots.length - 1) + CLOSE;
    });
  }).join("");
}

const md = new Marked({ gfm: true, breaks: false, async: false });
md.use({
  renderer: {
    html(t: Tokens.HTML | Tokens.Tag) { return esc(t.text); },
    image(t: Tokens.Image) { return esc(t.text || ""); },
    link(t: Tokens.Link) {
      const inner = this.parser.parseInline(t.tokens);
      const href = (t.href || "").trim();
      return /^https?:\/\//i.test(href) && !/[\u0000-\u001f]/.test(href) ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer nofollow">${inner}</a>` : inner;
    },
    code(t: Tokens.Code) {
      const lang = (t.lang || "").trim().split(/\s/)[0].toLowerCase();
      if (lang === "diagram") {
        const rendered = renderDiagram(t.text);
        return rendered || "";
      }
      // Models sometimes fence a diagram as ```json (or with no language): render it when it parses as one of ours.
      if (
        (lang === "json" || lang === "")
        && (/"?type"?\s*:\s*"(cause|process|cycle|map|compare|timeline|plot)"/.test(t.text)
          || (/"?nodes"?\s*:\s*\[/.test(t.text) && /"?edges"?\s*:\s*\[/.test(t.text)))
      ) {
        const rendered = renderDiagram(t.text);
        if (rendered) return rendered;
      }
      if (lang === "mermaid") return `<div class="mermaid-src"><pre><code>${esc(t.text)}</code></pre></div>`;
      return `<pre><code${lang ? ` class="lang-${esc(lang)}"` : ""}>${esc(t.text)}</code></pre>`;
    },
  },
});

export const hasMath = (s: string) => { const slots: Slot[] = []; protect(s, undefined, slots); return slots.some(x => x.k === "math"); };
export const hasMermaid = (s: string) => /```\s*mermaid/i.test(s);

// A diagram object written outside any fence (seen live: {type:"process",nodes:[...]} as a bare paragraph) is drawn
// like a fenced one; if it cannot be drawn it is left out, never shown to the reader as raw code.
const BARE_DIAGRAM = /^[ \t]*\{\s*"?type"?\s*:\s*"(?:cause|process|cycle|map|compare|timeline|plot)"[^\n]*\}[ \t]*$/gm;
export function renderAnswer(text: string, o: RenderOpts = {}): string {
  const slots: Slot[] = [];
  text = text.split(/(```[\s\S]*?(?:```|$))/).map((part, i) => i % 2 ? part : part.replace(BARE_DIAGRAM, m => (renderDiagram(m) ? "\n```diagram\n" + m.trim() + "\n```\n" : ""))).join("");
  const html = md.parse(protect(text, o.sent, slots, o.videoTimestamps)) as string;
  return onceEach(html.replace(new RegExp(`${OPEN}(\\d+)${CLOSE}`, "g"), (_m, n) => {
    const s = slots[+n]; if (!s) return "";
    if (s.k === "cite") return s.ids.map(id => `<button type="button" class="cite" data-cite="${esc(id)}">${esc(o.label?.(id) ?? id)}</button>`).join("");
    if (s.k === "ts") return `<button type="button" class="cite ts" data-sec="${s.sec}">▶ ${esc(s.label)}</button>`;
    if (!o.katex) return `<code class="tex">${esc(s.tex)}</code>`;
    try { return o.katex.renderToString(s.tex, { displayMode: s.display, throwOnError: false, output: "htmlAndMathml" }); }
    catch { return `<code class="tex">${esc(s.tex)}</code>`; }
  }));
}

// One chip per passage per paragraph: a paragraph that rests on one passage read "¶61 ... ¶61 ... ¶61 ... ¶61".
// The last chip of a run stays, at the end of what it supports. A chip the sentence uses as a word stays too: on a
// podcast the chips read as times, and "a follow-up under ▶ 32:01, where" lost its time and read "under, where".
function onceEach(html: string): string {
  return html.split(/(<\/(?:p|li|h\d|blockquote|td)>)/).map(part => {
    const ids = [...part.matchAll(/<button type="button" class="cite" data-cite="([^"]+)">/g)].map(m => m[1]);
    if (ids.length < 2) return part;
    let seen = 0;
    // the space before a dropped chip goes with it ("sumos ." was "sumos [0.15].")
    return part.replace(/(\s*)<button type="button" class="cite" data-cite="([^"]+)">[^<]*<\/button>/g, (m, _ws: string, id: string, at: number, all: string) => {
      const i = seen++;
      const endsSentence = /^\s*(?:[.;!?]|<button|$)/.test(all.slice(at + m.length));
      return endsSentence && ids.indexOf(id, i + 1) > i ? "" : m;
    });
  }).join("").replace(/(<button type="button" class="cite" data-cite="[^"]+">([^<]*)<\/button>)(?:\s*<button type="button" class="cite" data-cite="[^"]+">\2<\/button>)+/g, "$1") // two places of one source side by side read as the same number twice
    .replace(/(<button type="button" class="cite[^>]*>[^<]*<\/button>)\s*([.,;:!?)\]]+)/g, '<span class="cited">$1$2</span>'); // the full stop never starts a line alone
}

// A citation chip's label: the chapter's own short name (its number, or "Book X"), never a title cut mid-word.
// Paragraphs count from 1 for people ("¶0" read as a bug); a one-part item (a post, an article) names no chapter.
export function citeLabel(chapter: string | undefined, id: string, title?: string): string {
  const para = +id.split(".")[1] + 1;
  if (chapter && title && chapter.trim() === title.trim()) return `¶${para}`;
  if (!chapter) return id;
  const head = /^((?:book|part|chapter|libro|parte|cap[ií]tulo)\s+[\w]+|[IVXLCDM]+|\d+)\b/i.exec(chapter.trim())?.[1];
  const short = head ?? (chapter.length <= 18 ? chapter : chapter.slice(0, 18).replace(/\s+\S*$/, "") + "…");
  return `${short} ¶${para}`;
}
