import "../core/i18n-reader";
import { kindOf } from "../core/kinds";
import { wakeVoice } from "../core/wake";
import { inTurn, stepBack } from "../core/step";
import { youtubeIdFromUrl } from "../core/yt-id";
import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo } from "preact/hooks";
import type { Head } from "../core/read";
import type { Selected } from "../ai/retrieve";
import { cachedHead as loadHead, cachedSection as loadSection, lastSpot } from "./bookcache";
import type { Section, Note, Anchor } from "../core/types";
import { addOp, allOps, bookOps, anchorsMap, resolver, position as readPosition, onOp, onAnchors } from "../core/ops";
import { foldMarks, COLORS, type Mark, type Color } from "../core/marks";
import { createMark, markWords, removeMark, setNote as saveMarkNote, MarkError } from "../core/marks-io";
import { Background } from "./lazy";
import { paintMarks, glyphsFor, markAt, canHighlight, type Glyph } from "./paint";
import { buildVocab, cleanTags, canon } from "../core/tags";
import { readDoc } from "../core/docs";
import { fraction } from "../core/progress";
import { covered, go, keep, markOpened, setProgress, mark, prefs, progress, use, toast, BASE } from "./state";
import { Icon, ICON } from "./icons";
import { imageUrl } from "./covers";
import { anchorFromRange } from "./anchors";
import { activeTocIndex } from "../core/chapter-scope";
import { t } from "../core/i18n";
import { ready } from "../core/sound";
import { ErrorScreen } from "./errors";

const ytIdOf = (url?: string) => (url ? youtubeIdFromUrl(url) : null);

type Spot = { section: number; block: number; part?: number }; // part: how far down the paragraph, kept on this device
type Panel = null | "contents" | "search" | "type" | "marks" | "ask";

function readUrl(): Partial<Spot> {
  const u = new URLSearchParams(location.search);
  return u.has("s") ? { section: +u.get("s")!, block: +(u.get("b") || 0) } : {};
}
const localPos = lastSpot;
// under the sticky bar, whose height is not the same on a phone: where a place is read from and landed on
const lineTop = () => (document.querySelector(".rbar")?.getBoundingClientRect().bottom ?? 70) + 12;
// the first block on the screen: under the bar, and not beside the screen in a page made larger than it
const firstSeen = (el: HTMLElement, top = lineTop() + 1) => [...el.querySelectorAll<HTMLElement>("[data-b]")].find(x => { const r = x.getBoundingClientRect(); return r.bottom > top && r.right > 30 && r.left < innerWidth - 30; });

// text of a block from an offset, without the note numbers
function plainText(el: Element | null | undefined, from = 0): string {
  if (!el) return "";
  let out = "", at = 0;
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
    const d = n.data, inRef = !!n.parentElement?.closest("a.nref");
    if (at + d.length > from && !inRef) out += d.slice(Math.max(0, from - at));
    at += d.length; if (out.length > 200) break;
  }
  return out;
}

export function Reader({ id }: { id: string }) {
  const [h, setH] = useState<Head | null>(null);
  const [sec, setSec] = useState<Section | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [curBlock, setCurBlock] = useState(0);
  const [missing, setMissing] = useState(false);
  const [broken, setBroken] = useState<string | null>(null);
  const [note, setNote] = useState<{ n: Note; x: number; y: number; below: boolean } | null>(null);
  const [back, setBack] = useState<Spot[]>([]);
  const [panel, setPanel] = useState<Panel>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [glyphs, setGlyphs] = useState<Glyph[]>([]);
  const [sel, setSel] = useState<{ a: Anchor; x: number; y: number } | null>(null);
  const [edit, setEdit] = useState<{ id: string; x: number; y: number; focusNote?: boolean } | null>(null);
  useEffect(() => { if (panel) setEdit(null); covered.set(!!panel && innerWidth < 960); return () => covered.set(false); }, [panel]);
  const [draft, setDraft] = useState<{ a: Anchor; x: number; y: number; sticky: boolean } | null>(null);
  const [askSel, setAskSel] = useState<Selected & { markId?: string } | null>(null);
  const [askPic, setAskPic] = useState<Blob | null>(null);
  const [Ask, setAsk] = useState<typeof import("./chat").AskPanel | null>(null);
  const [Video, setVideo] = useState<typeof import("./video-player").VideoPlayer | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);
  const [videoSeek, setVideoSeek] = useState<{ sec: number; seq: number } | null>(null);
  const [Pod, setPod] = useState<typeof import("./podcast-player") | null>(null);
  const [Lookup, setLookup] = useState<typeof import("./lookup").LookupPopover | null>(null);
  const [lookupReq, setLookupReq] = useState<{ mode: "define" | "translate"; text: string; context: string; a: Anchor } | null>(null);
  // the language this book is being read in, kept per book so it opens in it and the next chapter carries on
  const [trLang, setTrLang] = useState<string | null>(() => { try { return localStorage.getItem(`vic:trlang:${id}`); } catch { return null; } });
  const [trPct, setTrPct] = useState<number | null>(null);
  const trRun = useRef(0), trStop = useRef<AbortController | null>(null);
  const [trBlocks, setTrBlocks] = useState<string[] | null>(null);
  const [trBusy, setTrBusy] = useState(false);
  const [more, setMore] = useState<HTMLElement | null>(null); // the button its sheet of named tools hangs from
  // reading aloud: loaded on the first tap of Listen; it carries on into the next section by itself
  const [Listen, setListen] = useState<typeof import("./listen") | null>(null);
  // read along: the reader reads aloud and the app listens (loaded only when asked for)
  const [ReadAlong, setReadAlong] = useState<{ Bar: typeof import("./read-along-ui").ReadAlongBar; block: number } | null>(null);
  const listenNext = useRef(false);
  useEffect(() => { if (panel === "ask" && !Ask) import("./chat").then(m => setAsk(() => m.AskPanel)).catch(console.warn); }, [panel]);
  // contents, search, marks, text settings and what a selection or a mark opens: fetched in idle time once the book is
  // showing, or when first needed
  const [Panels, setPanels] = useState<typeof import("./reader-panels") | null>(null);
  const loadPanels = () => { if (!Panels) void import("./reader-panels").then(m => setPanels(() => m)).catch(console.warn); };
  useEffect(() => { if ((panel && panel !== "ask") || sel || edit || draft) loadPanels(); }, [panel, sel, edit, draft]);
  useEffect(() => { const h = (window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 1500)))(loadPanels); return () => (window.cancelIdleCallback ?? clearTimeout)(h as number); }, []);
  // a panel takes the reader's attention: a word's definition or a picture's tools left open floated over it
  useEffect(() => { if (panel) { setLookupReq(null); } }, [panel]);
  useEffect(() => { if (lookupReq && !Lookup) import("./lookup").then(m => setLookup(() => m.LookupPopover)).catch(console.warn); }, [lookupReq]);
  // the chapter close loads only for a chapter long enough to have one (it brings the answer renderer)
  const [Close, setClose] = useState<typeof import("./chapter-close").ChapterClose | null>(null);
  const prose = useRef<HTMLDivElement>(null);
  const target = useRef<{ block: number; part?: number; frag?: string; flash?: boolean } | null>(null);
  const hoverT = useRef<number>(0);

  // open: head first (small), then the section to show
  useEffect(() => {
    let live = true;
    markOpened(id);
    (async () => {
      const fromUrl = readUrl();
      const kept: Spot | null = localPos(id);
      // the page loaded again (an update, the browser) comes back to the line; a link goes to its paragraph
      const again = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "reload" && kept?.section === fromUrl.section && kept?.block === fromUrl.block;
      let s: Spot | null = fromUrl.section != null && !again ? fromUrl as Spot : kept;
      if (s) loadSection(id, s.section); // start reading the section while the head arrives
      const headP = loadHead(id).then(x => (mark("vic:head"), x));
      const readLog = () => Promise.all([bookOps(id).then(x => (mark("vic:ops"), x)), anchorsMap()]);
      // with the place known, the log is read after the text has had a frame to show (reading thousands of marks
      // is a long task that would otherwise hold the first paint back)
      const logP = s ? null : readLog();
      const hd = await headP;
      if (!live) return;
      if (!hd) { // a citation or a card may name a copy that has given way to a fresh one
        const now = resolver(await allOps()).bookOf({ v: { book: id } }); if (!live) return;
        if (now && now !== id) go(`/book/${now}`, true); else setMissing(true);
        return;
      }
      const show = (s: Spot) => { if (s.section >= hd.sectionInfo.length) s = { section: hd.meta.start, block: hd.meta.startBlock ?? 0 }; target.current = { block: s.block, part: s.part }; setH(hd); setSpot(s); };
      if (s) show(s); // the place is known: the text does not wait for the marks
      const [ops, anchors] = await (logP ?? new Promise<void>(r => requestAnimationFrame(() => setTimeout(r, 0))).then(readLog));
      if (!live) return;
      const res = resolver(ops, anchors);
      setMarks(foldMarks(ops, id, res)); mark("vic:fold");
      if (s) return;
      const p = readPosition(ops, id, res);
      show(p ? { section: p.section, block: p.block } : { section: hd.meta.start, block: hd.meta.startBlock ?? 0 });
    })().catch(e => { if (live) setBroken(String((e as Error)?.message ?? e)); });
    return () => { live = false; };
  }, [id]);

  useEffect(() => {
    if (!spot || (sec && sec.idx === spot.section)) return;
    let live = true;
    loadSection(id, spot.section).then(s => { mark("vic:sec"); if (live && s) setSec(s); });
    return () => { live = false; };
  }, [id, spot?.section]);

  const refreshMarks = useCallback(async () => { const ops = await bookOps(id); setMarks(foldMarks(ops, id, resolver(ops, await anchorsMap()))); }, [id]);
  useEffect(() => onAnchors(b => { if (b === id) refreshMarks(); }), [id]);
  useEffect(() => onOp(o => { if (o.k === "mark" || o.k === "hl" || o.k === "hl-" || o.k === "alias" || o.k === "card") refreshMarks(); }), [id]);
  const placeGlyphs = useCallback(() => { const el = prose.current; if (el && sec && !sec.fixed) setGlyphs(glyphsFor(el, marks, sec.idx)); }, [marks, sec]);
  useEffect(() => { const el = prose.current; if (!el) return; const ro = new ResizeObserver(() => placeGlyphs()); ro.observe(el); return () => ro.disconnect(); }, [placeGlyphs]);

  // a PDF reads as printed pages, or as text that fits the screen (the same blocks, so marks and places hold)
  const pdfPref = use(prefs).pdf ?? "page";
  const pdfMode = h?.meta.format === "pdf" ? pdfPref : null;
  const [Pdf, setPdf] = useState<typeof import("./pdfview") | null>(null); // loaded when a PDF is opened
  useEffect(() => { if (pdfMode) import("./pdfview").then(m => setPdf(() => m)).catch(console.warn); }, [!pdfMode]);
  const shown = useRef<{ sec: Section | null; mode: string | null }>({ sec: null, mode: null });
  const html = useMemo(() => !sec || pdfMode && !Pdf ? "" : pdfMode === "text" ? Pdf!.pdfTextHtml(sec.html) : sec.html, [sec, pdfMode, Pdf]);
  // the section's text, its PDF pages, its wide blocks (equations and tables scroll inside themselves instead of pushing
  // the page sideways) and its pictures
  const draw = (el: HTMLElement) => {
    el.innerHTML = html; drawPdf(el);
    for (const w of el.querySelectorAll("math, table, pre")) w.closest("[data-b]")?.classList.add("wide");
    for (const img of el.querySelectorAll<HTMLImageElement>("img[data-src]")) imageUrl(id, img.dataset.src!).then(u => { if (u) img.src = u; });
  };
  const pdfOff = useRef<(() => void) | null>(null);
  const drawPdf = (el: HTMLElement) => {
    pdfOff.current?.();
    el.classList.toggle("pdf", pdfMode === "page"); el.classList.toggle("pdftext", pdfMode === "text");
    pdfOff.current = pdfMode === "page" ? Pdf!.attachPdf(el, h!.meta.sha256, target.current?.block) : null;
  };
  useEffect(() => () => pdfOff.current?.(), []);

  // draw the section: html, images, highlights, then scroll to the target
  useLayoutEffect(() => {
    const el = prose.current; if (!el || !sec || !h || pdfMode && !Pdf) return;
    // switching a PDF between pages and text keeps the reader on the same block
    if (shown.current.sec?.idx === sec.idx && shown.current.mode !== pdfMode && !target.current) target.current = { block: currentBlock() };
    shown.current = { sec, mode: pdfMode };
    el.innerHTML = "";
    if (sec.fixed) {
      let off = () => {}, live = true;
      void import("./fixed-page").then(m => { if (live) off = m.drawFixed(el, sec, h.meta.title, id); }).catch(() => {});
      mark("vic:book");
      return () => { live = false; off(); };
    }
    draw(el);
    mark("vic:book");
    painted.current = false;
    const tg = target.current; target.current = null;
    if (tg) {
      const dest = (tg.frag && el.querySelector(`#${CSS.escape(`s${sec.idx}-${tg.frag}`)}`)) || (tg.block > 0 || tg.part || h.meta.vertical ? el.querySelector(`[data-b="${tg.block}"]`) : null);
      // land just under the sticky bar (103 px on a phone, not a fixed 70), and again once late layout settles
      // (the video player coming back above the transcript pushed a search hit 420 px down, under the Back pill)
      const land = () => { const r = (dest as HTMLElement).getBoundingClientRect(); if (h.meta.vertical) el.scrollLeft += r.right + 24 - innerWidth; else scrollBy(0, r.top + (tg.part ?? 0) * r.height - lineTop()); };
      if (dest) { (dest as HTMLElement).closest('[data-t="imgtext"]')?.classList.add("open"); land(); requestAnimationFrame(() => { land(); setTimeout(land, 250); }); if (tg.flash) { dest.classList.add("flash"); setTimeout(() => dest.classList.remove("flash"), 1600); } }
      else scrollTo(0, 0);
    }
  }, [sec, h, html]);

  useEffect(() => {
    const el = prose.current; if (!listenNext.current || !Listen || !el || !sec || !h) return;
    listenNext.current = false; Listen.player.continueIn(el, listenMeta(), listenEnd());
  }, [sec, html]);
  // leaving the book while it is read aloud: the voice reads on (listen-away.ts); coming back to it, the page takes it over
  const away = useRef<{ rest: number[]; meta: ReturnType<typeof listenMeta> } | null>(null);
  const awayHere = () => sessionStorage.getItem("vic:away") === id, awayMod = (f: (m: typeof import("./listen-away")) => void) => void import("./listen-away").then(f).catch(() => {});
  useEffect(() => () => { const a = away.current; if (Listen?.player.listen.on && a) awayMod(m => m.away(id, a.rest, a.meta)); }, [Listen]);
  useEffect(() => { if (awayHere()) void import("./listen").then(m => setListen(() => m)).catch(() => {}); }, []);
  useEffect(() => {
    const el = prose.current;
    if (!Listen || !el || !sec || !awayHere() || Listen.player.reading()?.section !== sec.idx) return;
    Listen.player.adoptIn(el, listenMeta(), listenEnd());
    awayMod(m => m.back());
  }, [Listen, sec, html]);
  // with search by meaning on this device, the open book is prepared for it in the background, this section first
  useEffect(() => { if (sec && localStorage.getItem("vicaria.models.wanted")?.includes('"search"')) import("../models/search").then(m => m.embedInBackground(id, sec.idx)).catch(() => {}); }, [id, sec?.idx]);

  // draw the marks over it (the text shows first; marks follow as soon as the log is read). CSS highlights are
  // redrawn in place; marks drawn as elements need the section's own html back first.
  const painted = useRef(false);
  useLayoutEffect(() => {
    const el = prose.current; if (!el || !sec || !h || sec.fixed) return;
    if (painted.current && !canHighlight()) {
      const y = scrollY; draw(el);
      scrollTo(0, y);
    }
    mark("vic:paint0"); paintMarks(el, marks, sec.idx); painted.current = true;
    mark("vic:marks");
    placeGlyphs();
  }, [sec, h, marks, html]);

  // remember where reading stopped
  useEffect(() => {
    const el = prose.current; if (!el || !sec) return;
    let timer = 0, lastSaved = "";
    const save = () => {
      if (!el.isConnected) return;
      const x = firstSeen(el), r = x?.getBoundingClientRect(), b = +(x?.dataset.b ?? 0);
      if (!x && sec.blocks.length > 1) return; // not drawn yet, or past the end: the place stays
      const part = r ? Math.min(1, Math.max(0, Math.round((lineTop() - r.top) / r.height * 1000) / 1000)) : 0;
      setCurBlock(prev => prev === b ? prev : b);
      const s = { section: sec.idx, block: b }; const key = JSON.stringify(s);
      keep("vic:pos:" + id, part ? { ...s, part } : s);
      // what is played counts its own progress (now-playing.tsx): here its words can only add to it
      if (h) { const f = fraction(h.sectionInfo.map(x => x.blocks), s.section, s.block); setProgress(id, ytIdOf(h.meta.sourceUrl) || h.meta.audioUrl ? Math.max(f, progress.get()[id] ?? 0) : f); }
      if (key === lastSaved) return;
      if (location.pathname.endsWith(`/book/${id}`)) history.replaceState(history.state, "", spotUrl(s));
      lastSaved = key; clearTimeout(timer); timer = window.setTimeout(() => addOp("pos", { book: id, ...s }), 2000);
    };
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(save); };
    let raf = 0;
    const moves = [window, el]; // a book written top to bottom, and a page made larger than the screen, move sideways
    for (const x of moves) x.addEventListener("scroll", onScroll, { passive: true });
    save();
    return () => { for (const x of moves) x.removeEventListener("scroll", onScroll); cancelAnimationFrame(raf); clearTimeout(timer); };
  }, [sec]);

  const spotUrl = (s: Spot) => `${BASE}/book/${id}?s=${s.section}&b=${s.block}`;
  // jumps (notes, links, search hits) are browser history entries, so the system Back gesture returns too
  const open = (s: Spot & { frag?: string; flash?: boolean }, remember = true) => inTurn(() => jump(s, remember));
  const jump = (s: Spot & { frag?: string; flash?: boolean }, remember = true, fromHistory = false) => {
    if (remember && spot && sec) {
      const here = { section: sec.idx, block: currentBlock() };
      setBack(b => [...b.slice(-20), here]);
      history.replaceState(history.state, "", spotUrl(here));
      history.pushState({ vicJump: true }, "", spotUrl(s));
    } else if (!fromHistory) history.replaceState(history.state, "", spotUrl(s));
    target.current = { block: s.block, frag: s.frag, flash: s.flash };
    setCurBlock(s.block);
    setNote(null); setPanel(null); setSel(null); setEdit(null); setDraft(null);
    if (sec && s.section === sec.idx) { setSec({ ...sec }); return; }
    setSpot({ section: s.section, block: s.block });
  };
  // the first block on screen; at the very top of the page it is always 0, so Listen reads from the beginning
  const currentBlock = () => { const el = prose.current; return el && scrollY + Math.abs(el.scrollLeft) >= 40 ? +(firstSeen(el)?.dataset.b ?? 0) : 0; };
  if (Panels) Panels.step.to = (x, remember) => { if (ytId) setShowTranscript(true); open({ section: x.section, block: x.block }, remember); };
  const goBack = () => { if (back.length) history.back(); };
  // A drawer, a look-up, a note, the card of a mark, and on a phone what is selected, takes one step in the history, so the system's Back closes it before it leaves the book.
  // Closed by its own button, it takes that step back itself, or the next Back would seem to do nothing.
  const over = !!(panel || lookupReq || edit || note || draft || sel && matchMedia("(pointer: coarse)").matches), wasOver = useRef(false);
  useEffect(() => {
    if (over === wasOver.current) return;
    wasOver.current = over;
    inTurn(() => {
      if (over && !history.state?.vicOverlay) {
        history.scrollRestoration = "manual"; // or closing would scroll back to where the drawer was opened
        history.pushState({ ...(history.state || {}), vicOverlay: true }, "", location.href);
      } else if (!over && history.state?.vicOverlay) {
        const at = location.href; stepBack(() => history.replaceState(history.state, "", at)); // the place read while the drawer was open is the place to keep
      }
    });
  }, [over]);
  useEffect(() => () => { history.scrollRestoration = "auto"; }, []); // the screen the reader leaves for keeps the browser's own way
  useEffect(() => {
    const pop = () => {
      if (!location.pathname.endsWith(`/book/${id}`)) return; // leaving the book: the router handles it
      if (wasOver.current) { clearSel(); setPanel(null); setLookupReq(null); setEdit(null); setNote(null); setDraft(null); return; }
      const u = readUrl();
      setBack(b => b.slice(0, -1));
      jump({ section: u.section ?? 0, block: u.block ?? 0, flash: true }, false, true);
    };
    addEventListener("popstate", pop); return () => removeEventListener("popstate", pop);
  });

  // clicks inside the text: note references, internal links, highlights
  const showNote = (a: HTMLElement) => {
    const n = h?.notes[a.dataset.note!]; if (!n) return false;
    const r = a.getBoundingClientRect();
    const below = r.top < innerHeight * 0.45;
    setNote({ n, x: Math.min(Math.max(12, r.left + r.width / 2), innerWidth - 12), y: below ? r.bottom + 8 : r.top - 8, below });
    mark("vic:note");
    return true;
  };
  const largePicture = (img: HTMLImageElement) => {
    const at = img.closest<HTMLElement>("figure, [data-b]"), said = at?.nextElementSibling?.matches('[data-t="imgtext"]') ? at.nextElementSibling : null; // the words in it, read by the AI
    const file = () => fetch(img.src).then(r => r.blob()).catch(() => null), block = +(img.closest<HTMLElement>("[data-b]")?.dataset.b ?? 0);
    void import("./picture").then(m => m.showPicture(img, img.closest("figure")?.querySelector("figcaption")?.textContent?.trim(), [
      { label: t("reader.ask"), name: t("reader.askPicture"), icon: ICON.ideas, run: () => void file().then(blob => { setAskSel({ section: sec?.idx ?? 0, block, text: img.alt ? `(picture: ${img.alt})` : "(picture)" }); setAskPic(blob); setPanel("ask"); }) },
      { label: t("reader.saveToClips"), icon: ICON.bookmark, run: () => void file().then(async blob => {
        if (!blob) return;
        await (await import("../wiser/clips")).saveTextClip({ text: img.alt || "", by: h?.meta.author || "", from: h?.meta.title || "", image: blob });
        toast(t("reader.savedToClips"));
      }) },
      ...(said ? [{ label: said.classList.contains("open") ? t("reader.hidePictureText") : t("reader.pictureText"), icon: ICON.text, run: () => { said.classList.toggle("open"); } }] : []),
    ])).catch(console.warn);
  };
  const onClick = (e: MouseEvent) => {
    const el = e.target as HTMLElement;
    const ref = el.closest<HTMLElement>("a.nref");
    if (ref) { e.preventDefault(); showNote(ref); return; }
    const link = el.closest<HTMLAnchorElement>("a[data-sec]");
    if (link) { e.preventDefault(); open({ section: +link.dataset.sec!, block: 0, frag: link.dataset.frag, flash: true }); return; }
    const img = el.closest<HTMLImageElement>("img");
    if (img && img.src && !img.closest("a")) { largePicture(img); return; }
    if (!getSelection()?.toString()) {
      const m = el.closest<HTMLElement>("mark.hl"), hit = m ? null : markAt(e.clientX, e.clientY);
      const r = m ? m.getBoundingClientRect() : hit ? [...hit.range.getClientRects()].find(b => e.clientY >= b.top - 1 && e.clientY <= b.bottom + 1) ?? hit.range.getBoundingClientRect() : null;
      const id = m?.dataset.h ?? hit?.m.id;
      if (id && r) { setEdit({ id, x: r.left + r.width / 2, y: r.bottom + 8 }); return; }
    }
    // while the voice reads, a tap on a sentence moves the voice there
    if (Listen?.player.listen.on && !getSelection()?.toString() && el.closest("[data-b]") && Listen.player.seekToXY(e.clientX, e.clientY)) return;
    if (!el.closest(".popover")) { setNote(null); setEdit(null); }
  };
  // highlights drawn as CSS highlights have no element to style, so the pointer hand is set from a hit test
  const moveT = useRef(0);
  const onMove = (e: MouseEvent) => {
    if (moveT.current || e.buttons) return;
    const { clientX: x, clientY: y } = e;
    moveT.current = requestAnimationFrame(() => { moveT.current = 0; const el = prose.current; if (el) el.style.cursor = markAt(x, y) ? "pointer" : ""; });
  };
  const onOver = (e: MouseEvent) => {
    if (!matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const ref = (e.target as HTMLElement).closest<HTMLElement>("a.nref");
    clearTimeout(hoverT.current);
    if (ref) hoverT.current = window.setTimeout(() => showNote(ref), 180);
  };
  // Typing a new tag takes the selection away from the text: the tools stay until the tag is made or a tap lands elsewhere
  const tagging = () => document.querySelector(".seltools .tagrow");
  const syncSelection = () => {
    if (tagging()) return;
    const s = getSelection();
    if (!s || s.isCollapsed || !sec || !prose.current?.contains(s.anchorNode)) { setSel(null); return; }
    const a = anchorFromRange(s.getRangeAt(0), sec.idx); if (!a) { setSel(null); return; }
    const r = s.getRangeAt(0).getBoundingClientRect();
    if (!r.width && !r.height) return;
    setSel({ a, x: r.left + r.width / 2, y: r.top - 8 });
  };
  const onUp = () => setTimeout(syncSelection, 10);

  // Horizontal touch swipe between chapters (disabled during text selection, open panels, or wide horizontal tables/math)
  const swipeRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => {
    if (e.touches.length !== 1 || panel || h?.meta.vertical) { swipeRef.current = null; return; }
    const tgt = e.target as HTMLElement | null;
    if (tgt?.closest(".wide, table, math, pre, a, button, input, textarea")) { swipeRef.current = null; return; }
    swipeRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
  };
  const onTouchEnd = (e: TouchEvent) => {
    onUp();
    const st = swipeRef.current;
    swipeRef.current = null;
    if (!st || panel || !e.changedTouches.length) return;
    if (getSelection()?.toString().trim()) return;
    const dx = e.changedTouches[0].clientX - st.x;
    const dy = e.changedTouches[0].clientY - st.y;
    const dt = Date.now() - st.t;
    if (dt > 600 || Math.abs(dx) < 72 || Math.abs(dx) < Math.abs(dy) * 2.2) return;
    if (dx < 0) {
      if (next) open({ section: next.idx, block: 0 }, false);
      else toast(t("reader.endOfBook", { k: kindOf(h?.meta ?? {}) }));
    } else {
      if (prev) open({ section: prev.idx, block: 0 }, false);
      else toast(t("reader.startOfBook", { k: kindOf(h?.meta ?? {}) }));
    }
  };

  // Android WebView & iOS WKWebView update text selections via selectionchange when users long-press or drag handles,
  // often without firing touchend on the article. Debouncing selectionchange keeps the dock smooth and reliable.
  useEffect(() => {
    let timer = 0;
    const timers = new Set<number>();
    const onSel = () => {
      clearTimeout(timer);
      timer = window.setTimeout(syncSelection, 140);
    };
    // Android shows its selection handles a moment after the finger lifts, and the WebView may fire neither
    // touchend on the article nor a final selectionchange: look again shortly after every pointer release.
    const onRelease = (e: Event) => {
      if (tagging() && !(e.target as Element).closest?.(".seltools")) setSel(null);
      for (const ms of [40, 360]) {
        const id = window.setTimeout(() => { timers.delete(id); syncSelection(); }, ms);
        timers.add(id);
      }
    };
    document.addEventListener("selectionchange", onSel);
    for (const ev of ["touchend", "pointerup", "mouseup"]) document.addEventListener(ev, onRelease, { passive: true });
    return () => {
      clearTimeout(timer);
      for (const id of timers) clearTimeout(id);
      document.removeEventListener("selectionchange", onSel);
      for (const ev of ["touchend", "pointerup", "mouseup"]) document.removeEventListener(ev, onRelease);
    };
  }, [sec]);

  // Translate this chapter, the paragraphs on screen first, showing each batch as it arrives and the progress meanwhile.
  const runTranslation = async (code: string, fromBlock: number, onDone?: () => void) => {
    if (!sec || !h) return;
    const my = ++trRun.current;
    trStop.current?.abort(); const stop = trStop.current = new AbortController();
    setTrBusy(true); setTrPct(0);
    try {
      const [{ TRANSLATE_LANGS, setTargetLang }, trMod] = await Promise.all([import("./lookup"), import("../ai/translate")]);
      setTargetLang(code);
      const langName = TRANSLATE_LANGS.find(l => l.code === code)?.name || code;
      const res = await trMod.translateSection(id, sec.idx, sec.blocks, code, langName, h.meta.title,
        (d, total) => { if (my === trRun.current) setTrPct(Math.round(100 * d / Math.max(1, total))); },
        { from: fromBlock, signal: stop.signal, onBlocks: b => { if (my === trRun.current) setTrBlocks(b); } });
      if (my !== trRun.current) return;
      setTrBlocks(res.blocks);
      if (res.missing?.length) toast(t("reader.translatedPartly"));
      onDone?.();
    } catch (e) {
      if (my === trRun.current && !stop.signal.aborted) toast((e as Error).message || t("lookup.transFailed"));
    } finally {
      if (my === trRun.current) { setTrBusy(false); setTrPct(null); }
    }
  };

  // A new chapter in a book read in another language: the cached translation at once, else translate it now.
  useEffect(() => {
    let alive = true;
    setTrBlocks(null);
    if (!sec || !trLang) return;
    let wait = 0;
    import("../ai/translate").then(m => m.getCachedTranslation(id, sec.idx, trLang, sec.blocks)).then(cached => {
      if (!alive) return;
      // a partly translated chapter shows what it has; the gaps are filled when the reader asks again (the menu), not on
      // every visit, so a provider that keeps failing is not paid again and again
      if (cached) setTrBlocks(cached.blocks);
      // only for a chapter the reader stays on: flipping through chapters must not pay for translating each one
      else wait = window.setTimeout(() => { if (alive) void runTranslation(trLang, 0); }, 2000);
    }).catch(() => {});
    return () => { alive = false; clearTimeout(wait); trRun.current++; trStop.current?.abort(); setTrBusy(false); setTrPct(null); };
  }, [id, sec?.idx]);

  // Apply or restore translated paragraph text in-place as a pure presentation layer (anchors & originals untouched).
  useEffect(() => {
    const el = prose.current;
    if (!el || !sec) return;
    const nodes = el.querySelectorAll<HTMLElement>("[data-b]");
    if (trBlocks && trLang) {
      nodes.forEach(n => {
        const bi = Number(n.dataset.b);
        if (bi >= 0 && bi < trBlocks.length && trBlocks[bi]) {
          if (n.dataset.origHtml === undefined) n.dataset.origHtml = n.innerHTML;
          n.textContent = trBlocks[bi];
        }
      });
    } else {
      nodes.forEach(n => {
        if (n.dataset.origHtml !== undefined) {
          n.innerHTML = n.dataset.origHtml;
          delete n.dataset.origHtml;
        }
      });
    }
  }, [trBlocks, trLang, sec]);

  // set when the voice was reading as the chapter changed language; the effect below starts it again on the new text
  const resumeListen = useRef<{ block: number; lang: string } | null>(null);
  useEffect(() => {
    const r = resumeListen.current, el = prose.current;
    if (!r || !Listen || !el || !sec || !h) return;
    resumeListen.current = null;
    void Listen.player.start(el, r.block, { ...listenMeta(), lang: r.lang }, listenEnd());
  }, [trBlocks, trLang]);
  const translateChapterTo = async (code: string | null) => {
    const wasListening = !!Listen?.player.listen.on && Listen.player.listen.playing;
    const resumeBlock = Listen?.player.listen.block ?? currentBlock();
    // the text under the voice is about to change language, so reading stops and starts again on the new text,
    // in the new language (or back in the book's own)
    const stopReading = () => {
      const was = wasListening && !!Listen?.player.listen.on;
      const block = Listen?.player.listen.block ?? resumeBlock;
      if (Listen?.player.listen.on) Listen.player.stop();
      return was ? block : null;
    };
    const after = (blk: number | null, lang: string) => { resumeListen.current = blk === null ? null : { block: blk, lang }; };
    try { if (code) localStorage.setItem(`vic:trlang:${id}`, code); else localStorage.removeItem(`vic:trlang:${id}`); } catch { /* private mode */ }
    if (!code) { trRun.current++; trStop.current?.abort(); setTrBusy(false); setTrPct(null); after(stopReading(), h?.meta.language || "en"); setTrLang(null); setTrBlocks(null); return; }
    if (!sec || !h) return;
    setTrLang(code);
    const blk = stopReading();
    const cached = await import("../ai/translate").then(m => m.getCachedTranslation(id, sec.idx, code, sec.blocks)).catch(() => null);
    if (cached && !cached.missing?.length) { setTrBlocks(cached.blocks); after(blk, code); return; }
    void runTranslation(code, currentBlock(), () => after(blk, code));
  };

  // Show Define only for individual words or 2-word terms (not full sentences or paragraphs).
  const isWordSel = (text: string) => {
    const clean = text.trim();
    if (!clean || clean.length > 32 || /[.!?;:\n]/.test(clean)) return false;
    return clean.split(/\s+/).length <= 2;
  };
  const lookUp = (a: Anchor) => setLookupReq({ mode: isWordSel(a.exact) ? "define" : "translate", text: a.exact, context: sec?.blocks[a.block] || a.exact, a });

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setNote(null); setPanel(null); setSel(null); setEdit(null); setDraft(null); }
      if ((e.target as HTMLElement).closest?.("input,textarea,select")) return;
      if (e.key === "/") { e.preventDefault(); setPanel("search"); }
    };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, []);

  const failed = (e: unknown) => toast(e instanceof MarkError ? e.message : t("reader.saveFailed"));
  const clearSel = () => { getSelection()?.removeAllRanges(); setSel(null); };
  // the color the reader used last, so a tag chip on the selection bar highlights in it
  const lastColor = (): Color => { try { const c = localStorage.getItem("vic:lastColor"); return (COLORS as readonly string[]).includes(c || "") ? c as Color : "yellow"; } catch { return "yellow"; } };
  const highlight = async (color: Color, tag?: string) => {
    if (!sel) return; const a = sel.a; clearSel();
    try { localStorage.setItem("vic:lastColor", color); } catch { /* private mode */ }
    await markWords(id, marks, a, { color, style: "fill" }, tag ? { tags: [tag] } : undefined).catch(failed);
  };
  const pointAt = (a: Anchor): Anchor => ({ section: a.section, block: a.block, offset: a.offset, endBlock: a.block, endOffset: a.offset, exact: a.exact.slice(0, 60), prefix: a.prefix, suffix: "" });
  // a named place: from a selection, or the top of the page from the ribbon button
  const bookmark = async (a: Anchor, x: number, y: number) => {
    const existing = marks.find(m => m.bookmark && !m.gone && m.at && m.at.section === a.section && m.at.block === a.block);
    if (existing) { setEdit({ id: existing.id, x, y }); return; }
    // named by its first words (note numbers left out); the chapter is shown next to it anyway
    const words = plainText(prose.current?.querySelector(`[data-b="${a.block}"]`), a.offset).replace(/\s+/g, " ").trim();
    const name = (words.length > 56 ? words.slice(0, 56).replace(/\s+\S*$/, "") + "…" : words) || chapterOf(a.section, a.block);
    // the sheet opens at once so the reader can name the bookmark and tag it
    try { const op = await createMark(id, { at: pointAt(a), bookmark: { name } }); toast(t("reader.bookmarked")); setEdit({ id: String((op.v as { id: string }).id), x, y }); } catch (e) { failed(e); }
  };
  const topAnchor = (): Anchor | null => {
    const x = prose.current && firstSeen(prose.current); if (!x || !sec) return null;
    const b = +x.dataset.b!, exact = (x.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60);
    return { section: sec.idx, block: b, offset: 0, endBlock: b, endOffset: 0, exact, prefix: "", suffix: "" };
  };
  // the last block on screen: questions use the book up to here (nothing the reader has not reached)
  const placeShown = () => {
    let last = topAnchor()?.block ?? 0;
    for (const x of prose.current?.querySelectorAll<HTMLElement>("[data-b]") ?? []) if (x.getBoundingClientRect().top < innerHeight) last = Math.max(last, +x.dataset.b!);
    return { section: sec?.idx ?? 0, block: last };
  };
  const editing = edit ? marks.find(m => m.id === edit.id) : undefined;
  // tags to offer: the ones used in this book first, then the usual areas
  // the reader's own tags, and Wiser's topics only once the reader has made them their own (the eight defaults,
  // never used, were noise in the most used sheet)
  const tagVocab = sel || edit ? buildVocab(marks.filter(m => !m.gone).map(m => m.tags), (readDoc("domains") as string[] | undefined) ?? []) : [];

  if (broken) return <ErrorScreen title={t("errors.bookTitle")} body={t("errors.bookBody")} problem={broken} reload />;
  if (missing) return <section class="page"><p>{t("reader.notHere")}</p><button class="btn" onClick={() => go("/")}>{t("reader.library")}</button></section>;
  const info = h?.sectionInfo;
  const linear = info ? info.filter(s => s.linear || s.idx === sec?.idx) : [];
  const pos = sec ? linear.findIndex(s => s.idx === sec.idx) : -1;
  const prev = pos > 0 ? linear[pos - 1] : null, next = pos >= 0 && pos < linear.length - 1 ? linear[pos + 1] : null;
  const chapterAt = (s: number, b = 0) => {
    if (h?.toc.length) {
      if (h.meta.format === "pdf") {
        const exact = h.toc.find(x => x.section === s);
        if (exact) return exact.title;
      }
      const idx = activeTocIndex(h.toc, s, b);
      if (idx >= 0) return h.toc[idx].title;
    }
    return info?.[s]?.title || "";
  };
  // the heading a place is under; without a block, the one on the screen
  const chapterOf = (s: number, b = sec && s === sec.idx ? curBlock : 0) => chapterAt(s, b);
  // the language of the text on screen: the target language while a translated chapter is shown
  const listenLang = () => (trBlocks && trLang ? trLang : h?.meta.language || "en");
  const wantsClose = !!sec && !!h && h.meta.format !== "pdf" && sec.blocks.join(" ").split(/\s+/).length >= 600;
  useEffect(() => { if (wantsClose && !Close) import("./chapter-close").then(m => setClose(() => m.ChapterClose)).catch(() => {}); }, [wantsClose]);
  const listenMeta = () => ({ bookId: id, section: sec?.idx ?? 0, title: h?.meta.title || "", author: h?.meta.author || "", chapter: sec ? chapterAt(sec.idx, curBlock) : "", lang: listenLang() });
  const listenEnd = () => { const nx = next; if (!nx) return null; return () => { listenNext.current = true; open({ section: nx.idx, block: 0 }, false); }; };
  away.current = { rest: linear.slice(pos + 1).map(s => s.idx), meta: listenMeta() };
  const startListen = async (aloud = false) => {
    wakeVoice(); clearSel(); // a selection's tools would hide the player
    // an episode or a video is its own sound: the button starts it (another one is playing, so its player is folded away)
    const own = ready.get(); if (own && !aloud) { own.act.play(); return; }
    if (ytId) setShowTranscript(true);
    const m = Listen ?? await import("./listen"); setListen(() => m);
    const el = prose.current; if (!el) return;
    const at = m.player.reading(); // another book's voice, or another chapter's, gives way to this page
    if (at?.bookId === id && at.section === sec?.idx) { m.player.toggle(); return; }
    void m.player.start(el, currentBlock(), listenMeta(), listenEnd());
  };
  const title = (s: { idx: number; title: string }) => h?.toc.find(x => x.section === s.idx)?.title || s.title || t("reader.part", { n: s.idx + 1 });
  const ytId = useMemo(() => ytIdOf(h?.meta.sourceUrl), [h?.meta.sourceUrl]);
  // a podcast episode plays its own audio; like a video, its transcript has a time on every paragraph
  const audioUrl = h?.meta.audioUrl;
  const timed = !!ytId || !!audioUrl;
  // a video saved without its words (YouTube refused this network, no captions yet): one tap tries again, and the
  // new copy with the transcript replaces it (the old one goes to the trash, where it can be restored)
  const watchOnly = !!ytId && !!sec && !/<p[^>]*\bid="[^"]*yt-\d+/.test(sec.html) && (h?.sectionInfo.length ?? 0) <= 1 && sec.blocks.join(" ").split(/\s+/).length < 300;
  const about = watchOnly && (sec!.html.split(/<hr[^>]*>/)[1] ?? "").replace(/<[^>]+>/g, "").trim().length > h!.meta.title.length + (h!.meta.author?.length ?? 0) + 40; // its description and chapters
  const [retrying, setRetrying] = useState(false);
  const retryTranscript = async () => {
    const url = h?.meta.sourceUrl; if (!url || retrying) return;
    setRetrying(true);
    try { await (await import("./video-import")).retryTranscript(url, id); } finally { setRetrying(false); }
  };
  useEffect(() => { if (ytId && h && sec && !watchOnly) void import("./video-import").then(m => m.healLanguage(h.meta)).catch(console.warn); }, [ytId, h, !sec]);
  useEffect(() => { if (ytId && !Video) import("./video-player").then(m => setVideo(() => m.VideoPlayer)).catch(() => {}); }, [ytId, Video]);
  useEffect(() => { if (audioUrl && !Pod) import("./podcast-player").then(m => setPod(() => m)).catch(() => {}); }, [audioUrl, Pod]);
  const seekVideo = useCallback((sec: number) => {
    // the reader keeps its place: a playing video stays pinned under the header, an episode's bar is there too
    setVideoSeek(prev => ({ sec: Math.max(0, Math.floor(sec)), seq: (prev?.seq ?? 0) + 1 }));
  }, []);
  // an episode with no transcript yet: the device writes one from the audio
  const podNeedsWords = !!audioUrl && !!sec && !/<p[^>]*\bid="[^"]*yt-\d+/.test(sec.html) && (h?.sectionInfo.length ?? 0) <= 1;
  // the times on its paragraphs, the one being said marked as it is said, and the player's line drawn from its words
  useEffect(() => {
    const el = prose.current; if (!timed || !el || !sec || !h) return;
    let off = () => {}, live = true;
    void import("./timed").then(m => { if (live) off = m.follow(el, { ytId, audioUrl, book: id, sections: h.sectionInfo.length }); }).catch(() => {});
    return () => { live = false; off(); };
  }, [timed, sec, html]);
  // while the page's own heading is on screen, the bar does not say it again
  const [said, setSaid] = useState("");
  useEffect(() => {
    const el = document.querySelector<HTMLElement>(".yt-zen-card h1, .prose :is(h1, h2)"), same = (a?: string | null) => (a ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    const it = !el || !h || !sec ? "" : same(el.textContent) === same(h.meta.title) ? "all" : same(el.textContent) === same(chapterAt(sec.idx, 0)) ? "chapter" : "";
    if (!it) { setSaid(""); return; }
    const io = new IntersectionObserver(e => setSaid(e.at(-1)!.isIntersecting ? it : ""), { rootMargin: "-50px 0px 0px" }); io.observe(el!);
    return () => io.disconnect();
  }, [sec, html, h]);
  const words = !ytId || showTranscript; // a video opens without its transcript: that is asked for
  const tool = (k: Exclude<Panel, null>, label: string, d: string) => <button class="icon wide" aria-label={label} aria-expanded={panel === k} onClick={() => setPanel(panel === k ? null : k)}><Icon d={d} /></button>;

  return (
    <div class={`reader ${h?.meta.vertical ? "vertical" : ""} ${timed ? "is-video" : ""} ${panel ? "panel-open" : ""}`} lang={h?.meta.language} dir={h?.meta.dir}>
      <Background textShown={!!sec} />
      <header class="rbar" dir="ltr">
        <a class="icon" href={BASE + "/"} aria-label={t("reader.library")} onClick={e => { e.preventDefault(); go("/"); }}><Icon d={ICON.back} /></a>
        <div class="rtitle" data-said={said} onClick={back.length ? goBack : undefined}><b>{h?.meta.title || ""}</b>{sec && (c => (c || back.length > 0) && <span>
          {back.length > 0 && <button type="button" class="rback"><Icon d={ICON.back} size={14} w={2.4} />{t("reader.back")}</button>}<span class="rwhere">{c}</span>
        </span>)((c => c === h?.meta.title ? "" : c)(chapterAt(sec.idx, curBlock)))}</div>
        {tool("contents", t("reader.contents"), ICON.contents)}
        {tool("search", t("reader.searchInBook", { k: kindOf(h?.meta ?? {}) }), ICON.search)}
        {tool("marks", t("reader.marks"), ICON.marks)}
        <button class="icon rlisten" aria-label={t("reader.listen")} onClick={() => void startListen()}><Icon d={ICON.listen} /></button>
        <button class="icon ask" aria-label={t("reader.askAbout", { k: kindOf(h?.meta ?? {}) })} aria-expanded={panel === "ask"} onClick={() => { setAskSel(null); setAskPic(null); setPanel(panel === "ask" ? null : "ask"); }}>{t("reader.ask")}</button>
        <button class="icon" aria-label={t("reader.more")} aria-haspopup="dialog" aria-expanded={!!more} onClick={e => { loadPanels(); setMore(e.currentTarget as HTMLElement); }}><Icon d={ICON.more} w={2.6} /></button>
      </header>
      {ytId && Video && h && (
        <Video
          bookId={id}
          videoId={ytId}
          title={h.meta.title}
          author={h.meta.author}
          seekTo={videoSeek}
        />
      )}
      {audioUrl && Pod && h && <Pod.Episode audioUrl={audioUrl} lengthSec={h.meta.audioSec} title={h.meta.title} author={h.meta.author} seekTo={videoSeek}
        sourceUrl={h.meta.sourceUrl} bookId={id} needsWords={podNeedsWords} />}
      {ytId && h && (
        <div class="yt-zen-card" dir="ltr">
          <h1>{h.meta.title}</h1>
          <p class="muted">{h.meta.author}</p>
          <div class="yt-acts">
            {watchOnly && <button type="button" class="btn ghost small" disabled={retrying} onClick={() => void retryTranscript()}>{t(retrying ? "video.gettingTranscript" : "video.getTranscript")}</button>}
            {(!watchOnly || about) && <button type="button" class="btn ghost small" aria-expanded={showTranscript} onClick={() => setShowTranscript(!showTranscript)}>{t(watchOnly ? "video.about" : "video.showTranscript")}</button>}
          </div>
        </div>
      )}
      <div class="pagewrap" hidden={!words}>
        <article class="prose" ref={prose} onClick={e => {
          if (timed) {
            const targetEl = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-yt-sec]");
            if (targetEl && !getSelection()?.toString().trim()) {
              const r = targetEl.getBoundingClientRect();
              // Clicking the subtle timestamp badge at the top-left of a transcript paragraph seeks the video
              if (e.clientY - r.top <= 24 && e.clientX - r.left <= 68) {
                seekVideo(Number(targetEl.dataset.ytSec || 0));
                return;
              }
            }
          }
          onClick(e as never);
        }} onMouseOver={onOver as never} onMouseMove={onMove as never} onMouseUp={onUp} onTouchStart={onTouchStart as never} onTouchEnd={onTouchEnd as never} onKeyUp={onUp} />
        <div class="margin" dir="ltr" role="region" aria-label={t("reader.notesMargin")}>
          {glyphs.map(g => {
            const sticky = g.marks.find(m => m.sticky);
            const loved = g.marks.some(m => m.loved), bm = g.marks.some(m => m.bookmark);
            const open = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setEdit({ id: (sticky || g.marks[0]).id, x: r.left, y: r.bottom + 6 }); };
            return sticky
              ? <button key={g.block} class={`stickycard ${sticky.sticky!.tint}`} style={{ top: g.top + "px", left: g.left + "px" }} onClick={open as never} aria-label={t("reader.stickyNote")}>{sticky.note}{g.marks.length > 1 && <small> +{g.marks.length - 1}</small>}</button>
              : <button key={g.block} class={`mg ${bm ? "bm" : ""} ${loved ? "loved" : ""}`} style={{ top: g.top + "px", left: g.left + "px" }} onClick={open as never} aria-label={t("reader.marksHere", { n: g.marks.length })}>{bm ? "" : g.marks.length > 1 ? g.marks.length : ""}</button>;
          })}
        </div>
      </div>
      {sec && h && Close && wantsClose && words && (
        <Close key={`${id}:${sec.idx}`} book={{ id, title: h.meta.title, author: h.meta.author, kind: kindOf(h.meta) }} section={sec.idx} chapter={title(sec)} chapterOf={chapterOf}
          onCite={cid => { const [s2, b2] = cid.split(".").map(Number); open({ section: s2, block: b2, flash: true }); }}
          onKeep={text => { const b0 = Math.max(0, sec.blocks.findIndex(x => x.trim())); const ex = (sec.blocks[b0] || "").replace(/\s+/g, " ").trim().slice(0, 60); return createMark(id, { at: { section: sec.idx, block: b0, offset: 0, endBlock: b0, endOffset: 0, exact: ex, prefix: "", suffix: "" } }, { note: text }); }} />
      )}
      {sec && words && (
        <nav class="chapnav" dir="ltr" aria-label={t("reader.contents")}>
          {prev ? <button class="btn ghost chapnav-prev" onClick={() => open({ section: prev.idx, block: 0 }, false)}><Icon d={ICON.back} size={18} /><span class="chapnav-lbl">{title(prev)}</span></button> : <span />}
          {next && <button class="btn chapnav-next" onClick={() => open({ section: next.idx, block: 0 }, false)}><span class="chapnav-lbl">{title(next)}</span><Icon d={ICON.next} size={18} /></button>}
        </nav>
      )}
      {ReadAlong && prose.current && <ReadAlong.Bar prose={prose.current} startBlock={ReadAlong.block} lang={listenLang()} author={h?.meta.author} onClose={() => setReadAlong(null)} />}
      {Listen && !ReadAlong && <Listen.ListenExtras lang={listenLang()} onReadAlong={async () => {
        const block = Listen.player.listen.on ? Listen.player.listen.block : currentBlock();
        Listen.player.stop();
        const m = await import("./read-along-ui"); setReadAlong({ Bar: m.ReadAlongBar, block });
      }} onSave={() => {
        if (!sec) return;
        const r = Listen.player.heardRange();
        let a = r ? anchorFromRange(r, sec.idx) : null;
        if (!a) {
          const b = Listen.player.listen.on ? Listen.player.listen.block : currentBlock();
          const raw = (sec.blocks[b] || "").replace(/\s+/g, " ").trim();
          if (raw) a = { section: sec.idx, block: b, offset: 0, endBlock: b, endOffset: raw.length, exact: raw.slice(0, 220), prefix: "", suffix: "" };
        }
        if (!a) return;
        void markWords(id, marks, a, { color: lastColor() }).then(() => toast(t("listen.saved")), failed);
      }} />}
      {note && <NotePopover {...note} book={id} onClose={() => setNote(null)} onGo={() => open({ section: note.n.section, block: note.n.block, frag: note.n.id.replace(/^s\d+-/, ""), flash: true })} />}
      {trBusy && <div class="trprogress" role="status" aria-live="polite">{t("reader.translating", { pct: trPct ?? 0 })}</div>}
      {more && Panels && h && <Panels.More from={more} k={kindOf(h.meta)} title={h.meta.title} lang={trLang} busy={trBusy ? trPct ?? 0 : null} transcript={ytId && !watchOnly ? showTranscript : undefined} onClose={() => setMore(null)}
        onPanel={setPanel} onTranslate={code => void translateChapterTo(code)} onBookmark={() => { const a = topAnchor(); if (a) void bookmark(a, innerWidth / 2, 80); }}
        onTranscript={() => setShowTranscript(!showTranscript)} onAloud={timed && sec && !watchOnly && !podNeedsWords ? () => void startListen(true) : undefined} />}
      {sel && !panel && Panels && <Panels.SelectionBar x={sel.x} y={sel.y} onColor={c => void highlight(c)} tags={tagVocab.filter(v => v.count > 0).slice(0, 12).map(v => v.tag)} onTag={tg => void highlight(lastColor(), canon(tg, tagVocab))}
        onUnderline={async () => { if (!sel) return; const a = sel.a; clearSel(); await markWords(id, marks, a, { color: "yellow", style: "underline" }).catch(failed); }}
        onLookUp={() => { lookUp(sel.a); clearSel(); }}
        onNote={() => { setDraft({ a: sel.a, x: sel.x, y: sel.y + 12, sticky: false }); clearSel(); }}
        onCopy={() => { navigator.clipboard?.writeText(sel.a.exact).then(() => toast(t("reader.copied")), failed); clearSel(); }}
        onShare={() => { const a = sel.a; clearSel(); void import("./share").then(s => s.openShare({ text: a.exact, author: h?.meta.author, source: h?.meta.title })).catch(console.warn); }}
        onAsk={() => { const a = sel.a; setAskPic(null); setAskSel({ ...a, text: a.exact }); clearSel(); setPanel("ask"); }} />}
      {lookupReq && Lookup && h && (
        <Lookup
          mode={lookupReq.mode}
          text={lookupReq.text}
          context={lookupReq.context} at={lookupReq.a.offset}
          bookTitle={h.meta.title}
          bookLang={h.meta.language}
          onAskAi={() => {
            const a = lookupReq.a;
            setAskPic(null);
            setAskSel({ ...a, text: a.exact });
            setLookupReq(null);
            setPanel("ask");
          }}
          onClose={() => setLookupReq(null)}
        />
      )}
      {draft && Panels && <Panels.NoteDraft x={draft.x} y={draft.y} sticky={draft.sticky} onClose={() => setDraft(null)}
        onSave={(text, sticky) => sticky ? createMark(id, { at: draft.a, sticky: { side: "r", tint: "yellow" } }, { note: text }) : markWords(id, marks, draft.a, {}, { note: text })} />}
      {edit && editing && Panels && <Panels.MarkSheet m={editing} x={edit.x} y={edit.y} focusNote={edit.focusNote} tags={tagVocab} bookTitle={h?.meta.title} bookAuthor={h?.meta.author}
        onAsk={editing.at?.exact ? () => {
          setAskSel({ ...editing.at!, text: editing.at!.exact, markId: editing.id });
          setAskPic(null);
          setEdit(null);
          setPanel("ask");
        } : undefined}
        onLookUp={editing.at?.exact ? () => { setEdit(null); lookUp(editing.at!); } : undefined}
        onSaveThought={editing.at?.exact ? (noteText) => {
          void import("../wiser/data").then(async ({ putThought }) => {
            const now = Date.now();
            await putThought({
              id: `hl-${editing.id}`,
              text: editing.at!.exact,
              ...(noteText ? { act: noteText } : {}),
              ...(h?.meta.author ? { by: h.meta.author } : {}),
              ...(h?.meta.title ? { from: h.meta.title } : {}),
              ...(editing.tags.length ? { tags: cleanTags(editing.tags), domain: editing.tags[0] } : {}),
              book: id,
              kind: "note",
              src: "mine",
              day: new Date(now).toISOString().slice(0, 10),
              made: now,
            });
            toast(t("wiser.nuggetSaved"));
          }).catch(console.warn);
        } : undefined}
        onClose={() => setEdit(null)} />}
      {panel && h && sec && (
        <div class="panel" dir="ltr" role="dialog" aria-labelledby="panel-name">
          <div class="ptop"><b id="panel-name">{{ contents: t("reader.contents"), search: t("reader.search"), type: t("reader.text"), marks: t("reader.marks"), ask: t("reader.ask") }[panel]}</b><button class="icon" aria-label={t("reader.close")} onClick={() => setPanel(null)}><Icon d={ICON.close} size={20} /></button></div>
          {Panels && panel === "contents" && <Panels.Contents h={h} current={sec.idx} currentBlock={curBlock} onPick={t => { if (ytId) setShowTranscript(true); open({ section: t.section, block: t.block }, false); }} />}
          {Panels && panel === "search" && <Panels.Search id={id} k={kindOf(h.meta)} title={h.meta.title} />}
          {Panels && panel === "type" && <Panels.TypePanel pdf={h.meta.format === "pdf"} />}
          {panel === "ask" && (Ask ? <Ask book={{ id, title: h.meta.title, author: h.meta.author, kind: kindOf(h.meta) }} sourceUrl={h.meta.sourceUrl} onSeekVideo={timed ? seekVideo : undefined} videoSection={timed ? sec?.idx : undefined} noTranscript={watchOnly} toc={h.toc} selection={askSel} picture={askPic} chapterOf={chapterOf} place={placeShown}
            onMarkRemoved={mid => { const m = marks.find(x => x.id === mid); if (m) void removeMark(m); }}
            onSaveMarkNote={(mid, note) => { const m = marks.find(x => x.id === mid); if (m) void saveMarkNote(m, m.note ? `${m.note}\n\n${note}` : note); }}
            onHighlightQuote={async (quote, note) => {
              if (!sec) return false;
              const needle = quote.replace(/\s+/g, " ").trim().toLowerCase();
              for (let b = 0; b < sec.blocks.length; b++) {
                const raw = sec.blocks[b] || "";
                const low = raw.toLowerCase();
                let off = low.indexOf(needle);
                let len = needle.length;
                if (off < 0) {
                  // Handle whitespace differences between chapter text and block text
                  const norm = raw.replace(/\s+/g, " ").toLowerCase();
                  const ni = norm.indexOf(needle);
                  if (ni >= 0) { off = Math.min(ni, Math.max(0, raw.length - 1)); len = Math.min(needle.length, raw.length - off); }
                }
                if (off >= 0) {
                  const exact = raw.slice(off, off + len);
                  const anchor = {
                    section: sec.idx,
                    block: b,
                    offset: off,
                    endBlock: b,
                    endOffset: off + exact.length,
                    exact,
                    prefix: raw.slice(Math.max(0, off - 40), off),
                    suffix: raw.slice(off + exact.length, off + exact.length + 40),
                  };
                  await createMark(id, { at: anchor, color: "yellow" }, note ? { note } : undefined);
                  open({ section: sec.idx, block: b, flash: true });
                  return true;
                }
              }
              return false;
            }}
            onCite={(s, b) => { if (ytId) setShowTranscript(true); open({ section: s, block: b, flash: true }); if (innerWidth < 700) setPanel(null); }} /> : <p class="muted">{t("reader.loading")}</p>)}
          {Panels && panel === "marks" && <Panels.MarksPanel book={id} marks={marks} chapterOf={(s, b) => (c => c === h.meta.title ? "" : c)(chapterOf(s, b))} onPick={m => { if (ytId) setShowTranscript(true); open({ section: m.at!.section, block: m.at!.block, flash: true }); }} onEdit={m => setEdit({ id: m.id, x: innerWidth / 2, y: 80 })} />}
        </div>
      )}
    </div>
  );
}

function NotePopover(p: { n: Note; x: number; y: number; below: boolean; book: string; onClose: () => void; onGo: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    el.querySelector(".nbody")!.innerHTML = p.n.html;
    for (const img of el.querySelectorAll<HTMLImageElement>("img[data-src]")) imageUrl(p.book, img.dataset.src!).then(u => { if (u) img.src = u; });
    const r = el.getBoundingClientRect();
    if (r.right > innerWidth - 8) el.style.left = `${innerWidth - 8 - r.width / 2}px`;
    if (r.left < 8) el.style.left = `${8 + r.width / 2}px`;
  }, [p.n, p.x, p.y]);
  return (
    <div ref={ref} class={`popover note ${p.below ? "below" : "above"}`} role="dialog" aria-label={t("reader.note", { label: p.n.label })} style={{ left: p.x + "px", top: p.y + "px" }}>
      <div class="nbody" />
      <div class="nfoot"><button class="link" onClick={p.onGo}>{t("reader.goToNote")}</button><button class="link" onClick={p.onClose}>{t("reader.close")}</button></div>
    </div>
  );
}
