// Places: bookmarks, loved places and notes from every book, in one list.
import "../core/i18n-more";
import { useEffect, useState } from "preact/hooks";
import { books, go, library, use } from "./state";
import { t } from "../core/i18n";
import { buildVocab, hasTag } from "../core/tags";
import { TagFilter } from "./tagbar";

interface Place { id: string; book: string; title: string; at: { section: number; block: number }; exact: string; note: string; name?: string; color?: string; loved: boolean; bookmark: boolean; tags: string[]; edited: number }
type Tab = "bookmarks" | "loved" | "notes" | "tagged";
const TABS: Tab[] = ["bookmarks", "loved", "notes", "tagged"];
const inTab = (p: Place, x: Tab) => x === "bookmarks" ? p.bookmark : x === "loved" ? p.loved : x === "tagged" ? p.tags.length > 0 : !!p.note;
export function Places() {
  const [all, setAll] = useState<Place[] | null>(null);
  const [tab, setTab] = useState<Tab>(TABS.includes(sessionStorage.getItem("vic:places") as Tab) ? sessionStorage.getItem("vic:places") as Tab : "bookmarks");
  const [tag, setTag] = useState("");
  const [q, setQ] = useState("");
  const lib = use(library);
  useEffect(() => { books.call("marksAcross").then(setAll).catch(() => setAll([])); }, [lib.length]);
  useEffect(() => sessionStorage.setItem("vic:places", tab), [tab]);
  const ql = q.trim().toLowerCase();
  const vocab = buildVocab((all || []).map(p => p.tags));
  const list = (all || []).filter(p => inTab(p, tab)).filter(p => !tag || hasTag(p.tags, tag))
    .filter(p => !ql || [p.title, p.exact, p.note, p.name || "", ...p.tags].some(s => s.toLowerCase().includes(ql)));
  const n = (x: Tab) => (all || []).filter(p => inTab(p, x) && (!tag || hasTag(p.tags, tag))).length;
  return (
    <section class="page places">
      <h1>{t("places.title")}</h1>
      <div class="row fchips" role="tablist">
        {TABS.map(x => <button key={x} role="tab" aria-selected={tab === x} class={`chip ${tab === x ? "on" : ""}`} onClick={() => setTab(x)}>{{ bookmarks: t("places.bookmarks"), loved: t("places.loved"), notes: t("places.notes"), tagged: t("tags.tagged") }[x]} <small>{n(x)}</small></button>)}
      </div>
      <TagFilter tags={vocab} active={tag} max={8} onPick={setTag} />
      {(all?.length || 0) > 8 && <input type="search" placeholder={t("places.search")} aria-label={t("places.search")} value={q} onInput={e => setQ((e.target as HTMLInputElement).value)} />}
      {all && !list.length && <p class="muted">{tab === "bookmarks" ? t("places.emptyBookmarks") : tab === "loved" ? t("places.emptyLoved") : tab === "tagged" ? t("tags.emptyTagged") : t("places.emptyNotes")}</p>}
      <ul class="hits plist">{list.map(p => (
        <li key={p.id}><button class="link" onClick={() => go(`/book/${p.book}?s=${p.at.section}&b=${p.at.block}`)}>
          <small>{p.title}{p.loved ? " · ♥" : ""}</small>
          {p.bookmark ? <span class="bm">{p.name || p.exact.slice(0, 80)}</span> : <span class={`q ${p.color || "none"}`}>{p.exact}</span>}
          {p.note && <em>{p.note}</em>}
          {p.tags.length > 0 && <span class="tags">{p.tags.map(x => "#" + x).join(" ")}</span>}
        </button></li>))}</ul>
    </section>
  );
}
