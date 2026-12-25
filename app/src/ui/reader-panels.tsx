// The reader's on-demand panels (contents, search in the book, text settings): loaded when first opened, or when the
// reader is idle after a book opens, so opening a book does not wait for them.
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Head } from "../core/read";
import type { Section } from "../core/types";
import { readDoc } from "../core/docs";
import { activeTocIndex } from "../core/chapter-scope";
import { books, prefs, route, setPrefs, store, toast, use } from "./state";
import { placesOf } from "../core/find";
import { t } from "../core/i18n";
import { BgPicker } from "./bg-picker";
import { colour } from "../core/highlights";
import { Icon, ICON } from "./icons";
import { focusOnce, Row, Sheet } from "./sheet";

const LANGS = [["es", "Español"], ["en", "English"], ["fr", "Français"], ["de", "Deutsch"], ["pt", "Português"], ["it", "Italiano"], ["ja", "日本語"], ["zh", "中文"], ["ko", "한국어"], ["ar", "العربية"]] as const;

// Every tool of the open page by its name, behind the bar's "more". A wide bar already shows the first three.
export function More(p: {
  from: HTMLElement; k: string; title: string; lang: string | null; busy: number | null; transcript?: boolean;
  onClose(): void; onPanel(x: "contents" | "search" | "marks" | "type"): void; onBookmark(): void; onTranslate(code: string | null): void; onTranscript(): void; onAloud?(): void;
}) {
  const [langs, setLangs] = useState(false), wide = innerWidth >= 720;
  const now = p.busy !== null ? `${p.busy}%` : LANGS.find(l => l[0] === p.lang)?.[1] ?? p.lang ?? undefined;
  return (
    <Sheet title={langs ? t("reader.translateChapter") : p.title} from={p.from} onClose={p.onClose}>{close => langs
      ? <div role="radiogroup" aria-label={t("reader.translateChapter")}>{([[null, t("reader.originalLang")], ...LANGS] as const).map(([code, name]) => (
        <button key={name} type="button" class="sh-row" role="radio" aria-checked={p.lang === code} lang={code ?? undefined} onClick={() => close(() => p.onTranslate(code))}><span class="sh-label">{name}</span>{p.lang === code && <Icon d={ICON.check} />}</button>))}</div>
      : <>
        {!wide && <>
          <Row icon={ICON.contents} label={t("reader.contents")} onClick={() => close(() => p.onPanel("contents"))} />
          <Row icon={ICON.search} label={t("reader.searchInBook", { k: p.k })} onClick={() => close(() => p.onPanel("search"))} />
          <Row icon={ICON.marks} label={t("reader.marks")} onClick={() => close(() => p.onPanel("marks"))} />
        </>}
        <Row icon={ICON.bookmark} label={t("reader.bookmarkPage")} onClick={() => close(p.onBookmark)} />
        {p.transcript !== undefined && <Row icon={ICON.captions} label={t("video.showTranscript")} on={p.transcript} onClick={() => close(p.onTranscript)} />}
        {p.onAloud && <Row icon={ICON.voice} label={t("reader.readAloud")} onClick={() => close(p.onAloud)} />}
        <Row icon={ICON.translate} label={t("reader.translateChapter")} value={now} onClick={() => setLangs(true)} />
        <Row icon={ICON.text} label={t("reader.textSettings")} onClick={() => close(() => p.onPanel("type"))} />
      </>}</Sheet>
  );
}

export function Contents(p: { h: Head; current: number; currentBlock: number; onPick: (t: { section: number; block: number }) => void }) {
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
      <ul class="toc" ref={ref}>{toc.map((e, i) => <li key={i} style={{ paddingLeft: e.depth * 14 + "px" }} class={i === activeIdx ? "on" : ""}><button class="link" onClick={() => p.onPick(e)}>{e.title}</button></li>)}</ul>
      <div class="row" style="padding:18px 0;gap:14px">
        {fixed && <button type="button" class="link small" onClick={reset}>{t("reader.tocReset")}</button>}
        <button type="button" class="chip small" disabled={repairing} onClick={repair}>
          {repairing ? t("reader.tocRepairing") : t("reader.tocRepair")}
        </button>
      </div>
    </div>
  );
}

type Hit = { section: number; block: number; nth: number; before: string; match: string; after: string; title: string };
// Search in the whole item, as a PDF reader does it: every occurrence counted, by chapter, and once one is chosen a small
// bar goes on to the next, across chapters. The reader hands its own way of opening a place over (`step.to`), fresh at every
// draw, because the bar outlives the panel it was opened from.
export const step: { to: (h: Hit, remember?: boolean) => void } = { to: () => {} };
const found = store<{ id: string; q: string; hits: Hit[]; i: number } | null>(null);
const again = () => dispatchEvent(new KeyboardEvent("keydown", { key: "/" })); // the reader's own key for this panel
export function Search(p: { id: string; k: string; title: string }) {
  const k = p.k, all = useRef<HTMLUListElement>(null);
  const [q, setQ] = useState(sessionStorage.getItem("vic:q:" + p.id) || "");
  const [hits, setHits] = useState<Hit[] | null>(null), [shown, setShown] = useState(200);
  useEffect(() => {
    sessionStorage.setItem("vic:q:" + p.id, q);
    if (q.trim().length < 2) { setHits(null); return; }
    let live = true; const timer = setTimeout(() => books.call("search", [p.id, q]).then(r => { if (live) { setHits(r); setShown(200); } }), 120);
    return () => { live = false; clearTimeout(timer); };
  }, [q]);
  useEffect(() => {
    const last = all.current?.lastElementChild; if (!last || !hits || shown >= hits.length) return;
    const o = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) setShown(shown + 200); }); o.observe(last); return () => o.disconnect();
  }, [hits, shown]);
  const pick = (i: number) => { found.set({ id: p.id, q: q.trim(), hits: hits!, i }); step.to(hits![i]); };
  const per = new Map<string, number>(); for (const h of hits ?? []) { const c = h.section + h.title; per.set(c, (per.get(c) ?? 0) + 1); }
  return (
    <div class="search">
      <input type="search" ref={focusOnce} placeholder={t("reader.searchInBook", { k })} aria-label={t("reader.searchInBook", { k })} value={q} onInput={e => setQ((e.target as HTMLInputElement).value)} onKeyDown={e => { if (e.key === "Enter" && hits?.length) pick(0); }} />
      {hits && <p class="muted" role="status">{t("reader.results", { n: hits.length })}</p>}
      <ul class="hits" ref={all}>{hits?.slice(0, shown).map((h, i) => { const c = h.section + h.title, b = i ? hits[i - 1] : null; return <li key={i}>
        {h.title !== p.title && (!b || b.section + b.title !== c) && <small class="hits-in"><span>{h.title}</span><b>{per.get(c)}</b></small>}
        <button class="link" onClick={() => pick(i)}><span>{h.before}<mark>{h.match}</mark>{h.after}</span></button></li>; })}</ul>
    </div>
  );
}

// the words themselves, marked in the page once it shows them, and brought into view inside a long paragraph
let looking = 0;
function show(f: { q: string; hits: Hit[]; i: number } | null) {
  const my = ++looking, h = f?.hits[f.i], until = performance.now() + 4000; colour("find-hit", []); if (!h || !f) return;
  const seek = (still: number) => {
    if (my !== looking || performance.now() > until) return;
    const el = location.search.includes(`s=${h.section}&b=`) && !document.querySelector(".panel") ? document.querySelector(`.prose [data-b="${h.block}"]`) : null, at = el && placesOf(el.textContent!, f.q)[h.nth];
    if (!at || still < 12) { requestAnimationFrame(() => seek(at ? still + 1 : 0)); return; } // the page has settled
    const r = document.createRange(), w = document.createTreeWalker(el!, NodeFilter.SHOW_TEXT); let n = 0, begun = false;
    for (let x = w.nextNode() as Text | null; x; x = w.nextNode() as Text | null) {
      const len = x.data.length;
      if (!begun && at.at < n + len) { r.setStart(x, at.at - n); begun = true; }
      if (begun && at.end <= n + len) { r.setEnd(x, at.end - n); break; }
      n += len;
    }
    colour("find-hit", [r], 3);
    const b = r.getBoundingClientRect(), top = 90, floor = (document.querySelector(".finder")?.getBoundingClientRect().top ?? innerHeight) - 20;
    if (b.height && (b.top < top || b.bottom > floor)) scrollBy({ top: b.top - innerHeight * 0.35, behavior: "instant" });
  };
  seek(0);
}
found.sub(show);

function Finder() {
  const f = use(found), at = use(route); if (!f || !at.startsWith(`/book/${f.id}`)) return null;
  const go = (d: number) => { const i = (f.i + d + f.hits.length) % f.hits.length; found.set({ ...f, i }); step.to(f.hits[i], false); };
  return (
    <div class="finder" role="group" dir="ltr" aria-label={t("reader.search")}>
      <button type="button" class="icon" aria-label={t("reader.hitBefore")} onClick={() => go(-1)}><Icon d={ICON.back} size={20} /></button>
      <button type="button" class="finder-at" onClick={again}><b>{f.q}</b><span role="status">{t("reader.hitOf", { i: f.i + 1, n: f.hits.length })}</span></button>
      <button type="button" class="icon" aria-label={t("reader.hitNext")} onClick={() => go(1)}><Icon d={ICON.next} size={20} /></button>
      <button type="button" class="icon" aria-label={t("reader.close")} onClick={() => found.set(null)}><Icon d={ICON.close} size={18} /></button>
    </div>
  );
}
const bar = document.createElement("div"); document.body.append(bar); render(<Finder />, bar);
// the keys of every reader and browser. The browser's own search sees one chapter only
addEventListener("keydown", (e: KeyboardEvent) => {
  const cmd = (e.metaKey || e.ctrlKey) && !e.altKey, f = found.get();
  if (!route.get().startsWith("/book/")) return;
  if (cmd && e.key === "f") { e.preventDefault(); again(); }
  else if (f && cmd && e.key === "g") { e.preventDefault(); bar.querySelectorAll("button")[e.shiftKey ? 0 : 2]?.click(); }
  else if (f && e.key === "Escape" && !document.querySelector(".panel, .sheetwrap")) found.set(null);
});

export function TypePanel(q: { pdf: boolean }) {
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
export { MarksPanel } from "./marks-panel";
export { SelectionBar, MarkSheet, NoteDraft } from "./marks-ui";
