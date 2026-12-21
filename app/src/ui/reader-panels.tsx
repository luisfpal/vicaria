// The reader's on-demand panels (contents, search in the book, text settings): loaded when first opened, or when the
// reader is idle after a book opens, so opening a book does not wait for them.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Head } from "../core/read";
import type { Section } from "../core/types";
import { readDoc } from "../core/docs";
import { activeTocIndex } from "../core/chapter-scope";
import { books, prefs, setPrefs, toast, use } from "./state";
import { t } from "../core/i18n";
import { BgPicker } from "./bg-picker";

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
export function Search(p: { id: string; k: string; title: string; onPick: (h: Hit) => void }) {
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
      <ul class="hits">{hits?.map((h, i) => <li key={i}><button class="link" onClick={() => p.onPick(h)}>{h.title !== p.title && <small>{h.title}</small>}<span>{h.before}<mark>{h.match}</mark>{h.after}</span></button></li>)}</ul>
    </div>
  );
}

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
