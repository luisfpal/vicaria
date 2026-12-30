// Shelves, as the reader makes them: a name and any items, of any kind, each on as many shelves as they like (the
// item itself stays one). One sheet makes a shelf, fills it or renames it; a shelf can be asked alone.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import "../core/i18n-more";
import { t } from "../core/i18n";
import { kindName, kindOf } from "../core/kinds";
import { dropShelf, putShelf, type Shelves } from "../core/shelves";
import { fold, go, library, toast, use } from "./state";
import { Icon, ICON } from "./icons";
import { focusOnce, Row, Sheet } from "./sheet";

type Save = (change: (now: Shelves) => Shelves) => void;
// the items stay in the library, and Undo puts them back on it (also those that are not on this device now)
const onShelf = (s: Shelves, name: string) => new Set(Object.keys(s.map).filter(id => s.map[id].includes(name)));
function removeShelf(name: string, shelves: Shelves, save: Save) {
  const was = onShelf(shelves, name);
  save(now => dropShelf(now, name));
  toast(t("shelf.removed", { name }), { ms: 8000, action: { label: t("settings.undo"), run: () => save(now => putShelf(now, null, name, was)) } });
}

// name: the shelf being changed, null for a new one. first: an item already chosen for it. done: the shelf to show
// afterwards ("" for the whole library)
export function ShelfSheet(p: { name: string | null; first?: string; from: HTMLElement | null; shelves: Shelves; save: Save; done(name: string): void }) {
  const bs = use(library), [name, setName] = useState(p.name ?? ""), [q, setQ] = useState("");
  const [on, setOn] = useState(() => p.name ? onShelf(p.shelves, p.name) : new Set(p.first ? [p.first] : [])), n = bs.filter(b => on.has(b.id)).length;
  // what is on it first, as it was when the sheet opened: a row does not run away from the finger that checks it
  const first = useMemo(() => [...bs].sort((a, b) => Number(on.has(b.id)) - Number(on.has(a.id)) || b.addedAt - a.addedAt), []);
  const f = fold(q.trim()), list = f ? first.filter(b => fold(`${b.title} ${b.author}`).includes(f)) : first;
  const clean = name.trim().slice(0, 36);
  const taken = clean !== p.name && p.shelves.names.includes(clean);
  const flip = (id: string) => { const n = new Set(on); if (!n.delete(id)) n.add(id); setOn(n); };
  // Closed in any way, what was chosen is kept: a tap outside must not undo thirty checks. A new shelf left without its
  // button and without items was only looked at. The close runs before the next draw, so what ended it is a ref.
  const picks = useRef<HTMLDivElement>(null), tall = useRef(0); // a search that finds two items does not shrink the sheet under the finger
  const saved = useRef(false);
  const leave = () => {
    const to = clean && !taken ? clean : p.name ?? "";
    if (!to || (!p.name && !on.size && !saved.current)) { p.done(""); return; }
    p.save(now => putShelf(now, p.name, to, on));
    if (p.name && p.name !== to) void import("../ai/model-chats").then(m => m.renameShelf(p.name!, to)).catch(console.warn);
    p.done(to);
  };
  return (
    <Sheet title={p.name ? t("shelf.edit") : t("library.newShelf")} from={p.from} onClose={leave}>{close => <form class="shelfsheet" onSubmit={e => { e.preventDefault(); if (clean && !taken) { saved.current = true; close(); } }}>
      <input type="text" value={name} maxLength={36} placeholder={t("library.shelfName")} aria-label={t("library.shelfName")} aria-invalid={taken} onInput={e => setName((e.target as HTMLInputElement).value)} ref={p.name ? undefined : focusOnce} />
      {taken && <p class="sh-note">{t("shelf.taken")}</p>}
      {bs.length > 8 && <input type="search" value={q} placeholder={t("shelf.find")} aria-label={t("shelf.find")} onInput={e => { tall.current ||= picks.current!.offsetHeight; setQ((e.target as HTMLInputElement).value); }} />}
      <div class="picks" ref={picks} style={f ? { minHeight: `${tall.current}px` } : undefined} role="group" aria-label={t("shelf.items")}>
        {list.map(b => <button key={b.id} type="button" class="sh-row" role="checkbox" aria-checked={on.has(b.id)} onClick={() => flip(b.id)}><i class="tick" aria-hidden="true">{on.has(b.id) && <Icon d={ICON.check} size={16} w={2.6} />}</i><span class="sh-label">{b.title}<small>{[kindName(kindOf(b)), b.author].filter(Boolean).join(" · ")}</small></span></button>)}
      </div>
      <button type="submit" class="btn" disabled={!clean || taken}>{n ? t("shelf.done", { n }) : t("shelf.save")}</button>
    </form>}</Sheet>
  );
}

// What can be done with the shelf that is shown. Taking it away stands here: inside "Choose items" nobody found it
export function ShelfBar(p: { name: string; n: number; shelves: Shelves; save: Save; edit(from: HTMLElement): void }) {
  // its name may stand past the edge of the row of filters, where nothing would say what is on screen
  useEffect(() => document.querySelector(".shelf-bar .chip.on")?.scrollIntoView({ inline: "center", block: "nearest" }), [p.name]);
  return (
    <div class="shelf-acts">
      {p.n > 0 && <button type="button" class="btn small" onClick={() => go(`/ideas?tab=chat&shelf=${encodeURIComponent(p.name)}`)}>{t("shelf.ask")}</button>}
      <button type="button" class="btn ghost small" onClick={e => p.edit(e.currentTarget as HTMLElement)}>{p.n > 0 ? t("shelf.edit") : t("shelf.fill")}</button>
      <button type="button" class="icon" aria-label={t("shelf.remove")} title={t("shelf.remove")} onClick={() => removeShelf(p.name, p.shelves, p.save)}><Icon d={ICON.trash} size={20} /></button>
    </div>
  );
}
