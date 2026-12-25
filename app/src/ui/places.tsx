// Places: bookmarks, loved places, notes from every book, and personal Clips (phrases, quotes, thoughts & gallery photos).
import "../core/i18n-more";
import { Icon, ICON } from "./icons";
import { useEffect, useState } from "preact/hooks";
import { books, go, library, route, use } from "./state";
import { allOps, onOp } from "../core/ops";
import { foldThoughts } from "../wiser/data";
import { t } from "../core/i18n";
import { buildVocab, hasTag } from "../core/tags";
import { TagFilter } from "./tagbar";
import { ClipsView } from "./clips";

interface Place { id: string; book: string; title: string; at: { section: number; block: number }; exact: string; note: string; name?: string; color?: string; loved: boolean; bookmark: boolean; tags: string[]; edited: number }
type Tab = "bookmarks" | "loved" | "notes" | "tagged";
type Mode = "reading" | "clips";
const TABS: Tab[] = ["bookmarks", "loved", "notes", "tagged"];
const inTab = (p: Place, x: Tab) => x === "bookmarks" ? p.bookmark : x === "loved" ? p.loved : x === "tagged" ? p.tags.length > 0 : !!p.note;

function initialMode(): Mode {
  const saved = sessionStorage.getItem("vic:places:mode");
  return saved === "clips" ? "clips" : "reading";
}

export function Places() {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [composerOpen, setComposerOpen] = useState(false);
  const [clipCount, setClipCount] = useState<number>(0);
  const [all, setAll] = useState<Place[] | null>(null);
  const [tab, setTab] = useState<Tab>(TABS.includes(sessionStorage.getItem("vic:places") as Tab) ? sessionStorage.getItem("vic:places") as Tab : "bookmarks");
  const [tag, setTag] = useState("");
  const [q, setQ] = useState("");
  const lib = use(library);

  // something was shared while this page is open (share-intake.ts showClips)
  useEffect(() => { const f = () => setMode("clips"); addEventListener("vicaria-clips", f); return () => removeEventListener("vicaria-clips", f); }, []);

  useEffect(() => {
    let live = true, timer = 0;
    const load = () => { books.call("marksAcross").then(xs => { if (live) setAll(xs); }).catch(() => { if (live) setAll([]); }); };
    load();
    const off = onOp(o => { if (o.k === "mark") { clearTimeout(timer); timer = window.setTimeout(load, 80); } });
    return () => { live = false; off(); clearTimeout(timer); };
  }, [lib.length]);

  useEffect(() => {
    let live = true, timer = 0;
    const loadCount = () => { allOps().then(ops => { if (live) setClipCount(foldThoughts(ops).length); }).catch(() => {}); };
    loadCount();
    const off = onOp(o => { if (o.k === "thought") { clearTimeout(timer); timer = window.setTimeout(loadCount, 80); } });
    return () => { live = false; off(); clearTimeout(timer); };
  }, []);

  useEffect(() => sessionStorage.setItem("vic:places", tab), [tab]);
  useEffect(() => sessionStorage.setItem("vic:places:mode", mode), [mode]);

  const ql = q.trim().toLowerCase();
  const vocab = buildVocab((all || []).map(p => p.tags));
  const list = (all || []).filter(p => inTab(p, tab)).filter(p => !tag || hasTag(p.tags, tag))
    .filter(p => !ql || [p.title, p.exact, p.note, p.name || "", ...p.tags].some(s => s.toLowerCase().includes(ql)));
  const n = (x: Tab) => (all || []).filter(p => inTab(p, x) && (!tag || hasTag(p.tags, tag))).length;

  return (
    <section class="page places">
      <div class="row places-head">
        <h1>{t("places.title")}</h1>
        <span class="grow" />
        <button
          type="button"
          class="btn small"
          onClick={() => { setMode("clips"); setComposerOpen(o => (mode === "clips" ? !o : true)); }}
        ><Icon d={ICON.add} size={18} w={2.2} /> {t("clips.capture")}
        </button>
      </div>

      <div class="seg places-mode" role="tablist" aria-label={t("places.title")}>
        <button type="button" role="tab" aria-selected={mode === "reading"} class={`chip small ${mode === "reading" ? "on" : ""}`} onClick={() => setMode("reading")}>
          {t("clips.modeReading")}
        </button>
        <button type="button" role="tab" aria-selected={mode === "clips"} class={`chip small ${mode === "clips" ? "on" : ""}`} onClick={() => setMode("clips")}>
          {t("clips.tab")}{clipCount > 0 ? <small> {clipCount}</small> : null}
        </button>
      </div>

      {mode === "clips" ? (
        <ClipsView
          composerOpen={composerOpen}
          onComposerChange={setComposerOpen}
          onCountChange={setClipCount}
        />
      ) : (
        <>
          <div class="strip places-tabs" role="tablist">
            {TABS.map(x => <button key={x} role="tab" aria-selected={tab === x} class={`chip ${tab === x ? "on" : ""}`} onClick={() => setTab(x)}>{{ bookmarks: t("places.bookmarks"), loved: t("places.loved"), notes: t("places.notes"), tagged: t("tags.tagged") }[x]}{n(x) > 0 && <small> {n(x)}</small>}</button>)}
          </div>
          <TagFilter tags={vocab} active={tag} max={8} onPick={setTag} />
          {(all?.length || 0) > 8 && <input type="search" placeholder={t("places.search")} aria-label={t("places.search")} value={q} onInput={e => setQ((e.target as HTMLInputElement).value)} />}
          {(tag || ql) && list.length > 0 && (
            <div class="row" style="margin:6px 0 8px">
              <button type="button" class="btn ghost small" onClick={() => {
                const topic = tag || q.trim();
                const prompt = t("places.synthesizePrompt", { topic });
                go(`/ideas?tab=chat&ask=${encodeURIComponent(prompt)}`);
              }}>
                {t("places.synthesizeBtn")}
              </button>
            </div>
          )}
          {all && !list.length && <p class="muted">{tab === "bookmarks" ? t("places.emptyBookmarks") : tab === "loved" ? t("places.emptyLoved") : tab === "tagged" ? t("tags.emptyTagged") : t("places.emptyNotes")}</p>}
          <ul class="hits plist">{list.map(p => (
            <li key={p.id}><button class="link" onClick={() => go(`/book/${p.book}?s=${p.at.section}&b=${p.at.block}`)}>
              <small>{p.title}{p.loved ? " · ♥" : ""}</small>
              {p.bookmark ? <span class="bm">{p.name || p.exact.slice(0, 80)}</span> : <span class={`q ${p.color || "none"}`}>{p.exact}</span>}
              {p.note && <em>{p.note}</em>}
              {p.tags.length > 0 && <span class="tags">{p.tags.map(x => "#" + x).join(" ")}</span>}
            </button></li>))}</ul>
        </>
      )}
    </section>
  );
}
