import "../core/i18n-reader";
import { kindOf } from "../core/kinds";
import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo } from "preact/hooks";
import { pdfTextHtml } from "./pdftext";
import type { Head } from "../core/read";
import { cachedHead as loadHead, cachedSection as loadSection, lastSpot } from "./bookcache";
import type { Section, Note, Anchor } from "../core/types";
import { addOp, bookOps, anchorsMap, resolver, position as readPosition, onOp, onAnchors } from "../core/ops";
import { foldMarks, COLORS, type Mark, type Color } from "../core/marks";
import { createMark, removeMark, setNote as saveMarkNote, MarkError } from "../core/marks-io";
import { BgLayer, BgPicker } from "./background";
import { paintMarks, glyphsFor, markAt, canHighlight, type Glyph } from "./paint";
import { SelectionBar, MarkSheet, MarksPanel, NoteDraft } from "./marks-ui";
import { buildVocab, cleanTags, canon } from "../core/tags";
import { readDoc } from "../core/docs";
import { fraction } from "../core/progress";
import { go, books, markOpened, setProgress, mark, prefs, setPrefs, use, toast, BASE } from "./state";
import { imageUrl } from "./covers";
import { anchorFromRange } from "./anchors";
import { activeTocIndex } from "../core/chapter-scope";
import { t } from "../core/i18n";
import { ErrorScreen } from "./errors";

function ytIdOf(url?: string): string | null {
  if (!url) return null;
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
function fmtTs(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

type Spot = { section: number; block: number };
type Panel = null | "contents" | "search" | "type" | "marks" | "ask";

function readUrl(): Partial<Spot> {
  const u = new URLSearchParams(location.search);
  return u.has("s") ? { section: +u.get("s")!, block: +(u.get("b") || 0) } : {};
}
const localPos = lastSpot;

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
  useEffect(() => { if (panel) setEdit(null); }, [panel]);
  const [draft, setDraft] = useState<{ a: Anchor; x: number; y: number; sticky: boolean } | null>(null);
  const [askSel, setAskSel] = useState<{ section: number; block: number; text: string; markId?: string } | null>(null);
  const [pic, setPic] = useState<{ img: HTMLImageElement; block: number; x: number; y: number } | null>(null);
  const [askPic, setAskPic] = useState<Blob | null>(null);
  const [Ask, setAsk] = useState<typeof import("./chat").AskPanel | null>(null);
  const [Video, setVideo] = useState<typeof import("./video-player").VideoPlayer | null>(null);
  const [videoOpen, setVideoOpen] = useState(true);
  const [showTranscript, setShowTranscript] = useState(false);
  const [videoSeek, setVideoSeek] = useState<{ sec: number; seq: number } | null>(null);
  const [Lookup, setLookup] = useState<typeof import("./lookup").LookupPopover | null>(null);
  const [lookupReq, setLookupReq] = useState<{ mode: "define" | "translate"; text: string; context: string; a: Anchor } | null>(null);
  // the language this book is being read in, kept per book so it opens in it and the next chapter carries on
  const [trLang, setTrLang] = useState<string | null>(() => { try { return localStorage.getItem(`vic:trlang:${id}`); } catch { return null; } });
  const [trPct, setTrPct] = useState<number | null>(null);
  const trRun = useRef(0), trStop = useRef<AbortController | null>(null);
  const [trBlocks, setTrBlocks] = useState<string[] | null>(null);
  const [trBusy, setTrBusy] = useState(false);
  const [trMenu, setTrMenu] = useState(false);
  const [askReturn, setAskReturn] = useState(false);
  // reading aloud: loaded on the first tap of Listen; it carries on into the next section by itself
  const [Listen, setListen] = useState<typeof import("./listen") | null>(null);
  // read along: the reader reads aloud and the app listens (loaded only when asked for)
  const [ReadAlong, setReadAlong] = useState<{ Bar: typeof import("./read-along-ui").ReadAlongBar; block: number } | null>(null);
  const listenNext = useRef(false);
  useEffect(() => { if (panel === "ask" && !Ask) import("./chat").then(m => setAsk(() => m.AskPanel)); }, [panel]);
  // a panel takes the reader's attention: a word's definition or a picture's tools left open floated over it
  useEffect(() => { if (panel) { setLookupReq(null); setPic(null); if (panel === "ask") setAskReturn(false); } }, [panel]);
  useEffect(() => { if (lookupReq && !Lookup) import("./lookup").then(m => setLookup(() => m.LookupPopover)); }, [lookupReq]);
  // the chapter close loads only for a chapter long enough to have one (it brings the answer renderer)
  const [Close, setClose] = useState<typeof import("./chapter-close").ChapterClose | null>(null);
  const prose = useRef<HTMLDivElement>(null);
  const target = useRef<{ block: number; frag?: string; flash?: boolean } | null>(null);
  const hoverT = useRef<number>(0);

  // open: head first (small), then the section to show
  useEffect(() => {
    let live = true;
    markOpened(id);
    (async () => {
      const fromUrl = readUrl();
      let s: Spot | null = fromUrl.section != null ? fromUrl as Spot : localPos(id);
      if (s) loadSection(id, s.section); // start reading the section while the head arrives
      const headP = loadHead(id).then(x => (mark("vic:head"), x));
      const readLog = () => Promise.all([bookOps(id).then(x => (mark("vic:ops"), x)), anchorsMap()]);
      // with the place known, the log is read after the text has had a frame to show (reading thousands of marks
      // is a long task that would otherwise hold the first paint back)
      const logP = s ? null : readLog();
      const hd = await headP;
      if (!live) return;
      if (!hd) { setMissing(true); return; }
      const show = (s: Spot) => { if (s.section >= hd.sectionInfo.length) s = { section: hd.meta.start, block: hd.meta.startBlock ?? 0 }; target.current = { block: s.block }; setH(hd); setSpot(s); };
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
  const shown = useRef<{ sec: Section | null; mode: string | null }>({ sec: null, mode: null });
  const html = useMemo(() => !sec ? "" : pdfMode === "text" ? pdfTextHtml(sec.html) : sec.html, [sec, pdfMode]);
  // a PDF's pages are drawn by PDF.js, loaded the first time a PDF is opened
  const pdfOff = useRef<(() => void) | null>(null);
  const drawPdf = (el: HTMLElement) => {
    pdfOff.current?.(); pdfOff.current = null;
    el.classList.toggle("pdf", pdfMode === "page"); el.classList.toggle("pdftext", pdfMode === "text");
    if (pdfMode !== "page" || !h) return;
    const sha = h.meta.sha256; let off: (() => void) | null = null, gone = false;
    pdfOff.current = () => { gone = true; off?.(); };
    import("./pdfview").then(m => { if (!gone) off = m.attachPdf(el, sha); });
  };
  useEffect(() => () => pdfOff.current?.(), []);

  // draw the section: html, images, highlights, then scroll to the target
  useLayoutEffect(() => {
    const el = prose.current; if (!el || !sec || !h) return;
    // switching a PDF between pages and text keeps the reader on the same block
    if (shown.current.sec?.idx === sec.idx && shown.current.mode !== pdfMode && !target.current) target.current = { block: currentBlock() };
    shown.current = { sec, mode: pdfMode };
    el.innerHTML = "";
    if (sec.fixed) {
      const fr = document.createElement("iframe");
      fr.setAttribute("sandbox", "allow-same-origin");
      fr.title = h.meta.title; fr.className = "fixed-page";
      const paths = [...new Set([...sec.html.matchAll(/vic-res:([^"')\s]+)/g)].map(m => m[1]))];
      Promise.all(paths.map(p => imageUrl(id, p).then(u => [p, u] as const))).then(pairs => {
        let html = sec.html; for (const [p, u] of pairs) if (u) html = html.split(`vic-res:${p}`).join(u);
        fr.srcdoc = html;
      });
      const wrap = document.createElement("div"); wrap.className = "fixed-wrap"; wrap.append(fr); el.append(wrap);
      const fit = () => { const w = el.clientWidth, s = Math.min(w / sec.fixed!.w, (innerHeight - 120) / sec.fixed!.h); fr.style.width = sec.fixed!.w + "px"; fr.style.height = sec.fixed!.h + "px"; fr.style.transform = `scale(${s})`; wrap.style.height = sec.fixed!.h * s + "px"; wrap.style.width = sec.fixed!.w * s + "px"; };
      fit(); addEventListener("resize", fit);
      mark("vic:book");
      return () => removeEventListener("resize", fit);
    }
    // switching a PDF between pages and text keeps the reader on the same block
    el.innerHTML = html; drawPdf(el);
    // wide equations and tables scroll inside their own block instead of pushing the page sideways
    for (const w of el.querySelectorAll("math, table, pre")) w.closest("[data-b]")?.classList.add("wide");
    mark("vic:book");
    for (const img of el.querySelectorAll<HTMLImageElement>("img[data-src]")) imageUrl(id, img.dataset.src!).then(u => { if (u) img.src = u; });
    painted.current = false;
    const tg = target.current; target.current = null;
    if (tg) {
      const dest = (tg.frag && el.querySelector(`#${CSS.escape(`s${sec.idx}-${tg.frag}`)}`)) || (tg.block > 0 ? el.querySelector(`[data-b="${tg.block}"]`) : null);
      if (dest) { (dest as HTMLElement).scrollIntoView({ block: "start" }); scrollBy(0, -70); if (tg.flash) { dest.classList.add("flash"); setTimeout(() => dest.classList.remove("flash"), 1600); } }
      else scrollTo(0, 0);
    }
  }, [sec, h, html]);

  useEffect(() => {
    const el = prose.current; if (!listenNext.current || !Listen || !el || !sec || !h) return;
    listenNext.current = false; Listen.player.continueIn(el, listenMeta(), listenEnd);
  }, [sec, html]);
  useEffect(() => () => { Listen?.player.stop(); }, [Listen]);
  // with search by meaning on this device, the open book is prepared for it in the background, this section first
  useEffect(() => { if (sec && localStorage.getItem("vicaria.models.wanted")?.includes('"search"')) import("../models/search").then(m => m.embedInBackground(id, sec.idx)).catch(() => {}); }, [id, sec?.idx]);

  // draw the marks over it (the text shows first; marks follow as soon as the log is read). CSS highlights are
  // redrawn in place; marks drawn as elements need the section's own html back first.
  const painted = useRef(false);
  useLayoutEffect(() => {
    const el = prose.current; if (!el || !sec || !h || sec.fixed) return;
    if (painted.current && !canHighlight()) {
      const y = scrollY; el.innerHTML = html; drawPdf(el);
      for (const w of el.querySelectorAll("math, table, pre")) w.closest("[data-b]")?.classList.add("wide");
      for (const img of el.querySelectorAll<HTMLImageElement>("img[data-src]")) imageUrl(id, img.dataset.src!).then(u => { if (u) img.src = u; });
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
      const blocks = el.querySelectorAll<HTMLElement>("[data-b]");
      let b = 0;
      for (const x of blocks) { if (x.getBoundingClientRect().bottom > 80) { b = +x.dataset.b!; break; } }
      setCurBlock(prev => prev === b ? prev : b);
      const s = { section: sec.idx, block: b }; const key = JSON.stringify(s);
      localStorage.setItem("vic:pos:" + id, key);
      if (h) setProgress(id, fraction(h.sectionInfo.map(x => x.blocks), s.section, s.block));
      if (key !== lastSaved && location.pathname.endsWith(`/book/${id}`)) history.replaceState(history.state, "", `${BASE}/book/${id}?s=${s.section}&b=${s.block}`);
      if (key !== lastSaved) { lastSaved = key; clearTimeout(timer); timer = window.setTimeout(() => addOp("pos", { book: id, ...s }), 2000); }
    };
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(save); };
    let raf = 0;
    addEventListener("scroll", onScroll, { passive: true });
    save();
    return () => { removeEventListener("scroll", onScroll); clearTimeout(timer); };
  }, [sec]);

  const spotUrl = (s: Spot) => `${BASE}/book/${id}?s=${s.section}&b=${s.block}`;
  // jumps (notes, links, search hits) are browser history entries, so the system Back gesture returns too
  const open = (s: Spot & { frag?: string; flash?: boolean }, remember = true, fromHistory = false) => {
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
  const currentBlock = () => { const el = prose.current; if (!el || scrollY < 40) return 0; for (const x of el.querySelectorAll<HTMLElement>("[data-b]")) if (x.getBoundingClientRect().bottom > 80) return +x.dataset.b!; return 0; };
  const goBack = () => { if (back.length) history.back(); };
  // Push a lightweight history entry when a reader drawer opens so hardware/browser Back closes the drawer first
  const panelRef = useRef<Panel>(null);
  useEffect(() => {
    const prevP = panelRef.current;
    panelRef.current = panel;
    if (panel && !prevP && !history.state?.vicOverlay) {
      history.pushState({ ...(history.state || {}), vicOverlay: true }, "", location.href);
    } else if (!panel && prevP && history.state?.vicOverlay) {
      history.replaceState({ ...(history.state || {}), vicOverlay: false }, "", location.href);
    }
  }, [panel]);
  useEffect(() => {
    const pop = () => {
      if (!location.pathname.endsWith(`/book/${id}`)) return; // leaving the book: the router handles it
      if (panelRef.current) { setPanel(null); return; }
      const u = readUrl();
      setBack(b => b.slice(0, -1));
      open({ section: u.section ?? 0, block: u.block ?? 0, flash: true }, false, true);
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
  const onClick = (e: MouseEvent) => {
    const el = e.target as HTMLElement;
    setPic(null);
    const ref = el.closest<HTMLElement>("a.nref");
    if (ref) { e.preventDefault(); showNote(ref); return; }
    const link = el.closest<HTMLAnchorElement>("a[data-sec]");
    if (link) { e.preventDefault(); open({ section: +link.dataset.sec!, block: 0, frag: link.dataset.frag, flash: true }); return; }
    const img = el.closest<HTMLImageElement>("img");
    if (img && img.src && !img.closest("a")) { const r = img.getBoundingClientRect(); const b = img.closest<HTMLElement>("[data-b]"); setPic({ img, block: b ? +b.dataset.b! : 0, x: r.left + r.width / 2, y: Math.min(innerHeight - 60, Math.max(60, r.top + r.height / 2)) }); return; }
    if (!getSelection()?.toString()) {
      const m = el.closest<HTMLElement>("mark.hl"), hit = m ? null : markAt(e.clientX, e.clientY);
      const r = m ? m.getBoundingClientRect() : hit ? [...hit.range.getClientRects()].find(b => e.clientY >= b.top - 1 && e.clientY <= b.bottom + 1) ?? hit.range.getBoundingClientRect() : null;
      const id = m?.dataset.h ?? hit?.m.id;
      if (id && r) { setEdit({ id, x: r.left + r.width / 2, y: r.bottom + 8 }); return; }
    }
    // while the voice reads, a tap on a sentence moves the voice there
    if (Listen?.player.listen.on && !getSelection()?.toString() && el.closest("[data-b]")) {
      const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null; caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
      const r = doc.caretRangeFromPoint?.(e.clientX, e.clientY), cp = r ? null : doc.caretPositionFromPoint?.(e.clientX, e.clientY);
      const node = r?.startContainer ?? cp?.offsetNode, off = r?.startOffset ?? cp?.offset ?? 0;
      if (node && Listen.player.seekToPoint(node, off)) return;
    }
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
  const syncSelection = () => {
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
    const onRelease = () => {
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
    setTrMenu(false);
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
    await createMark(id, { at: a, color }, tag ? { tags: [tag] } : undefined).catch(failed);
  };
  const pointAt = (a: Anchor): Anchor => ({ section: a.section, block: a.block, offset: a.offset, endBlock: a.block, endOffset: a.offset, exact: a.exact.slice(0, 60), prefix: a.prefix, suffix: "" });
  // a named place: from a selection, or the top of the page from the ribbon button
  const bookmark = async (a: Anchor, x: number, y: number) => {
    const existing = marks.find(m => m.bookmark && !m.gone && m.at && m.at.section === a.section && m.at.block === a.block);
    if (existing) { setEdit({ id: existing.id, x, y }); return; }
    // named by its first words (note numbers left out); the chapter is shown next to it anyway
    const words = plainText(prose.current?.querySelector(`[data-b="${a.block}"]`), a.offset).replace(/\s+/g, " ").trim();
    const name = (words.length > 56 ? words.slice(0, 56).replace(/\s+\S*$/, "") + "…" : words) || chapterOf(a.section);
    // the sheet opens at once so the reader can name the bookmark and tag it
    try { const op = await createMark(id, { at: pointAt(a), bookmark: { name } }); toast(t("reader.bookmarked")); setEdit({ id: String((op.v as { id: string }).id), x, y }); } catch (e) { failed(e); }
  };
  const topAnchor = (): Anchor | null => {
    const el = prose.current; if (!el || !sec) return null;
    for (const x of el.querySelectorAll<HTMLElement>("[data-b]")) if (x.getBoundingClientRect().bottom > 80) { const txt = (x.textContent || "").replace(/\s+/g, " ").trim(); return { section: sec.idx, block: +x.dataset.b!, offset: 0, endBlock: +x.dataset.b!, endOffset: 0, exact: txt.slice(0, 60), prefix: "", suffix: "" }; }
    return null;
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
  const chapterOf = (s: number) => chapterAt(s, sec && s === sec.idx ? curBlock : 0);
  // the language of the text on screen: the target language while a translated chapter is shown
  const listenLang = () => (trBlocks && trLang ? trLang : h?.meta.language || "en");
  const wantsClose = !!sec && !!h && h.meta.format !== "pdf" && sec.blocks.join(" ").split(/\s+/).length >= 600;
  useEffect(() => { if (wantsClose && !Close) import("./chapter-close").then(m => setClose(() => m.ChapterClose)).catch(() => {}); }, [wantsClose]);
  const listenMeta = () => ({ bookId: id, section: sec?.idx ?? 0, title: h?.meta.title || "", author: h?.meta.author || "", chapter: sec ? chapterAt(sec.idx, curBlock) : "", lang: listenLang() });
  const listenEnd = () => { const nx = next; if (!nx) return null; return () => { listenNext.current = true; open({ section: nx.idx, block: 0 }, false); }; };
  const startListen = async () => {
    if (ytId && !showTranscript) setShowTranscript(true);
    const m = Listen ?? await import("./listen"); setListen(() => m);
    const el = prose.current; if (!el) return;
    if (m.player.listen.on) {
      if (m.player.listen.playing) m.player.pause();
      else m.player.resume();
      return;
    }
    void m.player.start(el, currentBlock(), listenMeta(), listenEnd());
  };
  const title = (s: { idx: number; title: string }) => h?.toc.find(x => x.section === s.idx)?.title || s.title || t("reader.part", { n: s.idx + 1 });
  const ytId = useMemo(() => ytIdOf(h?.meta.sourceUrl), [h?.meta.sourceUrl]);
  const videoHeadings = useMemo(() => {
    if (!ytId || !sec?.html) return [] as string[];
    const out: string[] = [];
    const re = /<h[23][^>]*>([\s\S]*?)<\/h[23]>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(sec.html)) !== null) {
      const txt = m[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      if (txt && !out.includes(txt)) out.push(txt);
      if (out.length >= 12) break;
    }
    return out;
  }, [ytId, sec?.html]);
  useEffect(() => { if (ytId && !Video) import("./video-player").then(m => setVideo(() => m.VideoPlayer)).catch(() => {}); }, [ytId, Video]);
  const seekVideo = useCallback((sec: number) => {
    setVideoOpen(true);
    setVideoSeek(prev => ({ sec: Math.max(0, Math.floor(sec)), seq: (prev?.seq ?? 0) + 1 }));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);
  // Tag YouTube transcript paragraphs (id="s0-yt-125") with a subtle non-text data-ts label (never read aloud by TTS)
  useEffect(() => {
    const el = prose.current;
    if (!ytId || !el || !sec) return;
    for (const b of el.querySelectorAll<HTMLElement>("[data-b][id*='-yt-']")) {
      const m = b.id.match(/-yt-(\d+)$/);
      if (m) {
        b.dataset.ytSec = m[1];
        b.dataset.ytTs = fmtTs(+m[1]);
      }
    }
  }, [ytId, sec, html]);

  return (
    <div class={`reader ${h?.meta.vertical ? "vertical" : ""} ${ytId ? "is-video" : ""} ${panel ? "panel-open" : ""}`} lang={h?.meta.language} dir={h?.meta.dir}>
      <BgLayer textShown={!!sec} />
      <header class="rbar" dir="ltr">
        <a class="icon" href={BASE + "/"} aria-label={t("reader.library")} onClick={e => { e.preventDefault(); go("/"); }}><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M11 4L6 9l5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg></a>
        <div class="rtitle"><b>{h?.meta.title || ""}</b>{sec && <span>{chapterAt(sec.idx, curBlock)}</span>}</div>
        {ytId && <button class={`icon ${videoOpen ? "on" : ""}`} aria-label={t("video.togglePlayer")} title={t("video.togglePlayer")} onClick={() => setVideoOpen(v => !v)}><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M5 4l9 5-9 5z" fill="currentColor" /></svg></button>}
        <button class="icon" aria-label={t("reader.contents")} onClick={() => setPanel(panel === "contents" ? null : "contents")}><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 5h12M3 9h12M3 13h8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg></button>
        <button class="icon" aria-label={t("reader.searchInBook", { k: kindOf(h?.meta ?? {}) })} onClick={() => setPanel(panel === "search" ? null : "search")}><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="8" cy="8" r="4.8" fill="none" stroke="currentColor" stroke-width="1.6" /><path d="M11.6 11.6L15 15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg></button>
        <button class="icon" aria-label={t("reader.bookmarkPage")} onClick={e => { const a = topAnchor(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); if (a) bookmark(a, r.left, r.bottom + 8); }}><svg width="16" height="18" viewBox="0 0 16 18" aria-hidden="true"><path d="M3 1.5h10v15l-5-3.6-5 3.6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" /></svg></button>
        <button class="icon" aria-label={t("reader.marks")} onClick={() => setPanel(panel === "marks" ? null : "marks")}><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M12.5 3.2l2.3 2.3-8.3 8.3-3 .7.7-3z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" /></svg></button>
        <button class="icon" aria-label={t("reader.listen")} onClick={startListen}><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 7h3l4-3.5v11L6 11H3z" fill="currentColor" /><path d="M12.5 6.2a4 4 0 0 1 0 5.6M14.6 4.1a7 7 0 0 1 0 9.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg></button>
        <button class={`icon trbtn ${trLang ? "on" : ""}`} aria-label={trLang ? `${t("reader.showOriginal")} (${trLang.toUpperCase()})` : t("reader.translateChapter")} aria-expanded={trMenu} title={t("reader.translateChapter")} onClick={() => setTrMenu(!trMenu)}>
          {trBusy ? `${trPct ?? 0}%` : trLang ? trLang.toUpperCase() : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 8l6 6"/><path d="M4 14l6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="M22 22l-5-10-5 10"/><path d="M14 18h6"/></svg>}
        </button>
        <button class="icon ask" aria-label={t("reader.askAbout", { k: kindOf(h?.meta ?? {}) })} onClick={() => { setAskSel(null); setAskPic(null); setPanel(panel === "ask" ? null : "ask"); }}>{t("reader.ask")}</button>
        <button class="icon" aria-label={t("reader.textSettings")} onClick={() => setPanel(panel === "type" ? null : "type")}>Aa</button>
      </header>
      {ytId && Video && h && (
        <Video
          videoId={ytId}
          title={h.meta.title}
          author={h.meta.author}
          open={videoOpen}
          onToggle={() => setVideoOpen(v => !v)}
          seekTo={videoSeek}
          onAsk={() => { setAskSel(null); setAskPic(null); setPanel("ask"); }}
          showTranscript={showTranscript}
          onToggleTranscript={() => setShowTranscript(v => !v)}
        />
      )}
      {ytId && h && !showTranscript && (
        <div class="yt-zen-card" dir="ltr">
          <h1>{h.meta.title}</h1>
          <p class="muted">{h.meta.author}</p>
        </div>
      )}
      <div class="pagewrap" hidden={!!ytId && !showTranscript}>
        <article class="prose" ref={prose} onClick={e => {
          if (ytId) {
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
      {sec && h && Close && wantsClose && (
        <Close key={`${id}:${sec.idx}`} book={{ id, title: h.meta.title, author: h.meta.author, kind: kindOf(h.meta) }} section={sec.idx} chapter={title(sec)} chapterOf={chapterOf}
          onCite={cid => { const [s2, b2] = cid.split(".").map(Number); open({ section: s2, block: b2, flash: true }); }}
          onKeep={text => { const b0 = Math.max(0, sec.blocks.findIndex(x => x.trim())); const ex = (sec.blocks[b0] || "").replace(/\s+/g, " ").trim().slice(0, 60); return createMark(id, { at: { section: sec.idx, block: b0, offset: 0, endBlock: b0, endOffset: 0, exact: ex, prefix: "", suffix: "" } }, { note: text }); }} />
      )}
      {sec && (
        <nav class="chapnav" dir="ltr" aria-label={t("reader.contents")}>
          {prev ? <button class="btn ghost chapnav-prev" onClick={() => open({ section: prev.idx, block: 0 }, false)}><span class="chapnav-ico" aria-hidden="true">←</span><span class="chapnav-lbl">{title(prev)}</span></button> : <span />}
          {next && <button class="btn chapnav-next" onClick={() => open({ section: next.idx, block: 0 }, false)}><span class="chapnav-lbl">{title(next)}</span><span class="chapnav-ico" aria-hidden="true">→</span></button>}
        </nav>
      )}
      {ReadAlong && prose.current && <ReadAlong.Bar prose={prose.current} startBlock={ReadAlong.block} lang={listenLang()} author={h?.meta.author} onClose={() => setReadAlong(null)} />}
      {Listen && !ReadAlong && <Listen.ListenBar lang={listenLang()} onReadAlong={async () => {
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
        void createMark(id, { at: a, color: lastColor() }).then(() => toast(t("listen.saved")), failed);
      }} />}
      {(back.length > 0 || askReturn) && (
        <div class="backchips" dir="ltr">
          {back.length > 0 && <button class="backchip" onClick={() => { setAskReturn(false); goBack(); }}>← {t("reader.back")}</button>}
          {askReturn && !panel && <button class="backchip" onClick={() => { setAskReturn(false); setPanel("ask"); }}>← {t("reader.ask")}</button>}
        </div>
      )}
      {note && <NotePopover {...note} book={id} onClose={() => setNote(null)} onGo={() => open({ section: note.n.section, block: note.n.block, frag: note.n.id.replace(/^s\d+-/, ""), flash: true })} />}
      {trBusy && <div class="trprogress" role="status" aria-live="polite">{t("reader.translating", { pct: trPct ?? 0 })}</div>}
      {trMenu && (
        <div class="popover trmenu" dir="ltr" role="menu" aria-label={t("reader.translateChapter")}>
          <div class="row" style="justify-content:space-between;margin-bottom:6px">
            <b class="small">{t("reader.translateChapter")}</b>
            <button type="button" class="icon" aria-label={t("reader.close")} onClick={() => setTrMenu(false)}>×</button>
          </div>
          <div class="trgrid">
            <button type="button" class={`chip small ${!trLang ? "on" : ""}`} onClick={() => void translateChapterTo(null)}>{t("reader.originalLang")}</button>
            {([["es", "Español"], ["en", "English"], ["fr", "Français"], ["de", "Deutsch"], ["pt", "Português"], ["it", "Italiano"], ["ja", "日本語"], ["zh", "中文"], ["ko", "한국어"], ["ar", "العربية"]] as const).map(([code, label]) => (
              <button key={code} type="button" class={`chip small ${trLang === code ? "on" : ""}`} onClick={() => void translateChapterTo(code)}>{label}</button>
            ))}
          </div>
        </div>
      )}
      {sel && !panel && <SelectionBar x={sel.x} y={sel.y} onColor={c => void highlight(c)} tags={tagVocab.filter(v => v.count > 0).slice(0, 12).map(v => v.tag)} onTag={tg => void highlight(lastColor(), canon(tg, tagVocab))}
        onUnderline={async () => { if (!sel) return; const a = sel.a; clearSel(); await createMark(id, { at: a, color: "yellow", style: "underline" }).catch(failed); }}
        onLookUp={() => { if (!sel) return; const a = sel.a; const ctx = sec?.blocks[a.block] || a.exact; clearSel(); setLookupReq({ mode: isWordSel(a.exact) ? "define" : "translate", text: a.exact, context: ctx, a }); }}
        onNote={() => { setDraft({ a: sel.a, x: sel.x, y: sel.y + 12, sticky: false }); clearSel(); }}
        onCopy={() => { navigator.clipboard?.writeText(sel.a.exact); clearSel(); toast(t("reader.copied")); }}
        onShare={() => { const a = sel.a; clearSel(); void import("./share").then(s => s.openShare({ text: a.exact, author: h?.meta.author, source: h?.meta.title })); }}
        onAsk={() => { const a = sel.a; setAskPic(null); setAskSel({ section: a.section, block: a.block, text: a.exact }); clearSel(); setPanel("ask"); }} />}
      {lookupReq && Lookup && h && (
        <Lookup
          mode={lookupReq.mode}
          text={lookupReq.text}
          context={lookupReq.context}
          bookTitle={h.meta.title}
          bookLang={h.meta.language}
          onAskAi={() => {
            const a = lookupReq.a;
            setAskPic(null);
            setAskSel({ section: a.section, block: a.block, text: a.exact });
            setLookupReq(null);
            setPanel("ask");
          }}
          onClose={() => setLookupReq(null)}
        />
      )}
      {pic && <div class="popover seltools" dir="ltr" role="toolbar" aria-label={t("reader.picture")} style={{ left: pic.x + "px", top: pic.y + "px" }}>
        <button onClick={async () => { const blob = await (await fetch(pic.img.src)).blob().catch(() => null); setAskSel({ section: sec?.idx ?? 0, block: pic.block, text: pic.img.alt ? `(picture: ${pic.img.alt})` : "(picture)" }); setAskPic(blob); setPic(null); setPanel("ask"); }}>{t("reader.askPicture")}</button>
        <button onClick={async () => {
          const blob = await (await fetch(pic.img.src)).blob().catch(() => null);
          setPic(null);
          if (!blob) return;
          const { saveTextClip } = await import("../wiser/clips");
          await saveTextClip({ text: pic.img.alt || "", by: h?.meta.author || "", from: h?.meta.title || "", image: blob });
          toast(t("reader.savedToClips"));
        }}>{t("reader.saveToClips")}</button>
        <button class="icon" aria-label={t("reader.close")} onClick={() => setPic(null)}>×</button>
      </div>}
      {draft && <NoteDraft x={draft.x} y={draft.y} sticky={draft.sticky} onClose={() => setDraft(null)}
        onSave={(text, sticky) => createMark(id, sticky ? { at: draft.a, sticky: { side: "r", tint: "yellow" } } : { at: draft.a }, { note: text })} />}
      {edit && editing && <MarkSheet m={editing} x={edit.x} y={edit.y} focusNote={edit.focusNote} tags={tagVocab} bookTitle={h?.meta.title} bookAuthor={h?.meta.author}
        onAsk={editing.at?.exact ? () => {
          setAskSel({ section: editing.at!.section, block: editing.at!.block, text: editing.at!.exact, markId: editing.id });
          setAskPic(null);
          setEdit(null);
          setPanel("ask");
        } : undefined}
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
          });
        } : undefined}
        onClose={() => setEdit(null)} />}
      {panel && h && sec && (
        <div class="panel" dir="ltr" role="dialog" aria-label={panel}>
          <div class="ptop"><b>{{ contents: t("reader.contents"), search: t("reader.search"), type: t("reader.text"), marks: t("reader.marks"), ask: t("reader.ask") }[panel]}</b><button class="icon" aria-label={t("reader.close")} onClick={() => setPanel(null)}>×</button></div>
          {panel === "contents" && <Contents h={h} current={sec.idx} currentBlock={curBlock} onPick={t => { if (ytId) setShowTranscript(true); open({ section: t.section, block: t.block }, false); }} />}
          {panel === "search" && <Search id={id} k={kindOf(h.meta)} onPick={x => { if (ytId) setShowTranscript(true); open({ section: x.section, block: x.block, flash: true }); }} />}
          {panel === "type" && <TypePanel pdf={h.meta.format === "pdf"} />}
          {panel === "ask" && (Ask ? <Ask book={{ id, title: h.meta.title, author: h.meta.author, kind: kindOf(h.meta) }} sourceUrl={h.meta.sourceUrl} onSeekVideo={ytId ? seekVideo : undefined} videoHeadings={videoHeadings} toc={h.toc} selection={askSel} picture={askPic} chapterOf={chapterOf} place={placeShown}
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
            onCite={(s, b) => { if (ytId) setShowTranscript(true); open({ section: s, block: b, flash: true }); if (innerWidth < 700) { setAskReturn(true); setPanel(null); } }} /> : <p class="muted">{t("reader.loading")}</p>)}
          {panel === "marks" && <MarksPanel book={id} marks={marks} chapterOf={chapterOf} onPick={m => { if (ytId) setShowTranscript(true); open({ section: m.at!.section, block: m.at!.block, flash: true }); }} onEdit={m => setEdit({ id: m.id, x: innerWidth / 2, y: 80 })} />}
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

function Contents(p: { h: Head; current: number; currentBlock: number; onPick: (t: { section: number; block: number }) => void }) {
  const ref = useRef<HTMLUListElement>(null);
  const [fixed, setFixed] = useState<Head["toc"] | null>(() => {
    const all = (readDoc("tocfix") ?? {}) as Record<string, Head["toc"]>;
    const list = all[p.h.meta.id];
    return Array.isArray(list) && list.length > 0 ? list : null;
  });
  const [repairing, setRepairing] = useState(false);
  useEffect(() => { ref.current?.querySelector(".on")?.scrollIntoView({ block: "center" }); }, []);
  const rawToc = p.h.toc.length ? p.h.toc : p.h.sectionInfo.map(s => ({ title: s.title || t("reader.part", { n: s.idx + 1 }), section: s.idx, block: 0, depth: 0 }));
  const toc = fixed && fixed.length ? fixed : rawToc;
  const activeIdx = activeTocIndex(toc, p.current, p.currentBlock);

  async function repair() {
    if (repairing) return;
    setRepairing(true);
    try {
      const [{ repairTocWithAi, saveTocFix }, { section: readSec }] = await Promise.all([
        import("../ai/toc-repair"),
        import("../core/read"),
      ]);
      const secs = (await Promise.all(p.h.sectionInfo.map(s => readSec(p.h.meta.id, s.idx)))).filter((x): x is Section => !!x);
      const next = await repairTocWithAi(p.h.meta, secs);
      if (next.length >= 2) {
        await saveTocFix(p.h.meta.id, next);
        setFixed(next);
        toast(t("reader.tocRepaired", { n: next.length }));
      } else {
        toast(t("reader.tocRepairEmpty"));
      }
    } catch {
      toast(t("reader.tocRepairNeedAi"));
    } finally {
      setRepairing(false);
    }
  }

  async function reset() {
    const { clearTocFix } = await import("../ai/toc-repair");
    await clearTocFix(p.h.meta.id);
    setFixed(null);
  }

  return (
    <div class="toc-wrap">
      <div class="row" style="padding:0 14px 8px;gap:8px;justify-content:flex-end">
        {fixed && <button type="button" class="link small" onClick={reset}>{t("reader.tocReset")}</button>}
        <button type="button" class="chip small" disabled={repairing} onClick={repair}>
          {repairing ? t("reader.tocRepairing") : t("reader.tocRepair")}
        </button>
      </div>
      <ul class="toc" ref={ref}>{toc.map((e, i) => <li key={i} style={{ paddingLeft: e.depth * 14 + "px" }} class={i === activeIdx ? "on" : ""}><button class="link" onClick={() => p.onPick(e)}>{e.title}</button></li>)}</ul>
    </div>
  );
}

type Hit = { section: number; block: number; before: string; match: string; after: string; title: string };
function Search(p: { id: string; k: string; onPick: (h: Hit) => void }) {
  const k = p.k;
  const [q, setQ] = useState(sessionStorage.getItem("vic:q:" + p.id) || "");
  const [hits, setHits] = useState<Hit[] | null>(null);
  useEffect(() => {
    sessionStorage.setItem("vic:q:" + p.id, q);
    if (q.trim().length < 2) { setHits(null); return; }
    let live = true; const timer = setTimeout(() => books.call("search", [p.id, q]).then(r => { if (live) setHits(r); }), 120);
    return () => { live = false; clearTimeout(timer); };
  }, [q]);
  return (
    <div class="search">
      <input type="search" autoFocus placeholder={t("reader.searchInBook", { k })} aria-label={t("reader.searchInBook", { k })} value={q} onInput={e => setQ((e.target as HTMLInputElement).value)} />
      {hits && <p class="muted">{hits.length >= 200 ? t("reader.resultsMany") : t("reader.results", { n: hits.length })}</p>}
      <ul class="hits">{hits?.map((h, i) => <li key={i}><button class="link" onClick={() => p.onPick(h)}><small>{h.title}</small><span>…{h.before}<mark>{h.match}</mark>{h.after}…</span></button></li>)}</ul>
    </div>
  );
}

function TypePanel(q: { pdf: boolean }) {
  const p = use(prefs);
  return (
    <div class="type">
      {q.pdf && <div class="seg" role="radiogroup" aria-label={t("reader.pdfPages")}>{(["page", "text"] as const).map(m => <button key={m} role="radio" aria-checked={(p.pdf ?? "page") === m} class={`chip ${(p.pdf ?? "page") === m ? "on" : ""}`} onClick={() => setPrefs({ pdf: m })}>{m === "page" ? t("reader.pdfAsPrinted") : t("reader.pdfText")}</button>)}</div>}
      <div class="seg">{(["auto", "light", "sepia", "dark"] as const).map(th => <button key={th} class={`chip ${p.theme === th ? "on" : ""}`} onClick={() => setPrefs({ theme: th })}>{{ auto: t("reader.auto"), light: t("reader.light"), sepia: t("reader.sepia"), dark: t("reader.dark") }[th]}</button>)}</div>
      <div class="seg">{(["serif", "sans"] as const).map(f => <button key={f} class={`chip ${p.font === f ? "on" : ""}`} onClick={() => setPrefs({ font: f })}>{f === "serif" ? "Literata" : "Atkinson"}</button>)}</div>
      <label>{t("reader.size")} <span class="row"><button class="chip" onClick={() => setPrefs({ size: Math.max(13, p.size - 1) })}><span aria-hidden="true">A−</span><span class="sr">{t("reader.smaller")}</span></button><span>{p.size}</span><button class="chip" onClick={() => setPrefs({ size: Math.min(34, p.size + 1) })}><span aria-hidden="true">A+</span><span class="sr">{t("reader.larger")}</span></button></span></label>
      <label>{t("reader.lineSpacing")} <span class="row"><input type="range" min="1.2" max="2.2" step="0.1" value={p.leading} onInput={e => setPrefs({ leading: +(e.target as HTMLInputElement).value })} /><output class="val">{p.leading.toFixed(1)}</output></span></label>
      <label>{t("reader.width")} <span class="row"><input type="range" min="26" max="56" step="1" value={p.width} onInput={e => setPrefs({ width: +(e.target as HTMLInputElement).value })} /><output class="val">{p.width}</output></span></label>
      <label class="check"><input type="checkbox" checked={p.justify} onChange={e => setPrefs({ justify: (e.target as HTMLInputElement).checked })} /> {t("reader.justify")}</label>
      <h3 class="sub">{t("reader.background")}</h3>
      <BgPicker />
    </div>
  );
}
