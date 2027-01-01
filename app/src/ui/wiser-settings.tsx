// Settings > Thoughts and lessons: the card, the reminder, and what shapes a lesson (people, tone, length, topics, and
// for advanced readers the prompt template). Saved as one "wiser" op, so it follows the reader to every device.
import { Icon, ICON } from "./icons";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { library, use, toast } from "./state";
import { readAll, putPrefs, DEFAULT_PREFS, TONES, LENGTHS, LENSES, STARTER_REMINDERS, type Prefs, type Lens } from "../wiser/data";
import { DEFAULT_TEMPLATE, SLOTS } from "../wiser/prompts";
import { thinkerOf } from "../core/subjects";
import { readDoc } from "../core/docs";
import { allModels, asTies, splitKey } from "../core/tree";
import * as notify from "../wiser/notify";
import { t, lang } from "../core/i18n";

export function WiserSettings() {
  const bs = use(library);
  const L = lang === "es" ? "es" : "en";
  const [p, setP] = useState<Prefs>(DEFAULT_PREFS);
  const [ready, setReady] = useState(false);
  const [name, setName] = useState("");
  const [remText, setRemText] = useState("");
  const [topicsText, setTopicsText] = useState("");
  const [tplText, setTplText] = useState(DEFAULT_TEMPLATE);
  const [showAllPeople, setShowAllPeople] = useState(false);
  const [off, setOff] = useState(() => localStorage.getItem("vic:wiser:off") === "1");
  const [time, setTime] = useState(() => notify.timeSet() ?? "08:00");
  const [on, setOn] = useState(() => !!notify.timeSet());
  const [msg, setMsg] = useState("");
  useEffect(() => {
    readAll().then(a => {
      setP(a.prefs);
      setTopicsText(a.prefs.topics.join(", "));
      setTplText(a.prefs.template || DEFAULT_TEMPLATE);
      setReady(true);
    }).catch(() => setReady(true));
  }, []);
  // the block above grows when it is drawn: scroll again to the part of Settings a link pointed at
  useEffect(() => { const id = location.hash.slice(1); if (ready && id) document.getElementById(id)?.scrollIntoView(); }, [ready]);
  const pendingSave = useRef<{ timer: number; next: Prefs } | null>(null);
  const flushPending = () => {
    if (!pendingSave.current) return;
    clearTimeout(pendingSave.current.timer);
    const next = pendingSave.current.next;
    pendingSave.current = null;
    void putPrefs(next);
  };
  useEffect(() => () => flushPending(), []);
  const save = (x: Partial<Prefs>) => {
    flushPending();
    const n = { ...p, ...x };
    setP(n);
    void putPrefs(n);
  };
  const saveLater = (x: Partial<Prefs>) => {
    const n = { ...p, ...x };
    setP(n);
    if (pendingSave.current) clearTimeout(pendingSave.current.timer);
    pendingSave.current = {
      next: n,
      timer: window.setTimeout(() => {
        const cur = pendingSave.current;
        pendingSave.current = null;
        if (cur) void putPrefs(cur.next);
      }, 350),
    };
  };
  const normPerson = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  const cleanSuggestedAuthor = (raw: string) => raw
    .replace(/\[[^\]]*\]/g, "")
    .replace(/,\s*(?:https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}\b.*$/i, "")
    .replace(/\s+/g, " ")
    .replace(/^[,;\s]+|[,;\s]+$/g, "")
    .trim();
  const add = (who: string) => {
    const w = cleanSuggestedAuthor(who).slice(0, 80);
    if (!w) return;
    if (p.people.some(x => normPerson(x) === normPerson(w))) {
      toast(t("wiser.set.personDup", { name: w }));
      setName("");
      return;
    }
    save({ people: [...p.people, w] });
    setName("");
  };
  const suggest = (() => {
    const seen = new Set(p.people.map(normPerson));
    const out: string[] = [];
    for (const b of bs) {
      // a known thinker behind the item; for a book, its author is a person the reader chose to read
      const a = cleanSuggestedAuthor(thinkerOf(b.title || "", b.author || "", b.kind, b.sourceUrl) || (!b.kind || b.kind === "book" ? b.author || "" : ""));
      const k = normPerson(a);
      if (!a || !k || seen.has(k) || /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(a)) continue;
      seen.add(k);
      out.push(a);
      if (out.length >= 8) break;
    }
    return out;
  })();
  const visiblePeople = showAllPeople || p.people.length <= 8 ? p.people : p.people.slice(-8);
  const reminders = p.reminders ?? [];
  const addReminder = (raw: string) => {
    const clean = raw.replace(/\s+/g, " ").trim().slice(0, 240);
    if (!clean) return;
    if (reminders.some(x => normPerson(x) === normPerson(clean))) {
      setRemText("");
      return;
    }
    save({ reminders: [...reminders, clean] });
    setRemText("");
  };
  const remSuggestions = useMemo(() => {
    const have = new Set(reminders.map(normPerson));
    const out: string[] = [];
    // Offer the reader's own active Ideas mental models first, then universal starters.
    const counts = new Map<string, number>();
    for (const [k, tie] of Object.entries(asTies(readDoc("ties")))) {
      if (tie.s === "rejected") continue;
      const { model } = splitKey(k);
      counts.set(model, (counts.get(model) ?? 0) + 1);
    }
    const ranked = allModels(L)
      .filter(m => (counts.get(m.id) ?? 0) > 0)
      .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0));
    for (const m of ranked) {
      const text = `${m.name}: ${m.line}`.slice(0, 240);
      const k = normPerson(text);
      if (have.has(k)) continue;
      have.add(k);
      out.push(text);
      if (out.length >= 4) break;
    }
    for (const s of STARTER_REMINDERS[L] ?? STARTER_REMINDERS.en) {
      const k = normPerson(s);
      if (have.has(k)) continue;
      have.add(k);
      out.push(s);
    }
    return out;
  }, [reminders, L]);
  const toneLabel = { plain: t("wiser.set.tonePlain"), warm: t("wiser.set.toneWarm"), blunt: t("wiser.set.toneBlunt") };
  const lenLabel = { short: t("wiser.set.short"), medium: t("wiser.set.medium"), long: t("wiser.set.long") };
  const lensLabel: Record<Lens, string> = {
    auto: t("wiser.set.lensAuto"),
    mechanism: t("wiser.set.lensMechanism"),
    ground: t("wiser.set.lensGround"),
    truth: t("wiser.set.lensTruth"),
  };
  async function toggleNotify(v: boolean) {
    if (!v) { notify.disable(); setOn(false); setMsg(""); return; }
    const r = await notify.enable(time); setOn(r === "on"); setMsg(r === "denied" ? t("wiser.set.notifyDenied") : r === "unsupported" ? t("wiser.set.notifyNo") : "");
  }
  return (
    <>
      <p class="muted">{t("wiser.set.body")}</p>
      <label class="row check"><input type="checkbox" checked={!off} onChange={e => { const v = !(e.target as HTMLInputElement).checked; setOff(v); if (v) localStorage.setItem("vic:wiser:off", "1"); else localStorage.removeItem("vic:wiser:off"); }} /> {t("wiser.set.daily")}</label>
      {notify.supported()
        ? <div class="wnotify"><div class="row"><label class="row check"><input type="checkbox" checked={on} onChange={e => toggleNotify((e.target as HTMLInputElement).checked)} /> {t("wiser.set.notify")}</label>
            <label class="row">{t("wiser.set.notifyAt")} <input type="time" value={time} onInput={e => { const v = (e.target as HTMLInputElement).value; if (notify.validTime(v)) { setTime(v); if (on) { localStorage.setItem(notify.KEY, v); notify.start(); } } }} /></label></div>
          <p class="muted small">{t("wiser.set.notifyBody")}</p>{msg && <p class="muted small" role="status">{msg}</p>}</div>
        : <p class="muted small">{t("wiser.set.notifyNo")}</p>}
      {ready && <div class="wprefs">
        <div class="row" style="justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:8px">
          <h3 style="margin:0">{t("wiser.set.people")}{p.people.length > 0 ? <span class="muted small"> ({p.people.length})</span> : null}</h3>
          {p.people.length > 8 && (
            <button type="button" class="link small" style="white-space:nowrap" onClick={() => setShowAllPeople(v => !v)}>
              {showAllPeople ? t("wiser.set.hidePeople") : t("wiser.set.showAllPeople", { n: p.people.length })}
            </button>
          )}
        </div>
        <div class="row chips" style={showAllPeople ? "max-height:220px;overflow-y:auto;padding-right:4px" : undefined}>
          {visiblePeople.map(x => <span class="chip on" key={x}>{x}<button type="button" class="icon" aria-label={t("wiser.set.remove", { name: x })} onClick={() => save({ people: p.people.filter(y => y !== x) })}><Icon d={ICON.close} size={20} /></button></span>)}
        </div>
        <form class="row" onSubmit={e => { e.preventDefault(); add(name); }}>
          <input type="text" value={name} maxLength={80} placeholder={t("wiser.set.addPerson")} aria-label={t("wiser.set.addPerson")} onInput={e => setName((e.target as HTMLInputElement).value)} />
          <button class="btn ghost" disabled={!name.trim()}>{t("wiser.set.add")}</button>
        </form>
        {suggest.length > 0 && <><p class="muted small" style="margin:8px 0 0">{t("wiser.set.suggest")}</p><div class="strip" role="group" aria-label={t("wiser.set.suggest")}>{suggest.map(a => <button type="button" class="chip" key={a} onClick={() => add(a)}>+ {a}</button>)}</div></>}
        <label class="row check"><input type="checkbox" checked={p.outside} onChange={e => save({ outside: (e.target as HTMLInputElement).checked })} /> {t("wiser.set.outside")}</label>
        <div class="row">
          <label class="row">{t("wiser.set.tone")} <select value={p.tone} onChange={e => save({ tone: (e.target as HTMLSelectElement).value as Prefs["tone"] })}>{TONES.map(x => <option key={x} value={x}>{toneLabel[x]}</option>)}</select></label>
          <label class="row">{t("wiser.set.length")} <select value={p.length} onChange={e => save({ length: (e.target as HTMLSelectElement).value as Prefs["length"] })}>{LENGTHS.map(x => <option key={x} value={x}>{lenLabel[x]}</option>)}</select></label>
        </div>
        <div class="row" style="margin-top:8px">
          <label class="row">{t("wiser.set.lens")} <select value={p.lens ?? "auto"} onChange={e => save({ lens: (e.target as HTMLSelectElement).value as Lens })}>{LENSES.map(x => <option key={x} value={x}>{lensLabel[x]}</option>)}</select></label>
        </div>
        <label class="field">{t("wiser.set.topics")}<input type="text" value={topicsText} onInput={e => {
          const raw = (e.target as HTMLInputElement).value;
          setTopicsText(raw);
          saveLater({ topics: raw.split(",").map(s => s.trim()).filter(Boolean).slice(0, 500) });
        }} onBlur={flushPending} /></label>
        <div class="wrem">
          <h3 style="margin:12px 0 4px">{t("wiser.set.reminders")}{reminders.length > 0 ? <span class="muted small"> ({reminders.length})</span> : null}</h3>
          <p class="muted small" style="margin:0 0 8px">{t("wiser.set.remindersBody")}</p>
          {reminders.length > 0 && (
            <ul class="wrem-list">
              {reminders.map(r => (
                <li key={r} class="wrem-item">
                  <span>{r}</span>
                  <button type="button" class="icon" aria-label={t("wiser.set.remove", { name: r.slice(0, 32) })} onClick={() => save({ reminders: reminders.filter(y => y !== r) })}><Icon d={ICON.close} size={18} /></button>
                </li>
              ))}
            </ul>
          )}
          <form class="row" onSubmit={e => { e.preventDefault(); addReminder(remText); }}>
            <input type="text" value={remText} maxLength={240} placeholder={t("wiser.set.addReminder")} aria-label={t("wiser.set.addReminder")} onInput={e => setRemText((e.target as HTMLInputElement).value)} />
            <button class="btn ghost" disabled={!remText.trim()}>{t("wiser.nuggetSave")}</button>
          </form>
          {remSuggestions.length > 0 && (
            <>
              <p class="muted small" style="margin:8px 0 0">{t("wiser.set.remindersSuggest")}</p>
              <div class="strip" role="group" aria-label={t("wiser.set.remindersSuggest")}>
                {remSuggestions.map(s => (
                  <button type="button" class="chip" key={s} onClick={() => addReminder(s)}>+ {s.length > 52 ? s.slice(0, 51) + "…" : s}</button>
                ))}
              </div>
            </>
          )}
        </div>
        <details class="wtemplate"><summary>{t("wiser.set.template")}</summary>
          <p class="muted small">{t("wiser.set.templateBody")} {SLOTS.map(s => `{${s}}`).join(" ")}</p>
          <textarea rows={8} spellcheck={false} aria-label={t("wiser.set.template")} value={tplText}
            onInput={e => {
              const raw = (e.target as HTMLTextAreaElement).value;
              setTplText(raw);
              const v = raw.trim();
              saveLater({ template: v === DEFAULT_TEMPLATE ? "" : v.slice(0, 4000) });
            }} onBlur={flushPending} />
          <button type="button" class="link" onClick={() => { setTplText(DEFAULT_TEMPLATE); save({ template: "" }); }}>{t("wiser.set.templateReset")}</button>
        </details>
      </div>}
    </>
  );
}
