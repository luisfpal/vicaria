// Tie a passage to the mental models it shows. Loaded only when the reader opens it from a highlight's sheet, so the
// catalog never weighs on opening a book. A tie is kept as soon as it is tapped; tapping again unties it. What the
// AI suggested for this passage is offered on top, to keep or reject.
import "../core/i18n-more";
import { Icon, ICON } from "./icons";
import { useMemo, useState } from "preact/hooks";
import { t, lang } from "../core/i18n";
import { readDoc, saveDoc } from "../core/docs";
import { YOURS, allDisciplines, allModels, asTies, disciplineName, modelInfo, ownId, ownModels, setOwnDisciplines, setOwnModels, tieKey, tiesOf, type OwnModels, type Ties } from "../core/tree";
import { toast } from "./state";

const L = lang === "es" ? "es" : "en";
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function TiePicker(p: { mark: string; onClose: () => void }) {
  const [ties, setTies] = useState<Ties>(() => asTies(readDoc("ties")));
  const [mineList, setMineList] = useState<OwnModels>(() => { setOwnDisciplines(readDoc("mydisciplines")); setOwnModels(readDoc("mymodels")); return ownModels(); });
  const [q, setQ] = useState("");
  const mine = tiesOf(ties, p.mark);
  const save = (next: Ties) => { const prev = ties; setTies(next); saveDoc("ties", next, prev).catch(() => toast(t("reader.saveFailed"))); };
  const set = (model: string, v: Ties[string] | null) => { const next = { ...ties }; const k = tieKey(p.mark, model); if (v) next[k] = v; else delete next[k]; save(next); };
  const toggle = (model: string) => set(model, mine.kept.includes(model) ? null : { s: "kept", by: "reader" });
  const groups = useMemo(() => {
    const f = fold(q.trim());
    const every = allModels(L);
    const discs = [YOURS, ...allDisciplines(L).map(x => x.id)];
    return discs.map(d => ({
      d, name: disciplineName(d, L),
      models: every.filter(m => m.d === d).filter(m => !f || fold(`${m.name} ${m.line}`).includes(f) || fold(disciplineName(d, L)).includes(f)),
    })).filter(g => g.models.length);
  }, [q, mineList]);
  // a name the catalog lacks becomes the reader's own model, tied at once
  const typed = q.trim().slice(0, 60), exists = !typed || groups.some(g => g.models.some(m => fold(m.name) === fold(typed)));
  const addOwn = () => {
    const id = ownId(typed), prev = mineList, next = { ...prev, [id]: { name: typed } };
    setOwnModels(next); setMineList(next); saveDoc("mymodels", next, prev).catch(() => toast(t("reader.saveFailed")));
    set(id, { s: "kept", by: "reader" }); setQ("");
  };
  return (
    <div class="popover sheet tiepick" role="dialog" aria-label={t("ties.title")}>
      <div class="row" style="justify-content:space-between"><b>{t("ties.title")}</b><button type="button" class="icon" aria-label={t("reader.close")} onClick={p.onClose}><Icon d={ICON.close} size={20} /></button></div>
      {mine.suggested.map(id => { const m = modelInfo(id, L)!, why = ties[tieKey(p.mark, id)]?.why; return (
        <div key={id} class="tiesug">
          <span class="badge-ai">{t("ideas.aiSuggested")}</span> <b>{m.name}</b>{why && <span class="muted small"> · {why}</span>}
          <div class="row"><button type="button" class="btn small" onClick={() => set(id, { s: "kept", by: "ai", why })}>{t("ideas.accept")}</button><button type="button" class="chip small" onClick={() => set(id, { s: "rejected", by: "ai" })}>{t("ideas.dismiss")}</button></div>
        </div>
      ); })}
      <input type="search" placeholder={t("ties.search")} aria-label={t("ties.search")} value={q} onInput={e => setQ((e.target as HTMLInputElement).value)} />
      {!exists && <button type="button" class="chip tieadd" onClick={addOwn}>{t("ties.addOwn", { name: typed })}</button>}
      <div class="tielist">
        {groups.map(g => (
          <div key={g.d}>
            <h4>{g.name}</h4>
            {g.models.map(m => { const on = mine.kept.includes(m.id); return (
              <button key={m.id} type="button" class={`tierow ${on ? "on" : ""}`} aria-pressed={on} onClick={() => toggle(m.id)}>
                <b>{on ? "✓ " : ""}{m.name}</b><span class="muted small">{m.line}</span>
              </button>
            ); })}
          </div>
        ))}
      </div>
    </div>
  );
}
