// The marks of a book as a list: filters by color, notes, bookmarks and tags, and a page at a time while scrolling.
// Opened from the reader on demand (reader-panels.tsx), so opening a book does not load it.
import "../core/i18n-reader";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { COLORS, kindOf, type Color, type Mark } from "../core/marks";
import { use } from "./state";
import { t } from "../core/i18n";
import { buildVocab, tagKey } from "../core/tags";
import { TagFilter } from "./tagbar";
import { fullLabels, labels, setLabel } from "./marks-ui";

type Filter = "all" | Color | "notes" | "sticky" | "bookmarks" | "loved" | "unplaced";
const PAGE = 40; // a couple of screens; more load while scrolling (150 at once took 160 ms at 4x CPU with 2,000 marks)
export function MarksPanel(p: { book: string; marks: Mark[]; chapterOf: (s: number, b: number) => string; onPick: (m: Mark) => void; onEdit: (m: Mark) => void }) {
  const L = fullLabels(use(labels));
  const key = "vic:mf:" + p.book;
  const saved = JSON.parse(sessionStorage.getItem(key) || "{}") as { f?: Filter; n?: number; y?: number };
  const [f, setF] = useState<Filter>(saved.f || "all");
  const [n, setN] = useState(saved.n || PAGE);
  const [q, setQ] = useState("");
  const [tagF, setTagF] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const live = p.marks.filter(m => !m.gone);
  const counts: Partial<Record<Filter, number>> = { all: live.filter(m => m.at).length };
  for (const m of live) {
    if (!m.at) { counts.unplaced = (counts.unplaced || 0) + 1; continue; }
    if (m.color && !m.bookmark) counts[m.color] = (counts[m.color] || 0) + 1;
    if (m.note) counts.notes = (counts.notes || 0) + 1;
    if (m.sticky) counts.sticky = (counts.sticky || 0) + 1;
    if (m.bookmark) counts.bookmarks = (counts.bookmarks || 0) + 1;
    if (m.loved) counts.loved = (counts.loved || 0) + 1;
  }
  const ql = q.trim().toLowerCase();
  const tagList = buildVocab(live.filter(m => m.at).map(m => m.tags));
  const shown = live.filter(m => !tagF || m.tags.some(x => tagKey(x) === tagKey(tagF))).filter(m => f === "unplaced" ? !m.at : !!m.at && (f === "all" || (f === "notes" ? !!m.note : f === "sticky" ? !!m.sticky : f === "bookmarks" ? !!m.bookmark : f === "loved" ? !!m.loved : m.color === f && !m.bookmark)))
    .filter(m => !ql || ((m.at ?? m.lost)?.exact || "").toLowerCase().includes(ql) || (m.note || "").toLowerCase().includes(ql) || (m.bookmark?.name || "").toLowerCase().includes(ql) || m.tags.some(t => t.toLowerCase().includes(ql)));
  // keep the filter, how far the list was loaded and where it was scrolled, so returning to it lands in place
  useLayoutEffect(() => { const sc = list.current?.parentElement; if (sc && saved.y) sc.scrollTop = saved.y; }, []);
  useEffect(() => () => { const sc = list.current?.parentElement; sessionStorage.setItem(key, JSON.stringify({ f, n, y: sc?.scrollTop || 0 })); });
  useEffect(() => {
    const sc = list.current?.parentElement; if (!sc) return;
    const on = () => { if (sc.scrollTop + sc.clientHeight > sc.scrollHeight - 400 && n < shown.length) setN(n + PAGE); };
    sc.addEventListener("scroll", on, { passive: true }); return () => sc.removeEventListener("scroll", on);
  }, [n, shown.length]);
  const chips: [Filter, string][] = [["all", t("marks.chipAll")], ...COLORS.filter(c => counts[c]).map(c => [c, L[c]] as [Filter, string]), ["notes", t("marks.chipNotes")], ["sticky", t("marks.chipSticky")], ["bookmarks", t("marks.chipBookmarks")], ["loved", t("marks.chipLoved")], ...(counts.unplaced ? [["unplaced", t("marks.chipUnplaced")] as [Filter, string]] : [])];
  return (
    <div class="marks">
      {live.length > 0 && <div class="fchips" role="tablist">{chips.filter(([k]) => k === "all" || counts[k]).map(([k, label]) => <button key={k} role="tab" aria-selected={f === k} class={`chip ${f === k ? "on" : ""} ${(COLORS as readonly string[]).includes(k) ? "c-" + k : ""}`} onClick={() => { setF(k); setN(PAGE); }}>{label} <small>{counts[k] || 0}</small></button>)}</div>}
      <TagFilter tags={tagList} active={tagF} max={8} onPick={x => { setTagF(x); setN(PAGE); }} />
      {live.length > 8 && <input type="search" class="mq" placeholder={t("marks.filterMarks")} aria-label={t("marks.filterMarks")} value={q} onInput={e => setQ((e.target as HTMLInputElement).value)} />}
      {!live.length && <p class="muted">{t("marks.emptyList")}</p>}
      {f === "unplaced" && <p class="muted">{t("marks.unplacedHelp")}</p>}
      <ul class="hits" ref={list}>
        {shown.slice(0, n).map(m => (
          <li key={m.id} class={kindOf(m)}>
            <button class="link" onClick={() => m.at ? p.onPick(m) : p.onEdit(m)}>
              {(c => c && <small>{c}</small>)(`${m.at ? p.chapterOf(m.at.section, m.at.block) : t("marks.notPlaced")}${m.loved ? t("marks.lovedMark") : ""}${m.sticky ? t("marks.stickyMark") : ""}`.replace(/^ · /, ""))}
              {m.bookmark ? <span class="bm"><svg width="10" height="13" viewBox="0 0 16 18" aria-hidden="true"><path d="M3 1.5h10v15l-5-3.6-5 3.6z" fill="currentColor" /></svg> {m.bookmark.name || t("marks.bookmark")}</span> : <span class={`q ${m.color || "none"}`}>{((m.at ?? m.lost)?.exact || "").slice(0, 240)}</span>}
              {m.note && <em>{m.note.slice(0, 400)}</em>}
              {m.tags.length > 0 && <span class="tags">{m.tags.map(t => "#" + t).join(" ")}</span>}
            </button>
            <button class="icon more" aria-label={t("marks.edit")} onClick={() => p.onEdit(m)}>⋯</button>
          </li>
        ))}
      </ul>
      {f !== "unplaced" && f !== "all" && (COLORS as readonly string[]).includes(f) && <p class="muted small">{t("marks.renameColor")} <input class="lbl" value={L[f as Color]} onChange={e => setLabel(f as Color, (e.target as HTMLInputElement).value)} aria-label={t("marks.colorName")} /></p>}
    </div>
  );
}

// A new note or sticky note on a selection: written first, created on Save, so nothing empty is ever stored.
