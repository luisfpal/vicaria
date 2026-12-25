// The reader's tools for marks: the selection bar, the sheet that edits one mark, and the marks panel.
import "../core/i18n-reader";
import { Icon, ICON } from "./icons";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { FunctionComponent } from "preact";
import { COLORS, NOTE_MAX, kindOf, type Color, type Mark, type Style } from "../core/marks";
import { updateMark, setNote, toggleTag, removeMark, restoreMark, dismissConflicts, MarkError } from "../core/marks-io";
import { store, use, toast } from "./state";
import { busy } from "../core/busy";
import { saveDoc, onDoc, readDoc } from "../core/docs";
import { t } from "../core/i18n";
import type { TagCount } from "../core/tags";
import { TagChips } from "./tagbar";
import { focusOnce } from "./sheet";

// an unsaved note keeps an update from reloading the page
function useBusyWhile(on: boolean, why: string) { useEffect(() => (on ? busy(why) : undefined), [on, why]); }

const defaultLabels = (): Record<Color, string> => ({ yellow: t("marks.labelHighlight"), green: t("marks.labelIdea"), blue: t("marks.labelQuote"), pink: t("marks.labelQuestion"), purple: t("marks.labelWord"), orange: t("marks.labelImportant") });
// Only the reader's own names are stored; the defaults come from the interface language when shown, so they follow
// a change of language. (Older versions stored all six; a stored name equal to a default in either language is not kept.)
const DEFAULTS = new Set(["Highlight", "Idea", "Quote", "Question", "Word", "Important", "Subrayado", "Cita", "Pregunta", "Palabra", "Importante"]);
const own = (o: Partial<Record<Color, string>>) => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === "string" && v && !DEFAULTS.has(v))) as Partial<Record<Color, string>>;
export const labels = store<Partial<Record<Color, string>>>(own((() => { try { return JSON.parse(localStorage.getItem("vic:labels") || "{}"); } catch { return {}; } })()));
export const fullLabels = (o: Partial<Record<Color, string>> = labels.get()): Record<Color, string> => ({ ...defaultLabels(), ...o });
export function setLabel(c: Color, name: string) {
  const n = { ...labels.get() }; const v = name.trim().slice(0, 40);
  if (v && v !== defaultLabels()[c]) n[c] = v; else delete n[c];
  const prev = labels.get(); labels.set(n);
  saveDoc("labels", n, prev).catch(() => toast(t("marks.saveFailed")));
}
onDoc(k => { if (k === "labels") labels.set(own((readDoc("labels") as Partial<Record<Color, string>>) ?? {})); }); // named on another device
const fail = (e: unknown) => toast(e instanceof MarkError ? e.message.replace(/^./, c => c.toUpperCase()) : t("marks.saveFailed"));
const bytes = (s: string) => new TextEncoder().encode(s).length;

export function Swatches(p: { on?: Color; onPick: (c: Color) => void; size?: "s" | "m" }) {
  const L = fullLabels(use(labels));
  return <>{COLORS.map(c => <button key={c} class={`sw ${c} ${p.on === c ? "on" : ""}`} title={L[c]} aria-label={`${L[c]} (${c})`} aria-pressed={p.on === c} onClick={() => p.onPick(c)} />)}</>;
}

// keeps a centered popover fully on screen
export function useOnScreen(ref: { current: HTMLElement | null }, deps: unknown[]) {
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.left < 8) el.style.left = `${parseFloat(el.style.left) + 8 - r.left}px`;
    else if (r.right > innerWidth - 8) el.style.left = `${parseFloat(el.style.left) - (r.right - innerWidth + 8)}px`;
    if (r.top < 8) el.style.top = `${parseFloat(el.style.top) + 8 - r.top}px`;
  }, deps);
}
// The toolbar over a selection: two rows on a phone. Colours (and underline) first, then six actions. Tag swaps the
// action row for the reader's used tags and a field for a new one. (It was three rows with eight actions, the last
// three cut off on a phone, and its tag chips offered Wiser's empty domains while no new tag could be made.)
export function SelectionBar(p: {
  x: number;
  y: number;
  onColor: (c: Color) => void;
  tags?: string[];
  onTag?: (tag: string) => void;
  onUnderline?: () => void;
  onNote: () => void;
  onLookUp?: () => void;
  onCopy: () => void;
  onShare?: () => void;
  onAsk?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [tagging, setTagging] = useState(false);
  const [fresh, setFresh] = useState("");
  const docked = typeof window !== "undefined" && (window.matchMedia("(pointer: coarse)").matches || window.innerWidth <= 760);
  useOnScreen(ref, docked ? [] : [p.x, p.y, tagging]);
  const tag = (tg: string) => { const v = tg.trim(); if (v) p.onTag?.(v); };
  return (
    <div ref={ref} class={`popover seltools ${docked ? "dock" : ""}`} dir="ltr" role="toolbar" aria-label={t("marks.selection")} style={docked ? undefined : { left: p.x + "px", top: p.y + "px" }} onMouseDown={e => { if (!(e.target as HTMLElement).closest("input")) e.preventDefault(); }}>
      <div class="sel-row swatches"><Swatches onPick={p.onColor} />{p.onUnderline && <button class="st underline" title={t("marks.underline")} aria-label={t("marks.underline")} onClick={p.onUnderline}>U</button>}</div>
      {tagging ? (
        <div class="sel-row tagrow" role="group" aria-label={t("tags.label")}>
          <input class="tagnew" ref={focusOnce} placeholder={t("tags.newPlaceholder")} aria-label={t("tags.newPlaceholder")} value={fresh} maxLength={40}
            onInput={e => setFresh((e.target as HTMLInputElement).value)} onKeyDown={e => { if (e.key === "Enter") tag(e.currentTarget.value); if (e.key === "Escape") setTagging(false); }} />
          {(p.tags ?? []).map(tg => <button key={tg} type="button" class="chip tag small" aria-label={t("tags.tag", { tag: tg })} onClick={() => tag(tg)}>{tg}</button>)}
          <button type="button" class="icon" aria-label={t("reader.close")} onClick={() => setTagging(false)}><Icon d={ICON.close} size={20} /></button>
        </div>
      ) : (
        <div class="sel-row actions">
          {p.onLookUp && <button onClick={p.onLookUp}>{t("marks.lookUp")}</button>}
          {p.onAsk && <button onClick={p.onAsk}>{t("marks.ask")}</button>}
          <button onClick={p.onNote}>{t("marks.note")}</button>
          {p.onTag && <button onClick={() => setTagging(true)}>{t("marks.tag")}</button>}
          <button onClick={p.onCopy}>{t("marks.copy")}</button>
          {p.onShare && <button onClick={p.onShare}>{t("share.button")}</button>}
        </div>
      )}
    </div>
  );
}

// Edit one mark. Every control writes at once (no Save for colors and toggles); the note saves on blur and Done.
// how many mental models a passage is tied to, read from the stored document without loading the catalog
const keptTies = (id: string) => { const d = (readDoc("ties") ?? {}) as Record<string, { s?: string }>; let n = 0; for (const k in d) if (k.startsWith(id + "~") && d[k]?.s === "kept") n++; return n; };

// a card opened low on the page moves up until its buttons are on screen (on a phone it is docked, styles.css)
const useAboveEnd = (ref: { current: HTMLElement | null }) => useLayoutEffect(() => { const el = ref.current; if (!el) return; const r = el.getBoundingClientRect(); if (r.bottom > innerHeight - 8) el.style.top = `${Math.max(8, innerHeight - 8 - r.height)}px`; });
export function MarkSheet(p: { m: Mark; x: number; y: number; focusNote?: boolean; bookTitle?: string; bookAuthor?: string; tags?: readonly (string | TagCount)[]; onAsk?: () => void; onLookUp?: () => void; onSaveThought?: (noteText: string) => void; onClose: () => void }) {
  const { m } = p;
  const [text, setText] = useState(m.note || "");
  const [name, setName] = useState(m.bookmark?.name || "");
  const [Picker, setPicker] = useState<FunctionComponent<{ mark: string; onClose: () => void }> | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const saved = useRef(m.note || ""); // what we last wrote; m.note lags until the mark list refreshes
  // reload the fields only when another note arrives; effects run after paint, so an unconditional reset on mount
  // could wipe what was typed in the first frame
  const shown = useRef(`${m.id}|${m.noteOp}`);
  useEffect(() => {
    const key = `${m.id}|${m.noteOp}`; if (key === shown.current) return; shown.current = key;
    setText(m.note || ""); setName(m.bookmark?.name || ""); saved.current = m.note || ""; named.current = m.bookmark?.name || "";
  }, [m.id, m.noteOp]);
  useEffect(() => { if (p.focusNote) ta.current?.focus(); }, []);
  useAboveEnd(ref);
  const used = bytes(text), near = used > NOTE_MAX * 0.9;
  useBusyWhile(text !== saved.current, "note");
  const saveNote = async (resolve = false) => { if (text === saved.current && !resolve) return; const was = saved.current; saved.current = text; try { await setNote(m, text, resolve); } catch (e) { saved.current = was; fail(e); } };
  const up = (set: Parameters<typeof updateMark>[1]) => updateMark(m, set).catch(fail);
  const named = useRef(name), saveName = () => { if (!m.bookmark || name === named.current) return; named.current = name; void up({ bookmark: { name } }); };
  // closed by Back, Escape or a panel, the field never loses its focus: what was written is kept
  const left = useRef(() => {}); left.current = () => { void saveNote(); saveName(); };
  useEffect(() => () => left.current(), []);
  const k = kindOf(m);
  // the picker is a sibling, not a child: the sheet is transformed, and a transformed box would pin a fixed child to
  // itself instead of the screen
  return (<>
    <div ref={ref} class="popover sheet" dir="ltr" role="dialog" aria-label={t("marks.editMark")} style={{ left: Math.min(Math.max(180, p.x), innerWidth - 180) + "px", top: p.y + "px" }}>
      {m.bookmark ? (
        <label class="field">{t("marks.bookmarkName")}<input value={name} maxLength={200} onInput={e => setName((e.target as HTMLInputElement).value)} onBlur={saveName} /></label>
      ) : (
        <div class="row swrow"><Swatches on={m.color} onPick={c => up({ color: c })} />
          <span class="styles">{(["fill", "underline", "strike"] as Style[]).map(s => <button key={s} class={`st ${s} ${(m.style || "fill") === s ? "on" : ""}`} aria-label={s} aria-pressed={(m.style || "fill") === s} disabled={!m.color} onClick={() => up({ style: s })}>{s === "fill" ? "A" : s === "underline" ? "U" : "S"}</button>)}</span>
        </div>
      )}
      {m.conflicts.length > 0 && (
        <div class="conflict" role="note">
          <b>{t("marks.alsoWritten")}</b>
          {m.conflicts.map(c => <blockquote key={c.op}>{c.text || <i>{t("marks.empty")}</i>}</blockquote>)}
          <div class="row">
            <button class="link" onClick={() => setText([text, ...m.conflicts.map(c => c.text)].filter(Boolean).join("\n\n"))}>{t("marks.combineBoth")}</button>
            <button class="link" onClick={() => dismissConflicts(m).catch(fail)}>{t("marks.keepThisOne")}</button>
          </div>
        </div>
      )}
      <textarea ref={ta} placeholder={k === "bookmark" ? t("marks.whyThisPlace") : t("marks.addNote")} value={text} rows={3} aria-label={t("marks.note")}
        onInput={e => setText((e.target as HTMLTextAreaElement).value)} onBlur={() => saveNote()} />
      {near && <small class={used > NOTE_MAX ? "danger" : "muted"}>{t("marks.kb", { used: Math.round(used / 1024), max: NOTE_MAX / 1024 })}</small>}
      <div class="row toggles">
        <button class={`chip ${m.loved ? "on" : ""}`} aria-pressed={!!m.loved} onClick={() => up({ loved: !m.loved })}>{t("marks.loved")}</button>
        {!m.bookmark && <button class={`chip ${m.sticky ? "on" : ""}`} aria-pressed={!!m.sticky} disabled={!m.sticky && !text.trim()} title={!text.trim() ? t("marks.writeNoteFirst") : ""}
          onClick={async () => { if (!m.sticky) await saveNote(); up({ sticky: m.sticky ? null : { side: "r", tint: m.color || "yellow" } }); }}>{t("marks.sticky")}</button>}
        {p.onLookUp && !m.bookmark && <button type="button" class="chip" onClick={() => { void saveNote(); p.onLookUp!(); }}>{t("marks.lookUp")}</button>}
        {p.onAsk && !m.bookmark && <button class="chip" onClick={() => { void saveNote(); p.onAsk!(); }}>{t("marks.ask")}</button>}
        {p.onSaveThought && !m.bookmark && m.at?.exact && <button type="button" class="chip" onClick={() => { void saveNote(); p.onSaveThought!(text.trim()); p.onClose(); }}>{t("marks.saveThought")}</button>}
        {!m.bookmark && m.at?.exact && <button type="button" class={`chip ${keptTies(m.id) ? "on" : ""}`} onClick={() => { void import("./tie-picker").then(x => setPicker(() => x.TiePicker)).catch(console.warn); }}>{t("ties.chip")}{keptTies(m.id) ? ` (${keptTies(m.id)})` : ""}</button>}
        {!m.bookmark && m.at?.exact && <button type="button" class="chip" onClick={() => { void saveNote(); p.onClose(); void import("./share").then(s => s.openShare({ text: m.at!.exact, note: text.trim() || undefined, author: p.bookAuthor, source: p.bookTitle, domain: m.tags[0] })).catch(console.warn); }}>{t("share.button")}</button>}
      </div>
      <TagChips all={[...m.tags, ...(p.tags ?? [])]} on={m.tags} onToggle={tg => { toggleTag(m, tg).catch(fail); }} />
      <div class="row end">
        <button class="link danger" onClick={async () => { await saveNote(); await removeMark(m).catch(fail); p.onClose(); toast(t("marks.removed", { kind: t(k === "bookmark" ? "marks.kindBookmark" : k === "highlight" ? "marks.kindHighlight" : "marks.kindNote") }), { action: { label: t("marks.undo"), run: () => { restoreMark(m).catch(fail); } } }); }}>{t("marks.remove")}</button>
        <button class="btn" onClick={async () => { await saveNote(m.conflicts.length > 0 && text !== saved.current); p.onClose(); }}>{t("marks.done")}</button>
      </div>
    </div>
    {Picker && <Picker mark={m.id} onClose={() => setPicker(null)} />}
  </>);
}

export function NoteDraft(p: { x: number; y: number; sticky: boolean; onSave: (text: string, sticky: boolean) => Promise<unknown>; onClose: () => void }) {
  const [text, setText] = useState("");
  const [sticky, setSticky] = useState(p.sticky);
  const used = bytes(text);
  useBusyWhile(text.trim() !== "", "note");
  const ref = useRef<HTMLDivElement>(null); useAboveEnd(ref);
  // closed by the system's Back, or by leaving the page: what was written is a note, only Cancel throws it away
  const said = useRef(false), left = useRef(() => {}); left.current = () => { if (!said.current && text.trim()) void p.onSave(text, sticky).catch(fail); };
  useEffect(() => () => left.current(), []);
  const end = () => { said.current = true; p.onClose(); };
  const save = () => { said.current = true; p.onSave(text, sticky).then(p.onClose, e => { said.current = false; fail(e); }); };
  return (
    <div ref={ref} class="popover sheet" dir="ltr" role="dialog" aria-label={sticky ? t("marks.newSticky") : t("marks.newNote")} style={{ left: Math.min(Math.max(180, p.x), innerWidth - 180) + "px", top: p.y + "px" }}>
      <textarea ref={focusOnce} placeholder={sticky ? t("marks.stickyNote") : t("marks.note")} value={text} rows={4} aria-label={t("marks.note")} onInput={e => setText((e.target as HTMLTextAreaElement).value)}
        onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && text.trim()) save(); }} />
      {used > NOTE_MAX * 0.9 && <small class={used > NOTE_MAX ? "danger" : "muted"}>{t("marks.kb", { used: Math.round(used / 1024), max: NOTE_MAX / 1024 })}</small>}
      <div class="row end"><label class="check grow"><input type="checkbox" checked={sticky} onChange={e => setSticky((e.target as HTMLInputElement).checked)} />{t("marks.inMargin")}</label><button class="link" onClick={end}>{t("marks.cancel")}</button><button class="btn" disabled={!text.trim() || used > NOTE_MAX} onClick={save}>{t("marks.save")}</button></div>
    </div>
  );
}
