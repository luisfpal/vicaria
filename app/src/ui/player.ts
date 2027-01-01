// Reading a book aloud, sentence by sentence, resuming in the middle of the one it stopped in. The voice comes from
// models/voice.ts, the sound goes out through core/speaker.ts, and what is on screen and on the lock screen comes from
// core/sound.ts.
import "../core/i18n-more";
import { wakeVoice } from "../core/wake";
import { colour } from "../core/highlights";
import { tidyPunctuation } from "../core/tts-normalize";
import { sentences } from "../core/speech";
import { mouth, type Clip } from "../core/speaker";
import { change, drawLine, hush, report, silence, sound, tick, type Sound } from "../core/sound";
import { saveListenMark, loadListenMark, estimateSeconds, skipBySeconds, type ListenMark } from "../core/listen-state";
import { fetchStudio, hasStudio, hushDevice, initVoices, MAX_RATE, MIN_RATE, onVoices, pickDeviceVoice, sayOnDevice, canSpeak, setVoiceRate, speakStudio, studioDone, voiceRate, warmStudio } from "../models/voice";
import { getStudioVoice, setStudioVoice } from "../models/native-tts";

export interface Utt { block: number; text: string; speech: string; nodes: { node: Text; at: number }[]; start: number; end: number; heading?: boolean; cont?: boolean; runs?: boolean }
// waiting: sound was asked for and none is heard yet (the voice is loading or writing its first sentence)
export interface ListenState { on: boolean; playing: boolean; waiting: boolean; engine: "system" | "neural" | "none"; block: number; voice: string }
type Meta = { bookId?: string; section?: number; title: string; author: string; chapter: string; lang: string };

const ID = "listen", out = mouth(() => { pause(); return resume; });
const subs = new Set<() => void>();
export const listen: ListenState = { on: false, playing: false, waiting: false, engine: "none", block: 0, voice: getStudioVoice() };
const emit = () => { publish(); for (const s of subs) s(); };
export function onListen(f: () => void) { subs.add(f); return () => subs.delete(f); }

let warmed = false, broken = false, loaded = false; // loaded: the Studio voice has written a sentence
// One failed synthesis is not the end of the neural voice. It is given up only after several in a row, and a new
// start() or a successful sentence clears the count.
const MAX_FAILURES = 3;
let failures = 0;
const noteFailure = () => { if (++failures >= MAX_FAILURES) broken = true; };
const noteSuccess = () => { failures = 0; broken = false; };
let waitingForVoice = false; // the device could not speak: reading waits for the neural voice
let askedForVoice = false;
// Pressing Listen used to show a pause button and then about 3 s of nothing while the voice loaded. When no sound
// starts within half a second of being asked for, the bar says the voice is being prepared, until it is heard.
let waitTimer = 0;
function expectSound(my: number) { clearTimeout(waitTimer); waitTimer = window.setTimeout(() => { if (my === token && listen.on && !waitingForVoice) { listen.waiting = true; emit(); } }, 500); }
function settle() { clearTimeout(waitTimer); waitTimer = 0; if (listen.waiting) { listen.waiting = false; sentenceAt = Date.now(); emit(); } }

// The Studio voice has just arrived. With nothing being read (a device with no voice of its own) it starts at once,
// from this sentence. While the device voice reads, it finishes its sentence and the Studio voice writes the next ones
// meanwhile, taking over at the next sentence: cutting in mid-sentence meant a pause of 1 to 1.8 s while the first
// sentence was written, and no lead for the long sentences right after (a second pause on a page without threads).
function takeOver() {
  if (!listen.on || listen.engine === "neural" || !hasStudio(meta.lang)) return;
  if (waitingForVoice) { waitingForVoice = false; void play(i); return; }
  if (listen.playing) for (let n = 1; n <= 3; n++) void neuralChunk(i + n);
}

const warm = () => { warmed = true; void warmStudio().catch(noteFailure); };
void initVoices().then(() => { if (studioDone() && !warmed) warm(); });
onVoices(() => {
  listen.voice = getStudioVoice();
  if (!studioDone()) warmed = false; else if (!warmed) { warm(); takeOver(); }
  emit();
});

// What the voice says for a piece of text: stray note numbers like [1] or [20], raw URLs, arrows, and runs of spaces
// are dropped so the voice reads clean prose. The on-screen text, and so every highlight range, is left as it is.
const NOTE_MARK = /\[\s*\d{1,3}(?:\s*[,\u2013-]\s*\d{1,3})*\s*\]/g;
export function speechText(text: string): string {
  return tidyPunctuation(text
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[↗→←▪▫■□●○◦▸▹‣⁃]+/g, " ")
    .replace(NOTE_MARK, " ")
    .replace(/\[\d{1,2}:\d{2}(?::\d{2})?\]/g, " ")
    .replace(/\s*\|\s*/g, ", ")
    // a sentence glued to the last in the source ("pandering.The audience"): the voice gets the space
    .replace(/(\p{Ll}{2}[.!?])(\p{Lu}\p{Ll})/gu, "$1 $2"));
}

// a saved article's source line ("waitbutwhy.com · Open original"), standalone page numbers, or decorative dividers:
// skipped so Listen flows like a human narrator rather than reading page chrome aloud.
const SKIP_SPEECH_BLOCK = /^(?:https?:\/\/\S+|[^\n]{1,80}?\s*·\s*Open original\s*↗?|(?:page|pág\.?|p\.)\s*\d{1,4}(?:\s*(?:of|de|\/)\s*\d{1,4})?|[\-\u2013\u2014·•*▪▫■□\s]*\d{1,4}(?:\s*\/\s*\d{1,4})?[\-\u2013\u2014·•*▪▫■□\s]*|[*•·▪▫■□~\u2014\u2013\-\s]{2,})$/i;
const PDF_PAGE_COUNTER = /(?:^|\s)(?:page|pág\.?|p\.)\s*\d{1,4}(?:\s*(?:of|de|\/)\s*\d{1,4})?(?:\s|$)|\b\d{1,4}\s*\/\s*\d{1,4}\b/i;
const normPdfEdge = (s: string) => s.replace(/[\d▪▫■□●○•·◦▸▹‣⁃|\u2014\u2013-]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
const pdfEdgePrefix = (s: string) => normPdfEdge(s).split(" ").slice(0, 3).join(" ");

// Runtime running-header / running-footer detector over rendered .pdfpage blocks so already-imported PDFs also
// skip margin chrome (page counters, repeated report titles/authors) without requiring re-import.
function pdfChromeBlocks(el: HTMLElement): Set<HTMLElement> {
  const skip = new Set<HTMLElement>();
  const pages = el.querySelectorAll?.<HTMLElement>(".pdfpage");
  if (!pages || !pages.length) return skip;
  const edgeText = new Map<string, number>(), edgePre = new Map<string, number>();
  const meta: { b: HTMLElement; edge: string; text: string; norm: string; pre: string }[] = [];
  for (const pg of pages) {
    const bt = new Set<string>(), bp = new Set<string>();
    for (const b of pg.querySelectorAll<HTMLElement>("[data-b]")) {
      if (b.dataset.aside != null) continue;
      const top = parseFloat(b.style.top || "");
      const h = parseFloat(b.style.height || "0") || 0;
      if (!Number.isFinite(top)) continue;
      const edge = top + h <= 12 ? "top" : top >= 87 ? "bot" : "";
      if (!edge) continue;
      const text = (b.textContent || "").replace(/\s+/g, " ").trim();
      if (!text || text.length > 140) continue;
      const norm = normPdfEdge(text), pre = pdfEdgePrefix(text);
      meta.push({ b, edge, text, norm, pre });
      if (norm) bt.add(`${edge}:${norm}`);
      if (pre.length >= 6) bp.add(`${edge}:${pre}`);
    }
    for (const k of bt) edgeText.set(k, (edgeText.get(k) ?? 0) + 1);
    for (const k of bp) edgePre.set(k, (edgePre.get(k) ?? 0) + 1);
  }
  for (const m of meta) {
    const repeated = (m.norm && (edgeText.get(`${m.edge}:${m.norm}`) ?? 0) >= 2)
      || (m.pre.length >= 6 && (edgePre.get(`${m.edge}:${m.pre}`) ?? 0) >= 2 && !/[.!?]$/.test(m.text));
    const numbered = PDF_PAGE_COUNTER.test(m.text) && !/[.!?]\s+\p{Lu}/u.test(m.text);
    if (repeated || numbered) skip.add(m.b);
  }
  return skip;
}

// a saved post's "▶ Video · 2:30" link to a video the EPUB cannot hold: shown, never read aloud
const VIDEO_LINK = /^▶ (?:Video|GIF)(?: · [\d:]+)?$/;
// A <pre> holds a program, or a poem and a letter in old pages: signs tell them apart
const isCode = (b: HTMLElement) => { const x = b.textContent ?? ""; return !!b.querySelector("code") || (x.match(/[{}()[\]=<>;$#_\\|]/g)?.length ?? 0) > x.replace(/\s+/g, "").length * 0.03; };
const LINE_BREAK = /^(?:BR|P|DIV|H[1-6]|LI|UL|OL|BLOCKQUOTE|ASIDE|FIGURE|FIGCAPTION|SECTION|ARTICLE|TABLE|TR|TD|TH|PRE|DT|DD|HR)$/;
const BLOCK_SEL = "p, div, h1, h2, h3, h4, h5, h6, li, blockquote, aside, figure, figcaption, section, article, td, th, pre, dt, dd";

// the readable text of each block from a starting block, skipping note numbers and raw URL source lines, split into sentences
// "By" in the languages the app speaks: an essay opens the way an audiobook does, "Title. By Author."
const BY: Record<string, string> = { en: "By", es: "Por", fr: "Par", de: "Von", it: "Di", pt: "Por" };
export function utterances(el: HTMLElement, fromBlock: number, lang: string, author = ""): Utt[] {
  const out: Utt[] = [];
  const byline = author.trim().toLowerCase(), paper = !!el.querySelector?.(".pdfpage, .pdfno");
  const skipChrome = paper ? pdfChromeBlocks(el) : null;
  for (const b of el.querySelectorAll<HTMLElement>("[data-b]")) {
    const block = +b.dataset.b!; if (block < fromBlock || b.parentElement?.closest("[data-b]")) continue;
    // the voice reads what the screen shows: skip footnotes, code, pagebreaks, headers/footers, and PDF running chrome
    if (b.tagName === "PRE" && isCode(b)) continue; // a program is looked at, not listened to
    if (b.closest?.('header, footer, [role="doc-pagebreak"]') || b.getAttribute?.("epub:type") === "pagebreak") continue;
    if (b.classList?.contains("src") || b.dataset.aside != null || skipChrome?.has(b) || b.closest("[hidden]")) continue;
    const nodes: { node: Text; at: number }[] = [], sums: { el: Element; at: number; end: number; say: string }[] = []; let text = "";
    // a <br>, or a block inside the block (an inline subheading, a sidenote), adds no character of its own: without
    // a line break here "like.<br>The test" was read as "like.The test" and a subheading ran into its paragraph.
    // The break sits between two nodes, so every offset still maps to the node it came from.
    const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let brk = false, inBlock: Element | null = null;
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === 1) { if (LINE_BREAK.test((n as Element).tagName)) brk = true; continue; }
      const t = n as Text, p = t.parentElement; if (p?.closest("a.nref, sup.nref, .katex-mathml, script, style, rt") || VIDEO_LINK.test(t.data.trim())) continue;
      const blk = p?.closest(BLOCK_SEL) ?? null;
      if (blk !== inBlock) { if (inBlock) brk = true; inBlock = blk; }
      if (brk && text && !/\s$/.test(text)) text += "\n";
      brk = false;
      const sum = p?.closest("math"), say = sum?.getAttribute("data-say"), last = sums[sums.length - 1];
      if (sum && last?.el === sum) last.end = text.length + t.data.length;
      else if (sum && say != null) sums.push({ el: sum, at: text.length, end: text.length + t.data.length, say });
      nodes.push({ node: t, at: text.length }); text += t.data;
    }
    if (SKIP_SPEECH_BLOCK.test(text.trim())) continue;
    // the author's name on its own line right under the title is the byline: said as "By ..." with a heading's pause
    if (byline && out.length && out.length <= 2 && out[out.length - 1].heading && text.trim().toLowerCase() === byline) {
      const t0 = text.indexOf(text.trim());
      out.push({ block, text: text.trim(), speech: `${BY[lang.slice(0, 2).toLowerCase()] ?? BY.en} ${text.trim()}.`, nodes, start: t0, end: t0 + text.trim().length, heading: true });
      continue;
    }
    const heading = /^H[1-6]$/.test(b.tagName), last = out[out.length - 1];
    // a page or a column of a PDF ends in the middle of a sentence: the voice goes on, without a paragraph's pause
    if (paper && last && /^\s*\p{Ll}/u.test(text) && !/[.!?:;\u2026]["\u201d\u2019)\]]*\s*$/.test(last.text)) last.runs = true;
    // note numbers become spaces of the same length before the split: "about it.[2] Faced" was cut at "it.[" and
    // read as "about it," and "two, Faced"; same length, so every offset still points at the screen text
    // A line break ends a sentence only when the line ends in punctuation or the next starts with a capital: a speech
    // transcript with hard breaks inside sentences ("compensation arrangements<br>in the sales function") was read
    // as two sentences. Same length, so offsets hold.
    // A formula is one long word to the split, and is then said in the words the parser wrote for it (core/formula.ts)
    let flat = text; for (const m of sums) flat = flat.slice(0, m.at) + "x".repeat(m.end - m.at) + flat.slice(m.end);
    const view = flat.replace(NOTE_MARK, m => " ".repeat(m.length)).replace(/([^.!?:;…"”’)\s])([ \t]*)\n(?=[ \t]*\p{Ll})/gu, "$1$2 ");
    for (const s of sentences(view, lang)) {
      let said = "", from = s.start;
      for (const m of sums) if (m.at >= s.start && m.end <= s.end) { said += `${view.slice(from, m.at)} ${m.say} `; from = m.end; }
      const spoken = speechText(said + view.slice(from, s.end));
      if (!spoken || !/[\p{L}\p{N}]/u.test(spoken)) continue;
      out.push({ block, text: text.slice(s.start, s.end), speech: spoken, nodes, start: s.start, end: s.end, heading, cont: s.cont });
    }
  }
  return out;
}
// the on-screen range of part of a sentence (offsets inside u.text): read along marks single words with it
export function rangeOfPart(u: Utt, a: number, b: number): Range | null {
  const at = (off: number): [Text, number] | null => { for (let idx = u.nodes.length - 1; idx >= 0; idx--) if (u.nodes[idx].at <= off) return [u.nodes[idx].node, Math.min(off - u.nodes[idx].at, u.nodes[idx].node.length)]; return null; };
  const x = at(u.start + a), y = at(u.start + b); if (!x || !y) return null;
  const r = document.createRange(); r.setStart(x[0], x[1]); r.setEnd(y[0], y[1]); return r;
}
function rangeOf(u: Utt): Range | null {
  const at = (off: number): [Text, number] | null => { for (let idx = u.nodes.length - 1; idx >= 0; idx--) if (u.nodes[idx].at <= off) return [u.nodes[idx].node, Math.min(off - u.nodes[idx].at, u.nodes[idx].node.length)]; return null; };
  const a = at(u.start), z = at(u.end); if (!a || !z) return null;
  const r = document.createRange(); r.setStart(a[0], a[1]); r.setEnd(z[0], z[1]); return r;
}

const neuralReady = (lang: string) => !broken && hasStudio(lang) && studioDone();
export function setSystemVoiceName(name: string) { pickDeviceVoice(name); if (listen.playing && listen.engine === "system") void play(i); else emit(); }

const PREVIEW_SAMPLE: Record<string, string> = {
  es: "Los mejores libros te acompañan mucho después de la última página.",
  fr: "Les meilleurs livres vous accompagnent bien après la dernière page.",
  de: "Die besten Bücher begleiten dich lange nach der letzten Seite.",
  pt: "Os melhores livros ficam com você muito depois da última página.",
  it: "I migliori libri restano con te molto dopo l'ultima pagina.",
};
const sampler = mouth();
let previewToken = 0;
export function stopPreview() { previewToken++; sampler.stop(); hushDevice("sample"); }
// Hear a short sample of any Studio or device voice before choosing it, without losing the place in the book
export async function previewVoice(voiceId: string, lang = "en", mode: "studio" | "system" = studioDone() ? "studio" : "system"): Promise<void> {
  wakeVoice(); hush(); stopPreview(); sampler.prime();
  const my = ++previewToken, text = PREVIEW_SAMPLE[(lang || "en").toLowerCase().slice(0, 2)] || "The best books stay with you long after the last page.";
  if (mode === "studio" && studioDone()) {
    const c = await speakStudio(text, lang || "en", 1, voiceId).catch(() => null);
    if (c && my === previewToken) await new Promise<void>(r => void sampler.play(c, 1, r));
    return;
  }
  await new Promise<void>(r => { if (!sayOnDevice(text, lang || "en", 1, { by: "sample", done: r, name: voiceId })) r(); });
}

let list: Utt[] = [], i = 0, meta: Meta = { title: "", author: "", chapter: "", lang: "en" };
let sentenceAt = 0; // when the sentence being read was started
let into = 0; // paused: the seconds of its sentence that were heard, as the line shows them
let mid = 0;  // the same in the voice's own file: where the sentence goes on (0 for a device's voice, which can only begin it again)

// ---- what the player shows: how far the voice is, in seconds at normal speed, estimated from the words ----
let starts: number[] = [], total = 0, clockTimer = 0, rateTimer = 0;
function setList(l: Utt[]) {
  list = l; total = 0;
  const secs = l.map(u => estimateSeconds(u.speech || u.text));
  starts = secs.map(x => { const at = total; total += x; return at; });
  // the line's shape is the rhythm of the text: tall where the sentences are long
  drawLine(ID, l.map((u, k) => ({ at: starts[k], weight: (u.speech.match(/\S+/g) ?? []).length * secs[k] })), l.flatMap((u, k) => u.heading ? [{ at: starts[k], title: u.text.trim() }] : []));
}
function place() {
  const at = starts[i] ?? 0, end = starts[i + 1] ?? total;
  return listen.playing && !listen.waiting ? Math.min(end, at + (out.at() || mid + (Date.now() - sentenceAt) / 1000 * voiceRate.get())) : Math.min(end, at + into);
}
function about(): Sound {
  const was = sound.get(), chapter = meta.chapter && meta.chapter.trim() !== meta.title?.trim() ? meta.chapter : "";
  const studio = listen.engine === "neural" || (listen.engine === "none" && neuralReady(meta.lang));
  return {
    kind: "listen", id: ID, to: `/book/${meta.bookId}`, book: meta.bookId, title: meta.title || "Vicaria", author: chapter || meta.author,
    playing: listen.playing, busy: listen.waiting, rate: voiceRate.get(), min: MIN_RATE, max: MAX_RATE, voice: studio ? "vicaria" : listen.engine, note: was?.id === ID ? was.note : null,
    act: { play: resume, pause, stop, seek, skip: skipSeconds, rate: pickRate },
  };
}
// paused by another sound, it says nothing until it plays again
function publish(start = false) {
  clearInterval(clockTimer);
  if (!listen.on) { silence(ID); return; }
  const here = sound.get()?.id === ID;
  if (here || listen.playing || start) { const c = { at: place(), len: total }; if (here) { sound.set(about()); tick(ID, c.at, c.len); } else report(about(), c); }
  if (listen.playing) clockTimer = window.setInterval(() => { tick(ID, place(), total); persistMark(); }, 1000); // every second: a phone that closes the app tells it nothing
}
// A new speed is heard at once: the sentence on the speaker is stretched and the ones after the next are spoken at it.
// A device's voice cannot change mid-sentence: it starts the sentence again once the finger rests
function pickRate(r: number) {
  setVoiceRate(r); change(ID, { rate: voiceRate.get() });
  const live = out.pace(voiceRate.get());
  clearTimeout(rateTimer);
  rateTimer = window.setTimeout(() => {
    for (const k of [...ahead.keys()]) if (k > i + 1) ahead.delete(k);
    if (!listen.playing) return;
    if (live) for (let n = 1; n <= 3; n++) void neuralChunk(i + n); else void play(i);
  }, 300);
}
// a sentence chosen by hand: read from there when it is reading, waiting there when it is paused
function moveTo(k: number) {
  k = Math.max(0, Math.min(list.length - 1, k));
  if (listen.playing) { void play(k); return; }
  i = k; into = mid = 0; ahead.clear(); show(list[k]); persistMark(); emit();
}
function seek(sec: number) {
  if (!listen.on || !list.length) return;
  let k = 0; while (k + 1 < starts.length && starts[k + 1] <= sec) k++;
  moveTo(k);
}

// "Save that" while listening (after Snipd, whose most loved feature is saving what was just heard): the sentence
// just heard, or the one before when the current one began under 1.5 s ago (a listener reacts after hearing it).
// A sentence read in pieces is saved whole.
export function heardRange(now = Date.now()): Range | null {
  if (!listen.on || !list.length) return null;
  const k = Math.min(list.length - 1, now - sentenceAt < 1500 && i > 0 ? i - 1 : i);
  let a = k, z = k;
  while (a > 0 && list[a - 1].cont && list[a - 1].block === list[k].block) a--;
  while (list[z].cont && z + 1 < list.length) z++;
  const r1 = rangeOf(list[a]), r2 = rangeOf(list[z]); if (!r1 || !r2) return null;
  const r = document.createRange(); r.setStart(r1.startContainer, r1.startOffset); r.setEnd(r2.endContainer, r2.endOffset);
  return r;
}
let onEnd: (() => void) | null = null, token = 0, userScrolled = 0, finger = 0, pauseTimer = 0;
const ahead = new Map<number, Promise<Clip | null>>();

function persistMark() {
  if (!meta.bookId || !list.length) return;
  const u = list[Math.min(i, list.length - 1)];
  if (!u) return;
  saveListenMark({
    bookId: meta.bookId,
    section: meta.section ?? 0,
    block: u.block,
    sentence: i,
    into: out.at() || mid,
    snippet: u.text.slice(0, 80),
    updatedAt: Date.now(),
  });
}

if (typeof addEventListener !== "undefined") {
  for (const ev of ["wheel", "touchmove"]) addEventListener(ev, () => { userScrolled = Date.now(); }, { passive: true });
  for (const ev of ["touchstart", "touchend", "touchcancel"]) addEventListener(ev, e => { finger = (e as TouchEvent).touches.length && Date.now(); }, { passive: true });
  addEventListener("pagehide", persistMark);
  if (typeof document !== "undefined") {
    // a swipe that leaves the app is never told to the page as ended: it waited for that finger for good
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") { finger = 0; persistMark(); } });
  }
}

let signs: Element[] = []; // the formulas of the sentence being said, which a colour over text does not cover
function say(r: Range | null) {
  for (const m of signs) m.classList.remove("saying");
  const top = r?.commonAncestorContainer, el = top && (top instanceof Element ? top : top.parentElement);
  signs = r && el ? [...el.querySelectorAll("math")].filter(m => r.intersectsNode(m)) : [];
  for (const m of signs) m.classList.add("saying");
  colour("vic-speaking", r ? [r] : []);
}
function show(u: Utt | undefined) {
  if (!u) { say(null); return; }
  const r = rangeOf(u); if (!r) return;
  listen.block = u.block;
  // read on after the reader left the book: there is no page to mark or scroll, and the screen shown is another
  if (r.startContainer?.isConnected === false) return;
  say(r);
  const box = r.getBoundingClientRect();
  // where the page ends for the eye: the player floats above the phone's own buttons, and covered the last line of the sentence
  const floor = document.querySelector(".player")?.getBoundingClientRect().top ?? innerHeight - 60;
  if (Date.now() - finger < 15_000 || Date.now() - userScrolled < 4000) return; // under a finger the page stays: the tap would land on another sentence
  if (box.top < 70 || box.bottom > floor - 12) scrollBy({ top: box.top - Math.max(80, Math.min(innerHeight * 0.35, floor - 12 - box.height)), behavior: "smooth" }); // a long one stands higher
  // the other column of a page made larger than the screen, or the next lines of a book written top to bottom
  const page = r.startContainer?.parentElement?.closest(".prose");
  if (box.left < 0 || box.right > innerWidth) page?.scrollBy({ left: page.closest(".vertical") ? box.right + 24 - innerWidth : box.left - 12, behavior: "smooth" });
}

// the Studio voice's clips are trimmed to the voice, so the pause the text calls for is added here; a device voice
// keeps some silence of its own
function breathMsFor(k: number, trimmed: boolean): number {
  const u = list[k], nxt = list[k + 1];
  if (!u || !nxt) return 0;
  const raw = trimmed
    ? (u.heading ? 850 : u.runs ? 120 : nxt.block !== u.block ? 880 : u.cont ? 120 : 440)
    : (u.heading ? 440 : u.runs ? 120 : nxt.block !== u.block ? 320 : 120);
  return raw ? Math.round(raw / Math.max(0.75, Math.min(1.5, voiceRate.get()))) : 0;
}

function neuralChunk(k: number): Promise<Clip | null> {
  let p = ahead.get(k);
  if (!p) {
    const u = list[k]; if (!u?.speech) return Promise.resolve(null);
    const rate = voiceRate.get(), run = () => speakStudio(u.speech, meta.lang, rate, listen.voice, breathMsFor(k, true));
    // a transient error gets one more try before it counts as a failure
    p = run().catch(run).then(c => { if (c) { noteSuccess(); loaded = true; } return c; }).catch(() => { noteFailure(); if (ahead.get(k) === p) ahead.delete(k); return null; });
    ahead.set(k, p);
  }
  return p;
}

// The device voice reads one sentence. Returns false when this device has no speech engine at all.
const speakSystem = (u: Utt, my: number, next: () => void) => sayOnDevice(u.speech, meta.lang, voiceRate.get(), {
  by: ID, done: next, heard: () => { if (my === token) settle(); },
  // a device that cannot speak (no voice for the language, speech blocked) stops here rather than racing through the
  // book in silence; the neural voice, once downloaded, picks up from this sentence
  failed: () => { if (my !== token) return; listen.playing = false; listen.engine = "none"; if (neuralReady(meta.lang)) { void play(i); return; } waitingForVoice = true; settle(); emit(); },
});

async function play(k: number, from = 0) {
  const my = ++token; stopSound(); expectSound(my);
  if (k >= list.length) { show(undefined); if (onEnd) { ended = true; onEnd(); return; } stop(); return; }
  ended = false; i = k; into = mid = from; sentenceAt = Date.now(); const u = list[k]; show(u); persistMark();
  // a Studio voice that has just arrived may still be loading: the device voice goes on until it has written one,
  // or the reader hears nothing for several seconds
  const ready = neuralReady(meta.lang), useNeural = ready && (listen.engine !== "system" || loaded);
  let neuralTrimmed = useNeural; // false again if this sentence falls back to the device voice
  listen.engine = useNeural ? "neural" : canSpeak() ? "system" : "none"; listen.playing = true; emit();
  const next = (bakedBreath = false) => {
    if (my !== token || !listen.playing) return;
    // When neural <audio> already baked the natural audiobook breath silence into the WAV tail,
    // advance straight into the next prefetched chunk with zero paused gap so iOS/Android lock screens stay continuous.
    const delay = bakedBreath ? 0 : breathMsFor(i, neuralTrimmed);
    if (delay > 0) {
      clearTimeout(pauseTimer);
      pauseTimer = window.setTimeout(() => { if (my === token && listen.playing) void play(i + 1); }, delay);
    } else {
      void play(i + 1);
    }
  };
  // nothing to say (only a note number, say): go straight on
  if (!u.speech) { next(); return; }
  if (useNeural) {
    const chunk = await neuralChunk(k);
    const prefetch = 3;
    for (let n = 1; n <= prefetch; n++) void neuralChunk(k + n);
    if (my !== token) return;
    if (!chunk) {
      // the voice gave up for good: this sentence is read again by the device voice. One failed sentence is read by
      // the device voice too, rather than skipped.
      if (broken) { void play(k); return; }
      neuralTrimmed = false;
      if (!speakSystem(u, my, () => next(false))) next(false);
      return;
    }
    await out.play(chunk, voiceRate.get(), () => { if (my === token) next(true); }, () => { if (my === token) settle(); }, from);
    ahead.delete(k - 1);
  } else {
    // the Studio voice downloads in the background after the first listen, also one cut off earlier (the app killed, the
    // connection lost), and takes over when it is ready. It is asked for once per Listen: a download the reader paused,
    // or one that failed, is not restarted at every sentence
    const fetchNeural = () => { if (!askedForVoice) { askedForVoice = true; fetchStudio(meta.lang); } };
    // no speech engine at all (Android's WebView has none): wait for the neural voice, which picks up from this sentence
    if (!speakSystem(u, my, next)) { listen.playing = false; listen.engine = "none"; if (ready) { void play(k); return; } waitingForVoice = true; settle(); emit(); fetchNeural(); return; }
    if (!ready) fetchNeural(); else if (!ahead.size) void neuralChunk(k + 1); // one at a time while it loads: more would stand in line before the sentence it takes over at
  }
}

function stopSound() {
  clearTimeout(waitTimer); waitTimer = 0; listen.waiting = false;
  clearTimeout(pauseTimer);
  pauseTimer = 0;
  out.stop(); hushDevice(ID);
}

// Where reading begins: the top of the chapter when the reader is at the top (or asks for block 0), otherwise the
// first sentence at or after the block on screen. A block past the end falls back to the start, never to the middle.
export function startIndex(full: { block: number }[], block: number, scrollY: number): number {
  if (block <= 0 || scrollY < 40) return 0;
  const k = full.findIndex(u => u.block >= block);
  return k < 0 ? 0 : k;
}

function visibleBlocks(el: HTMLElement): [number, number] | undefined {
  if (typeof innerHeight !== "number") return undefined;
  const seen = [...el.querySelectorAll<HTMLElement>("[data-b]")].filter(x => { const r = x.getBoundingClientRect(); return r.bottom > 80 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; }).map(x => +x.dataset.b!);
  return seen.length ? [seen[0], seen[seen.length - 1]] : undefined;
}

export function resolveResumeIndex(
  full: { block: number; text: string }[],
  block: number,
  scrollY: number,
  saved: ListenMark | null,
  section: number | undefined,
  visible?: [number, number],
): number {
  const baseIdx = startIndex(full, block, scrollY);
  if (!saved || section === undefined || saved.section !== section || !full.length) {
    return baseIdx;
  }
  // Resume from the saved listening position when reopening at the top of the chapter or when the saved sentence is
  // still on screen; a reader who scrolled it out of view chose to start where they are looking.
  const atTop = block <= 0 || scrollY < 40;
  const nearSaved = visible ? saved.block >= visible[0] && saved.block <= visible[1] : Math.abs(saved.block - block) <= 8;
  if ((atTop && (saved.sentence > 0 || saved.block > 0)) || nearSaved) {
    let candidate = Math.min(Math.max(0, saved.sentence), full.length - 1);
    if (full[candidate]?.block !== saved.block) {
      const byBlock = full.findIndex(u => u.block >= saved.block);
      if (byBlock >= 0) candidate = byBlock;
      else return baseIdx;
    }
    return candidate;
  }
  return baseIdx;
}

// Start reading in an element from a block, or from where this section was left.
// m.lang is the language of the text on screen: the target language while a chapter is translated.
export async function start(el: HTMLElement, block: number, m: Meta, onSectionEnd: (() => void) | null): Promise<void> {
  persistMark(); // of the book that was being read
  meta = m; onEnd = onSectionEnd; ahead.clear();
  failures = 0; broken = false; askedForVoice = false;
  const my = ++token; stopSound(); out.prime(); expectSound(my);
  const full = utterances(el, 0, m.lang, m.author);
  const y = typeof window !== "undefined" ? window.scrollY + Math.abs(el.scrollLeft) : 0;
  const saved = m.bookId ? loadListenMark(m.bookId) : null;
  i = resolveResumeIndex(full, block, y, saved, m.section, visibleBlocks(el)); setList(full);
  const goesOn = saved?.sentence === i && saved.section === m.section && full[i]?.text.startsWith(saved.snippet) ? saved.into ?? 0 : 0;
  into = mid = goesOn;
  listen.on = true;
  publish(true); emit();
  // the Studio voice must know whether it is installed before the engine is chosen
  if (!studioDone()) { await initVoices().catch(() => { /* the device voice reads instead */ }); if (my !== token) return; }
  if (neuralReady(m.lang)) warm();
  void play(i, goesOn);
}

export function continueIn(el: HTMLElement, m: Meta, onSectionEnd: (() => void) | null) {
  if (!listen.on) return;
  meta = m; onEnd = onSectionEnd; ahead.clear();
  failures = 0; broken = false;
  setList(utterances(el, 0, m.lang, m.author));
  void play(0);
}

// The book reading aloud while the reader is elsewhere (listen-away.ts): what to do at the end of the chapter
// A chapter that ended while the reader was leaving, with nobody left to turn the page, goes on at once
let ended = false;
export function setSectionEnd(f: (() => void) | null) { onEnd = f; if (ended && listen.on) { ended = false; if (f) f(); else stop(); } }
export const reading = () => (listen.on ? { bookId: meta.bookId, section: meta.section ?? 0 } : null);
// The reader back on the book being read: the same sentences, now on the page it shows, marked where the voice is
export function adoptIn(el: HTMLElement, m: Meta, onSectionEnd: (() => void) | null) {
  if (!listen.on) return;
  meta = m; onEnd = onSectionEnd;
  setList(utterances(el, 0, m.lang, m.author));
  show(list[Math.min(i, list.length - 1)]); emit();
}

export function pause() {
  if (listen.playing) { into = place() - (starts[i] ?? 0); mid = out.at() || mid; }
  token++;
  stopSound();
  listen.playing = false;
  waitingForVoice = false;
  persistMark();
  emit();
}

export function resume() {
  if (!listen.on) return;
  void play(i, mid);
}

// A tap on the text while the voice reads moves the voice there (Kindle and Speechify do this): the sentence that holds
// the tapped point, found through the text nodes each sentence already maps to. False when the tap is not in it.
// a tap on the page while the voice reads: the sentence under the finger
export function seekToXY(x: number, y: number): boolean {
  const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null; caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  const r = doc.caretRangeFromPoint?.(x, y), cp = r ? null : doc.caretPositionFromPoint?.(x, y);
  const node = r?.startContainer ?? cp?.offsetNode;
  return !!node && seekToPoint(node, r?.startOffset ?? cp?.offset ?? 0);
}

export function seekToPoint(node: Node, off: number): boolean {
  if (!listen.on || node.nodeType !== 3) return false;
  for (let k = 0; k < list.length; k++) {
    const hit = list[k].nodes.find(n => n.node === node); if (!hit) continue;
    const pos = hit.at + off;
    let j = k; while (j + 1 < list.length && list[j + 1].block === list[k].block && list[j + 1].start <= pos) j++;
    if (list[j].start > pos && j > 0) j--;
    void play(j);
    return true;
  }
  return false;
}

export function toggle() { if (listen.playing) pause(); else resume(); }
export function skipSeconds(delta: number) { if (listen.on && list.length) moveTo(skipBySeconds(list, i, voiceRate.get(), delta, (place() - (starts[i] ?? 0)) / voiceRate.get())); }
export function setVoice(id: string) { listen.voice = id; setStudioVoice(id); ahead.clear(); if (listen.playing && listen.engine === "neural") void play(i); else emit(); }
export function stop() {
  persistMark();
  waitingForVoice = false;
  token++;
  stopSound();
  ahead.clear();
  show(undefined);
  list = [];
  listen.on = false;
  listen.playing = false;
  listen.engine = "none";
  onEnd = null;
  emit();
}
