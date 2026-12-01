import { useEffect, useState } from "preact/hooks";
import { books, library, use, toast, setLibrary, progressStore, store, BASE, prefs, setPrefs } from "./state";
import { BgPicker } from "./background";
import { listBooks, type LibraryBook } from "../core/read";
import { checkForUpdate, VERSION } from "./updates";
import { fullLabels } from "./marks-ui";
import { Devices } from "./sync-ui";
import { OnDevice } from "./ondevice";
import { WiserSettings } from "./wiser-settings";
import { ROUTES, getKey, setKey, hasKey, setModel, setActive, routeById, activeRoute, listModels, pickModel, stream, AiError, detectRouteFromKey, detectLocalTools, getLocalEnabled, setLocalEnabled, type Route, type DetectedLocalTool } from "../ai/providers";
import { startConnect as orStart, pendingCode as orPending, finishConnect as orFinish } from "../ai/openrouter";
import { isNative } from "./nativeupdate";
import { Link } from "./app";
import { currentReport } from "./errors";
import { issueUrl } from "../core/feedback";
import { loadSkills, addSkill, updateSkill, deleteSkill, resetExampleSkills, draftSkillFromIdea, onSkills, type Skill } from "../ai/skills";
import { t, tparts, lang, setLang, LANGS, type Lang } from "../core/i18n";

const save = (blob: Blob, name: string) => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
const mb = (n: number) => (n / 1e6).toFixed(n > 1e8 ? 0 : 1) + " MB";

type SettingsSub = "skills" | "wiser" | "podcast" | "models" | "appearance" | null;
const hashSub = (): SettingsSub => {
  const h = location.hash.slice(1);
  return h === "skills" || h === "wiser" || h === "podcast" || h === "models" || h === "appearance" ? h : null;
};

export function Settings() {
  const bs = use(library);
  const pr = use(prefs);
  const [sub, setSub] = useState<SettingsSub>(() => hashSub());
  const [est, setEst] = useState<{ usage?: number; quota?: number } | null>(null);
  useEffect(() => {
    navigator.storage?.estimate?.().then(setEst).catch(() => {});
  }, [bs.length]);
  useEffect(() => {
    const syncHash = () => setSub(hashSub());
    addEventListener("hashchange", syncHash);
    addEventListener("popstate", syncHash);
    const id = location.hash.slice(1);
    if (id && !hashSub()) document.getElementById(id)?.scrollIntoView();
    return () => { removeEventListener("hashchange", syncHash); removeEventListener("popstate", syncHash); };
  }, []);
  const openSub = (next: SettingsSub) => {
    if (next) {
      history.pushState({ settingsSub: next }, "", `${BASE}/settings#${next}`);
      setSub(next);
      scrollTo(0, 0);
    } else if (history.state?.settingsSub) {
      history.back();
    } else {
      history.replaceState(null, "", `${BASE}/settings`);
      setSub(null);
      scrollTo(0, 0);
    }
  };
  const day = new Date().toISOString().slice(0, 10);

  if (sub) {
    return (
      <section class="page settings">
        <div class="set-subhead">
          <button type="button" class="link" onClick={() => openSub(null)}>← {t("settings.title")}</button>
        </div>
        {sub === "skills" && <div class="setcard"><SkillsSettings /></div>}
        {sub === "wiser" && <div class="setcard"><WiserSettings /></div>}
        {sub === "podcast" && <div class="setcard"><PodcastSettings /></div>}
        {sub === "models" && <div class="setcard"><OnDevice /></div>}
        {sub === "appearance" && (
          <div class="setcard">
            <h2>{t("settings.appearanceHeading")}</h2>
            <p class="muted small">{t("settings.appearanceBody")}</p>
            <div class="row" style="margin-bottom:12px">
              {(["auto", "light", "sepia", "dark"] as const).map(th => (
                <button key={th} type="button" class={`chip ${pr.theme === th ? "on" : ""}`} onClick={() => setPrefs({ theme: th })}>
                  {{ auto: t("reader.auto"), light: t("reader.light"), sepia: t("reader.sepia"), dark: t("reader.dark") }[th]}
                </button>
              ))}
            </div>
            <BgPicker />
          </div>
        )}
      </section>
    );
  }

  return (
    <section class="page settings">
      <h1>{t("settings.title")}</h1>
      <div class="setcard">
        <label class="row lang">{t("settings.language")}{" "}
          <select value={lang} onChange={e => setLang((e.target as HTMLSelectElement).value as Lang)}>
            {LANGS.map(l => <option key={l} value={l}>{{ en: "English", es: "Español" }[l]}</option>)}
          </select>
        </label>
        <h2>{t("settings.libraryHeading")}</h2>
        <p>{est?.usage != null ? t("settings.libraryUsed", { n: bs.length, size: mb(est.usage) }) : t("settings.library", { n: bs.length })}</p>
      </div>
      <div class="setcard"><Devices /></div>
      <div class="setcard"><AiKey /></div>
      <div class="setcard setnav" role="navigation" aria-label={t("settings.title")}>
        <button type="button" class="setnav-row" onClick={() => openSub("skills")}>
          <span class="tx"><b>{t("skills.heading")}</b><small class="muted">{t("settings.navSkillsDesc")}</small></span>
          <span class="chev" aria-hidden="true">›</span>
        </button>
        <button type="button" class="setnav-row" onClick={() => openSub("wiser")}>
          <span class="tx"><b>{t("wiser.set.heading")}</b><small class="muted">{t("settings.navWiserDesc")}</small></span>
          <span class="chev" aria-hidden="true">›</span>
        </button>
        <button type="button" class="setnav-row" onClick={() => openSub("podcast")}>
          <span class="tx"><b>{t("settings.podcastHeading")}</b><small class="muted">{t("settings.podcastDesc")}</small></span>
          <span class="chev" aria-hidden="true">›</span>
        </button>
        <button type="button" class="setnav-row" onClick={() => openSub("models")}>
          <span class="tx"><b>{t("settings.onDeviceHeading")}</b><small class="muted">{t("settings.navModelsDesc")}</small></span>
          <span class="chev" aria-hidden="true">›</span>
        </button>
        <button type="button" class="setnav-row" onClick={() => openSub("appearance")}>
          <span class="tx"><b>{t("settings.appearanceHeading")}</b><small class="muted">{t("settings.navAppearanceDesc")}</small></span>
          <span class="chev" aria-hidden="true">›</span>
        </button>
      </div>
      <div class="setcard" id="backup">
        <h2>{t("settings.backupHeading")}</h2>
        <p class="muted">{t("settings.backupBody")}</p>
        <div class="row">
          <button class="btn" onClick={async () => { try { save(await books.call<Blob>("backup"), `vicaria-backup-${day}.zip`); } catch (e) { toast(t("settings.backupFailed", { error: (e as Error).message })); } finally { progressStore.set(null); } }}>{t("settings.saveBackup")}</button>
          <label class="btn ghost">{t("settings.restoreBackup")}<input type="file" accept=".zip,application/zip" hidden onChange={async e => {
            const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return;
            try { const buf = await f.arrayBuffer(); const r = await books.call<{ books: number; ops: number }>("restore", [buf], [buf]); setLibrary(await listBooks()); toast(t("settings.restored", { books: r.books, ops: r.ops })); }
            catch (x) { toast((x as Error).message); } finally { progressStore.set(null); }
          }} /></label>
          <button class="btn ghost" onClick={async () => save(await books.call<Blob>("markdown", [fullLabels()]), `vicaria-highlights-${day}.zip`)}>{t("settings.exportMarks")}</button>
        </div>
        <Previous />
        <Removed />
      </div>
      <div class="setcard">
        <h2>{t("settings.aboutHeading")}</h2>
        <p class="muted">{t("settings.about", { version: VERSION })}</p>
        <div class="row">
          <button class="btn ghost" onClick={async () => { const r = await checkForUpdate(); if (r === "latest") toast(t("settings.latest")); else if (r === "found" && !isNative()) toast(t("settings.updating")); }}>{t("settings.checkUpdates")}</button>
          <a class="btn ghost" href={issueUrl(currentReport())} target="_blank" rel="noopener">{t("settings.feedback")}</a>
          <Link class="btn ghost" href="/privacy">{t("privacy.link")}</Link>
        </div>
        <BeforeUpdate />
      </div>
    </section>
  );
}

function BookRow({ b }: { b: LibraryBook }) {
  const [sure, setSure] = useState(false);
  return <li><span><b>{b.title}</b> <span class="muted">{b.author} · {mb(b.size)}</span></span>
    {sure ? <span class="row"><button class="btn danger" onClick={() => removeWithUndo(b)}>{t("settings.remove")}</button><button class="link" onClick={() => setSure(false)}>{t("settings.cancel")}</button></span>
      : <button class="link" onClick={() => setSure(true)}>{t("settings.remove")}</button>}</li>;
}

export async function removeWithUndo(b: LibraryBook) {
  setLibrary(await books.call<LibraryBook[]>("trash", [b.id]));
  removedTick.set(removedTick.get() + 1);
  toast(t("settings.removed", { title: b.title }), { action: { label: t("settings.undo"), run: async () => { const r = await books.call<{ books: LibraryBook[] }>("restoreBook", [b.id]); setLibrary(r.books); removedTick.set(removedTick.get() + 1); } }, ms: 8000 });
}
const removedTick = store(0);
interface Trashed { id: string; title: string; author: string; at: number }
// Recently removed: books keep their file (and their marks) for 30 days
function Removed() {
  const tick = use(removedTick);
  const [l, setL] = useState<Trashed[]>([]);
  useEffect(() => { books.call<Trashed[]>("trashList").then(setL).catch(() => {}); }, [tick]);
  if (!l.length) return null;
  const left = (item: Trashed) => Math.max(1, 30 - Math.floor((Date.now() - item.at) / 86400_000));
  return <>
    <h2>{t("settings.recentlyRemoved")}</h2>
    <p class="muted">{t("settings.removedBody")}</p>
    <ul class="manage">{l.map(item => <li key={item.id}><span><b>{item.title}</b> <span class="muted">{item.author} · {t("settings.daysLeft", { n: left(item) })}</span></span>
      <span class="row"><button class="link" onClick={async () => { const r = await books.call<{ books: LibraryBook[] }>("restoreBook", [item.id]); setLibrary(r.books); removedTick.set(removedTick.get() + 1); toast(t("settings.bookBack", { title: item.title })); }}>{t("settings.restore")}</button>
      <button class="link danger" onClick={async () => { setL(await books.call<Trashed[]>("deleteForever", [item.id])); }}>{t("settings.deleteNow")}</button></span></li>)}</ul>
  </>;
}

interface Report { at: number; books: { old: string; title: string }[]; failed: { old: string; reason: string }[]; highlights: { total: number; placed: number; missed: { book: string; quote: string }[] } }
function Previous() {
  const [r, setR] = useState<Report | null>(null);
  useEffect(() => { books.call<Report | null>("legacyReport").then(setR).catch(() => {}); }, []);
  if (!r) return null;
  const h = r.highlights;
  return <>
    <h2>{t("settings.previousHeading")}</h2>
    <p class="muted">{t("settings.previous", {
      date: new Date(r.at).toLocaleDateString(undefined, { dateStyle: "long" }),
      n: r.books.length,
      placed: h.placed,
      total: h.total,
      failed: r.failed.length ? " " + t("settings.previousMissing", { n: r.failed.length, names: r.failed.map(f => f.old).join(", ") }) : "",
    })}</p>
    {h.missed.length > 0 && <details><summary>{t("settings.missed", { n: h.missed.length })}</summary>
      <ul class="missed">{h.missed.map((m, i) => <li key={i}><b>{m.book}</b>: “{m.quote}”</li>)}</ul></details>}
  </>;
}

// The copy of the library saved before the last upgrade: brings back any change that went missing, adds nothing twice
function BeforeUpdate() {
  const [snap, setSnap] = useState<{ at: number } | null>(null);
  useEffect(() => { import("../core/snapshots").then(m => m.latestSnapshot()).then(setSnap).catch(() => {}); }, []);
  if (!snap) return null;
  const when = new Date(snap.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const [before, after] = tparts("settings.snapshot", "restore", { when });
  return (
    <p class="muted small">{before}<button class="link" onClick={async () => {
        const n = await (await import("../core/snapshots")).restoreLatest().catch(() => null);
        toast(n === null ? t("settings.badSnapshot") : n ? t("settings.broughtBack", { n }) : t("settings.nothingMissing"));
      }}>{t("settings.bringBack")}</button>{after}
    </p>
  );
}

// The reader's own key for asking about books, for any of the providers in ROUTES. It stays on this device: never
// synced, never in a backup.
function AiKey() {
  const [id, setId] = useState(() => {
    const a = activeRoute()?.route.id;
    return a && ROUTES.some(x => x.id === a) ? a : ROUTES[0].id;
  });
  const [, bump] = useState(0), again = () => bump(n => n + 1);
  const r = routeById(id)!, has = hasKey(id), using = activeRoute()?.route.id === id;
  const [val, setVal] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [state, setState] = useState<string>("");
  const [localTools, setLocalTools] = useState<DetectedLocalTool[]>([]);
  const activeLocal = getLocalEnabled();
  useEffect(() => { void detectLocalTools().then(setLocalTools); }, []);
  // coming back from OpenRouter's sign-in with a code in the address
  useEffect(() => {
    const code = orPending(); if (!code) return;
    setId("openrouter"); setState(t("settings.checking"));
    orFinish(code).then(k => { history.replaceState(history.state, "", `${BASE}/settings#ai`); if (k) { setKey("openrouter", k); setActive("openrouter"); setState(t("settings.keyAccepted", { name: "OpenRouter" })); again(); } else setState(t("settings.signInFailed")); });
  }, []);
  async function learnModels(route: Route, k: string) {
    const ids = await listModels(route, k).catch(() => []); setModels(ids);
    const pick = pickModel(ids, route.model, route.cheap);
    if (pick && pick !== route.model) { setModel(route.id, pick); again(); }
  }
  const check = async (k: string, targetId = id) => {
    const route = routeById(targetId)!;
    setState(t("settings.checking"));
    try {
      await stream(route, k, [{ role: "user", content: "Reply with the single word OK." }], { maxTokens: 16 });
      setState(t("settings.keyAccepted", { name: route.name })); void learnModels(route, k); return true;
    }
    catch (e) { setState(e instanceof AiError ? e.message : t("settings.keyUnchecked")); return false; }
  };
  const add = async (k: string) => {
    const guessed = detectRouteFromKey(k);
    const target = guessed ?? id;
    if (guessed && guessed !== id) setId(guessed);
    if (await check(k, target)) { setKey(target, k); setActive(target); setVal(""); again(); }
  };
  return (
    <>
      <h2 id="ai">{t("settings.aiHeading")}</h2>
      {localTools.length > 0 && (
        <div class="local-ai">
          <p class="small"><b>{t("settings.localAiTitle")}</b> <span class="muted">{t("settings.localAiBody")}</span></p>
          <div class="row">
            {localTools.map(tool => {
              const on = activeRoute()?.route.id === tool.id;
              return (
                <button key={tool.id} type="button" class={`chip ${on ? "on" : ""}`} title={tool.detail} onClick={() => {
                  if (on && activeLocal === tool.id) setLocalEnabled("");
                  else setLocalEnabled(tool.id, tool.model);
                  again();
                }}>{on ? "✓ " : ""}{tool.name}</button>
              );
            })}
          </div>
        </div>
      )}
      <p class="muted">{t("settings.aiBody", { name: r.name })}</p>
      <label class="row">{t("settings.provider")} <select value={id} onChange={e => { setId((e.target as HTMLSelectElement).value); setVal(""); setState(""); setModels([]); }}>
        {ROUTES.slice(0, 2).map(x => <option key={x.id} value={x.id}>{hasKey(x.id) ? "✓ " : ""}{x.name}</option>)}
        <optgroup label={t("settings.direct")}>{ROUTES.slice(2).map(x => <option key={x.id} value={x.id}>{hasKey(x.id) ? "✓ " : ""}{x.name}</option>)}</optgroup>
      </select></label>
      {has ? (
        <div class="row">
          <span>{t("settings.keyAdded", { name: r.name })}{using ? ` ${t("settings.inUse")}` : ""}</span>
          {!using && <button class="btn ghost" onClick={() => { setActive(id); again(); }}>{t("settings.useThis")}</button>}
          <button class="btn ghost" onClick={() => check(getKey(id))}>{t("settings.checkKey")}</button>
          <button class="link danger" onClick={() => { setKey(id, ""); setState(""); again(); }}>{t("settings.removeKey")}</button>
        </div>
      ) : (
        <form class="row" onSubmit={e => { e.preventDefault(); const k = val.trim(); if (k) void add(k); }}>
          <input type="password" autocomplete="off" spellcheck={false} placeholder={t("settings.keyPlaceholder", { name: r.name })} aria-label={t("settings.keyPlaceholder", { name: r.name })} value={val} onInput={e => {
            const v = (e.target as HTMLInputElement).value;
            setVal(v);
            const g = detectRouteFromKey(v);
            if (g && g !== id) setId(g);
          }} />
          <button class="btn" disabled={!val.trim()}>{t("settings.addKey")}</button>
          <a href={r.keyUrl} target="_blank" rel="noopener">{t("settings.getKey")}</a>
        </form>
      )}
      {id === "openrouter" && !has && !isNative() && <p><button class="btn ghost" onClick={() => void orStart(location.origin + BASE + "/settings")}>{t("settings.signInOpenRouter")}</button> <span class="muted small">{t("settings.signInBody")}</span></p>}
      {has && <label class="field">{t("settings.model")}
        <input type="text" list="aimodels" spellcheck={false} key={r.model} defaultValue={r.model} onBlur={e => { setModel(id, (e.target as HTMLInputElement).value); again(); }} />
        <datalist id="aimodels">{models.map(m => <option key={m} value={m} />)}</datalist>
      </label>}
      {state && <p class="muted small" role="status">{state}</p>}
    </>
  );
}

function SkillsSettings() {
  const [list, setList] = useState<Skill[]>(() => loadSkills(lang));
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [idea, setIdea] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [listening, setListening] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const ai = activeRoute();
  useEffect(() => onSkills(() => setList(loadSkills(lang))), []);

  const draftFrom = async (text: string) => {
    if (!ai || !text.trim() || drafting) return;
    setDrafting(true);
    try {
      const d = await draftSkillFromIdea(ai.route, ai.key, text, lang);
      setName(d.name);
      setPrompt(d.prompt);
      setIdea("");
      toast(t("skills.draftReady"));
    } catch (err) {
      toast((err as Error).message || t("chat.somethingWrong"));
    } finally {
      setDrafting(false);
    }
  };

  const speakSkill = async () => {
    const v = await import("../ai/voice");
    if (listening) { setListening(false); return; }
    const loc = navigator.language || "en-US";
    const sup = v.voiceSupport();
    if (sup !== "none") {
      const mode = await v.voiceMode(loc);
      if (mode.kind !== "none") {
        let finalSpoken = "";
        setListening(true);
        const rec = v.listen(loc, mode, {
          text: txt => { finalSpoken = txt; setIdea(txt); },
          end: err => {
            setListening(false);
            if (err && err !== "aborted") toast(v.voiceError(err));
            else if (finalSpoken.trim() && ai) void draftFrom(finalSpoken);
          },
        });
        if (!rec) setListening(false);
        return;
      }
    }
    // Fallback to Whisper recording when browser speech recognition is absent
    const wh = await import("../ai/whisper");
    if (!wh.canRecord()) { toast(t("skills.voiceUnavailable")); return; }
    setListening(true);
    try {
      const rec = await wh.record();
      toast(t("skills.voiceListening"));
      setTimeout(async () => {
        try {
          const text = await wh.transcribe(await rec.stop(), "auto");
          setListening(false);
          if (text.trim()) { setIdea(text); if (ai) void draftFrom(text); }
          else toast(t("chat.nothingHeard"));
        } catch {
          setListening(false);
          toast(t("chat.dictationFailed"));
        }
      }, 6500);
    } catch {
      setListening(false);
      toast(t("skills.voiceUnavailable"));
    }
  };

  return (
    <div class="skills-set">
      <h2>{t("skills.heading")}</h2>
      <p class="muted small">{t("skills.body")}</p>
      {ai && (
        <form class="row skill-creator" onSubmit={async e => {
          e.preventDefault();
          await draftFrom(idea);
        }}>
          <input value={idea} maxLength={400} placeholder={t("skills.creatorPlaceholder")} aria-label={t("skills.creatorPlaceholder")} onInput={e => setIdea((e.target as HTMLInputElement).value)} />
          <button type="button" class={`chip ${listening ? "on" : ""}`} aria-label={t("skills.voiceBtn")} title={t("skills.voiceBtn")} onClick={() => void speakSkill()}>
            {listening ? `⏹ ${t("voice.stop")}` : `🎙️ ${t("skills.voiceBtn")}`}
          </button>
          <button type="submit" class="btn ghost" disabled={!idea.trim() || drafting}>{drafting ? t("skills.drafting") : t("skills.draftBtn")}</button>
        </form>
      )}
      {list.length > 0 ? (
        <ul class="skills-list">
          {list.map(sk => (
            <li key={sk.id}>
              {editing === sk.id ? (
                <div class="skill-edit">
                  <input value={sk.name} maxLength={48} aria-label={t("skills.nameLabel")}
                    onInput={e => setList(updateSkill(sk.id, { name: (e.target as HTMLInputElement).value }, lang))} />
                  <textarea rows={2} value={sk.prompt} maxLength={1200} aria-label={t("skills.promptLabel")}
                    onInput={e => setList(updateSkill(sk.id, { prompt: (e.target as HTMLTextAreaElement).value }, lang))} />
                  <button type="button" class="btn ghost small" onClick={() => setEditing(null)}>{t("marks.done")}</button>
                </div>
              ) : (
                <>
                  <span><b>{sk.name}</b> <span class="muted small">{sk.prompt.length > 90 ? sk.prompt.slice(0, 90) + "…" : sk.prompt}</span></span>
                  <span class="row">
                    <button type="button" class="link" onClick={() => setEditing(sk.id)}>{t("skills.edit")}</button>
                    <button type="button" class="link danger" onClick={() => setList(deleteSkill(sk.id, lang))}>{t("settings.remove")}</button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p class="muted small">{t("skills.empty")}</p>
      )}
      <form class="skill-add" onSubmit={e => {
        e.preventDefault();
        if (!name.trim() || !prompt.trim()) return;
        setList(addSkill(name, prompt, lang));
        setName("");
        setPrompt("");
      }}>
        <input value={name} maxLength={48} placeholder={t("skills.namePlaceholder")} aria-label={t("skills.nameLabel")} onInput={e => setName((e.target as HTMLInputElement).value)} />
        <textarea rows={2} value={prompt} maxLength={1200} placeholder={t("skills.promptPlaceholder")} aria-label={t("skills.promptLabel")} onInput={e => setPrompt((e.target as HTMLTextAreaElement).value)} />
        <div class="row">
          <button type="submit" class="btn" disabled={!name.trim() || !prompt.trim()}>{t("skills.add")}</button>
          <button type="button" class="link" onClick={() => setList(resetExampleSkills(lang))}>{t("skills.restoreExamples")}</button>
        </div>
      </form>
    </div>
  );
}

function PodcastSettings() {
  const read = () => {
    try {
      const r = JSON.parse(localStorage.getItem("vic:pod:prefs") || "{}") as { style?: string; tone?: string; duration?: string };
      return {
        style: (r.style === "duo" ? "duo" : "solo") as "solo" | "duo",
        tone: (r.tone === "conversational" || r.tone === "narrative" ? r.tone : "analytical") as "analytical" | "conversational" | "narrative",
        duration: (r.duration === "short" || r.duration === "long" ? r.duration : "medium") as "short" | "medium" | "long",
      };
    } catch { return { style: "solo" as const, tone: "analytical" as const, duration: "medium" as const }; }
  };
  const [p, setP] = useState(read);
  const save = (next: typeof p) => {
    setP(next);
    try { localStorage.setItem("vic:pod:prefs", JSON.stringify(next)); } catch { /* ignore */ }
  };
  return (
    <div>
      <h2>{t("settings.podcastHeading")}</h2>
      <p class="muted small">{t("settings.podcastDesc")}</p>
      <p class="small" style="margin:12px 0 6px"><b>Format</b></p>
      <div class="row" style="gap:6px;flex-wrap:wrap">
        <button type="button" class={`chip small ${p.style === "solo" ? "on" : ""}`} onClick={() => save({ ...p, style: "solo" })}>{t("podcast.styleSolo")}</button>
        <button type="button" class={`chip small ${p.style === "duo" ? "on" : ""}`} onClick={() => save({ ...p, style: "duo" })}>{t("podcast.styleDuo")}</button>
      </div>
      <p class="small" style="margin:12px 0 6px"><b>Duration</b></p>
      <div class="row" style="gap:6px;flex-wrap:wrap">
        <button type="button" class={`chip small ${p.duration === "short" ? "on" : ""}`} onClick={() => save({ ...p, duration: "short" })}>~3 min</button>
        <button type="button" class={`chip small ${p.duration === "medium" ? "on" : ""}`} onClick={() => save({ ...p, duration: "medium" })}>~6 min</button>
        <button type="button" class={`chip small ${p.duration === "long" ? "on" : ""}`} onClick={() => save({ ...p, duration: "long" })}>~12 min</button>
      </div>
      <p class="small" style="margin:12px 0 6px"><b>Tone</b></p>
      <div class="row" style="gap:6px;flex-wrap:wrap">
        <button type="button" class={`chip small ${p.tone === "analytical" ? "on" : ""}`} onClick={() => save({ ...p, tone: "analytical" })}>{t("podcast.toneAnalytical")}</button>
        <button type="button" class={`chip small ${p.tone === "conversational" ? "on" : ""}`} onClick={() => save({ ...p, tone: "conversational" })}>{t("podcast.toneConversational")}</button>
        <button type="button" class={`chip small ${p.tone === "narrative" ? "on" : ""}`} onClick={() => save({ ...p, tone: "narrative" })}>{t("podcast.toneNarrative")}</button>
      </div>
    </div>
  );
}
