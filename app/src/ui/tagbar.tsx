// The one tag control for the whole app: chips to toggle the tags you already use, a one-tap "+ new", and a filter row
// with counts. Tags are plain text (core/tags.ts); where they are stored is the caller's business.
import { useState } from "preact/hooks";
import { canon, hasTag, normTag, tagKey, type TagCount } from "../core/tags";
import { t } from "../core/i18n";

// Toggle chips for `all` (everything you could pick) with `on` lit. A new tag typed in is toggled on straight away.
export function TagChips(p: { all: readonly (string | TagCount)[]; on: readonly string[]; onToggle: (tag: string) => void; max?: number; label?: string }) {
  const [adding, setAdding] = useState(false), [text, setText] = useState("");
  const seen = new Set<string>(), vocab: TagCount[] = [];
  for (const x of p.all) { const v = typeof x === "string" ? { tag: x, count: 0 } : x, k = tagKey(v.tag); if (k && !seen.has(k)) { seen.add(k); vocab.push(v); } }
  const shown = [...p.on.filter(x => !vocab.some(v => tagKey(v.tag) === tagKey(x))), ...vocab.map(v => v.tag)];
  const full = p.max !== undefined && p.on.length >= p.max;
  const commit = () => { const tag = canon(text, vocab); setText(""); setAdding(false); if (tagKey(tag) && !hasTag(p.on, tag)) p.onToggle(tag); };
  return (
    <div class="row tags tagchips" role="group" aria-label={p.label ?? t("tags.label")}>
      {shown.map(tag => { const on = hasTag(p.on, tag); return <button key={tagKey(tag)} type="button" class={`chip tag small ${on ? "on" : ""}`} aria-pressed={on} disabled={!on && full} onClick={() => p.onToggle(tag)}>{tag}</button>; })}
      {adding
        ? <input class="tagin" autoFocus maxLength={64} placeholder={t("tags.newPlaceholder")} aria-label={t("tags.newPlaceholder")} value={text} onInput={e => setText((e.target as HTMLInputElement).value)}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); commit(); } else if (e.key === "Escape") { e.stopPropagation(); setText(""); setAdding(false); } }} onBlur={() => (normTag(text) ? commit() : setAdding(false))} />
        : <button type="button" class="chip small" disabled={full} onClick={() => setAdding(true)}>{t("tags.new")}</button>}
    </div>
  );
}

// A single-choice filter: "All" plus every tag with its count (`empty` also lists tags nothing uses yet). `active` is a tag or "" for all.
export function TagFilter(p: { tags: readonly TagCount[]; active: string; onPick: (tag: string) => void; label?: string; empty?: boolean }) {
  const list = p.tags.filter(x => p.empty || x.count > 0 || tagKey(x.tag) === tagKey(p.active));
  if (!list.length) return null;
  return (
    <div class="fchips tagfilter" role="group" aria-label={p.label ?? t("tags.filter")}>
      <button type="button" class={`chip small ${!p.active ? "on" : ""}`} aria-pressed={!p.active} onClick={() => p.onPick("")}>{t("tags.all")}</button>
      {list.map(x => { const on = !!p.active && tagKey(p.active) === tagKey(x.tag); return <button key={tagKey(x.tag)} type="button" class={`chip small ${on ? "on" : ""}`} aria-pressed={on} onClick={() => p.onPick(on ? "" : x.tag)}>{x.tag} <small>{x.count}</small></button>; })}
    </div>
  );
}
