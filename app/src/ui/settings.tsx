import "../core/i18n-more";
import { Icon, ICON } from "./icons";
import { useEffect, useRef, useState } from "preact/hooks";
import { books, library, use, toast, setLibrary, progressStore, store, BASE, prefs, setPrefs } from "./state";
import { BgPicker } from "./bg-picker";
import { useDictation } from "./mic";
import { listBooks, type LibraryBook } from "../core/read";
import { checkForUpdate, VERSION } from "./updates";
import { fullLabels } from "./marks-ui";
import { Devices } from "./sync-ui";
import { OnDevice } from "./ondevice";
import { WiserSettings } from "./wiser-settings";
import { ROUTES, LOCAL_ROUTES, getKey, setKey, hasKey, setModel, setActive, routeById, activeRoute, listModelInfo, listLocalModels, cachedModels, saveModels, modelsFresh, pickModel, pickPlanModel, stream, AiError, detectRouteFromKey, detectLocalTools, getLocalEnabled, setLocalEnabled, type Route, type DetectedLocalTool, type ModelInfo } from "../ai/providers";
import { CHATGPT } from "../ai/providers";
import { USAGE_URL, chatgptAvailable, chatgptStatus, chatgptModels, signInChatGPT, signOutChatGPT, cancelSignIn, type ChatGPTStatus } from "../ai/chatgpt";
import { startConnect as orStart, nativeConnect as orNativeConnect, cancelNativeConnect as orNativeCancel, openExternal, pendingCode as orPending, finishConnect as orFinish } from "../ai/openrouter";
import { isNative } from "./nativeupdate";
import { Link } from "./app";
import { loadSkills, addSkill, updateSkill, deleteSkill, restoreSkill, resetExampleSkills, draftSkillFromIdea, onSkills, type Skill } from "../ai/skills";
import { t, tparts, lang, setLang, LANGS, type Lang } from "../core/i18n";
import { howMany } from "../core/kinds";
import { readDoc } from "../core/docs";

// each mark's kept mental models, by name in the reader's language, for the Markdown export's [[links]]
async function modelLinks(): Promise<Record<string, string[]>> {
  const { asTies, splitKey, modelInfo, setOwnModels } = await import("../core/tree");
  setOwnModels(readDoc("mymodels"));
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(asTies(readDoc("ties")))) {
    if (v.s !== "kept") continue;
    const { mark, model } = splitKey(k), name = modelInfo(model, lang === "es" ? "es" : "en")?.name;
    if (name) (out[mark] ??= []).push(name);
  }
  return out;
}

const save = (blob: Blob, name: string) => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
const mb = (n: number) => (n / 1e6).toFixed(n > 1e8 ? 0 : 1) + " MB";

type SettingsSub = "skills" | "wiser" | "models" | "appearance" | null;
const hashSub = (): SettingsSub => {
  const h = location.hash.slice(1);
  return h === "skills" || h === "wiser" || h === "models" || h === "appearance" ? h : null;
};

// the chapter close (src/ui/chapter-close.tsx) can be turned off from the card itself; this turns it back on
function ChapterCloseSetting() {
  const [on, setOn] = useState(() => { try { return localStorage.getItem("vic:close:off") !== "1"; } catch { return true; } });
  return <label class="row check"><input type="checkbox" checked={on} onChange={e => { const v = (e.target as HTMLInputElement).checked; setOn(v); try { localStorage.setItem("vic:close:off", v ? "0" : "1"); } catch { /* ignore */ } }} /> {t("close.setting")}</label>;
}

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
          <button type="button" class="icon" aria-label={t("settings.back")} onClick={() => openSub(null)}><Icon d={ICON.back} size={24} /></button>
          <h1>{{ skills: t("skills.heading"), wiser: t("wiser.set.heading"), models: t("settings.onDeviceHeading"), appearance: t("settings.appearanceHeading") }[sub]}</h1>
        </div>
        {sub === "skills" && <div class="setcard"><SkillsSettings /></div>}
        {sub === "wiser" && <div class="setcard"><WiserSettings /></div>}
        {sub === "models" && <div class="setcard"><OnDevice /></div>}
        {sub === "appearance" && (
          <div class="setcard">
            <p class="muted small">{t("settings.appearanceBody")}</p>
            <div class="seg" style="margin-bottom:14px">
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
        <ChapterCloseSetting />
        <h2>{t("settings.libraryHeading")}</h2>
        <p>{est?.usage != null ? t("settings.libraryUsed", { what: howMany(bs), size: mb(est.usage) }) : t("settings.library", { what: howMany(bs) })}</p>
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
          <button class="btn" onClick={async () => { try { save(await books.call("backup"), `vicaria-backup-${day}.zip`); } catch (e) { toast(t("settings.backupFailed", { error: (e as Error).message })); } finally { progressStore.set(null); } }}>{t("settings.saveBackup")}</button>
          <label class="btn ghost">{t("settings.restoreBackup")}<input type="file" accept=".zip,application/zip" hidden onChange={async e => {
            const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return;
            try { const r = await books.call("restore", [f]); setLibrary(await listBooks()); toast(t("settings.restored", { books: r.books, ops: r.ops })); }
            catch (x) { toast((x as Error).message); } finally { progressStore.set(null); }
          }} /></label>
          <button class="btn ghost" onClick={async () => save(await books.call("markdown", [fullLabels(), await modelLinks()]), `vicaria-highlights-${day}.zip`)}>{t("settings.exportMarks")}</button>
        </div>
        <Previous />
      </div>
      <Removed />
      <div class="setcard">
        <h2>{t("settings.aboutHeading")}</h2>
        <p class="muted">{t("settings.about", { version: VERSION })}</p>
        <div class="row">
          <button class="btn ghost" onClick={async () => { const r = await checkForUpdate(); if (r === "latest") toast(t("settings.latest")); else if (r === "found" && !isNative()) toast(t("settings.updating")); }}>{t("settings.checkUpdates")}</button>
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
  setLibrary(await books.call("trash", [b.id]));
  removedTick.set(removedTick.get() + 1);
  toast(t("settings.removed", { title: b.title }), { action: { label: t("settings.undo"), run: async () => { const r = await books.call("restoreBook", [b.id]); setLibrary(r.books); removedTick.set(removedTick.get() + 1); } }, ms: 8000 });
}
const removedTick = store(0);
interface Trashed { id: string; title: string; author: string; at: number }
// Recently removed: books keep their file (and their marks) for 30 days
function Removed() {
  const tick = use(removedTick);
  const [l, setL] = useState<Trashed[]>([]);
  useEffect(() => { books.call("trashList").then(setL).catch(() => {}); }, [tick]);
  if (!l.length) return null;
  const left = (item: Trashed) => Math.max(1, 30 - Math.floor((Date.now() - item.at) / 86400_000));
  return <details class="setcard" id="deleted-books">
    <summary><b>{t("settings.recentlyRemoved")}</b> <span class="muted">{t("settings.deletedCount", { n: l.length })}</span></summary>
    <p class="muted">{t("settings.removedBody")}</p>
    <ul class="manage">{l.map(item => <li key={item.id}><span><b>{item.title}</b> <span class="muted">{item.author} · {t("settings.daysLeft", { n: left(item) })}</span></span>
      <span class="row"><button class="link" onClick={async () => { const r = await books.call("restoreBook", [item.id]); setLibrary(r.books); removedTick.set(removedTick.get() + 1); toast(t("settings.bookBack", { title: item.title })); }}>{t("settings.restore")}</button>
      <button class="link danger" onClick={async () => { setL(await books.call("deleteForever", [item.id])); }}>{t("settings.deleteNow")}</button></span></li>)}</ul>
  </details>;
}

type Report = import("../core/legacy").LegacyReport;
function Previous() {
  const [r, setR] = useState<Report | null>(null);
  useEffect(() => { books.call("legacyReport").then(setR).catch(() => {}); }, []);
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

// One model menu, for a key or a plan: the provider's own list, never a typed name. While the list comes it shows the
// model in use (a plan not yet asked shows "its usual model"), and a list that cannot be had offers to try again.
type ListState = "ok" | "loading" | "failed";
function ModelMenu({ id, field, models, list, retry, again }: { id: string; field: string; models: ModelInfo[]; list: ListState; retry: () => void; again: () => void }) {
  const r = routeById(id)!, listed = models.some(m => m.id === r.model);
  const usual = LOCAL_ROUTES.some(x => x.id === id && x.model === r.model) || !r.model;
  const label = (m: ModelInfo) => `${m.name}${m.vision === false ? ` · ${t("settings.textOnly")}` : ""}`;
  return (
    <>
      <label for={field}>{t("settings.model")}</label>
      <select id={field} aria-label={t("settings.model")} value={r.model} aria-busy={list === "loading"} disabled={!models.length && list === "loading"} onChange={e => { setModel(id, (e.target as HTMLSelectElement).value); again(); }}>
        {!listed && <option value={r.model}>{usual ? t("settings.planUsual") : r.model}{list === "loading" ? ` (${t("settings.modelsLoading")})` : ""}</option>}
        {models.map(m => <option key={m.id} value={m.id}>{label(m)}</option>)}
      </select>
      {list === "failed" && !models.length && <button type="button" class="link small" onClick={retry}>{t("settings.modelsRetry")}</button>}
    </>
  );
}


// Sign in with ChatGPT (ai/chatgpt.ts): the reader's ChatGPT plan, no key, in the desktop and Android apps. The sign-in
// happens in the system browser; this waits for the reader to come back.
const WELCOMED = "vic:chatgpt:welcomed";
function ChatGPTPlan({ again }: { again: () => void }) {
  const [st, setSt] = useState<ChatGPTStatus | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [welcome, setWelcome] = useState(false); // once, after the first sign-in (OpenAI's rule for plan use)
  const [msg, setMsg] = useState("");
  const [models, setModels] = useState<ModelInfo[]>(() => cachedModels(CHATGPT.id));
  const [list, setList] = useState<ListState>("ok");
  async function learn() {
    setList("loading");
    const got = await chatgptModels().catch(() => [] as ModelInfo[]);
    if (!got.length) { setList("failed"); return; }
    setList("ok"); saveModels(CHATGPT.id, got); setModels(got);
    const r = routeById(CHATGPT.id)!, pick = pickPlanModel(got, r.model, r.cheap);
    if (pick !== r.model) setModel(CHATGPT.id, pick);
    again();
  }
  useEffect(() => { void chatgptStatus().then(x => { setSt(x); if (x.signedIn && !modelsFresh(CHATGPT.id)) void learn(); again(); }); }, []);
  if (!st) return null;
  const on = activeRoute()?.route.id === CHATGPT.id;
  if (!st.signedIn) return (
    <div class="row">
      {waiting
        ? <><span class="muted small" role="status">{t("settings.chatgptWaiting")}</span><button type="button" class="link" onClick={() => { void cancelSignIn(); setWaiting(false); }}>{t("settings.cancelSignIn")}</button></>
        : <button type="button" class="btn" onClick={async () => {
            setWaiting(true); setMsg("");
            try { const s2 = await signInChatGPT(); setSt(s2); setActive(CHATGPT.id); void learn(); if (!localStorage.getItem(WELCOMED)) setWelcome(true); }
            catch (e) { const err = e as AiError; if (err.kind !== "cancelled") setMsg(err.message); }
            finally { setWaiting(false); again(); }
          }}>{t("settings.chatgptSignIn")}</button>}
      {msg && <p class="muted small" role="status">{msg}</p>}
    </div>
  );
  return (
    <>
      <div class="row">
        <button type="button" class={`chip ${on ? "on" : ""}`} aria-pressed={on} onClick={() => { setActive(on ? "" : CHATGPT.id); again(); }}>{on ? "✓ " : ""}{t("settings.usePlan", { name: "ChatGPT" })}</button>
        {(st.name || st.email) && <span class="muted small">{t("settings.chatgptAs", { who: st.name || st.email || "" })}</span>}
        <button type="button" class="link small" onClick={async () => { await signOutChatGPT(); setSt({ signedIn: false }); saveModels(CHATGPT.id, []); setModels([]); again(); }}>{t("settings.signOut")}</button>
      </div>
      {on && <div class="row"><ModelMenu id={CHATGPT.id} field="gptmodel" models={models} list={list} retry={() => void learn()} again={again} /></div>}
      {on && <p class="muted small">{t("settings.chatgptNote")}</p>}
      {welcome && (
        <div class="notice" role="dialog" aria-labelledby="gpt-welcome">
          <b id="gpt-welcome">{t("settings.chatgptWelcomeTitle")}</b>
          <p class="small">{t("settings.chatgptWelcome")} <a href={USAGE_URL} target="_blank" rel="noopener noreferrer">{t("chat.manageUsage")}</a></p>
          <button type="button" class="btn" onClick={() => { localStorage.setItem(WELCOMED, "1"); setWelcome(false); }}>{t("settings.gotIt")}</button>
        </div>
      )}
    </>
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
  const [models, setModels] = useState<ModelInfo[]>(() => cachedModels(id));
  // the model is always chosen from the provider's own list, never typed: while the list comes it shows the model in
  // use, and a list that cannot be had offers to try again (a typed name was a way to get it wrong)
  const [list, setList] = useState<ListState>("ok");
  const [state, setState] = useState<string>("");
  const [orWaiting, setOrWaiting] = useState(false);
  const [localTools, setLocalTools] = useState<DetectedLocalTool[]>([]);
  const activeLocal = getLocalEnabled();
  useEffect(() => { void detectLocalTools().then(setLocalTools); }, []);
  // the plan in use, and the models it includes, asked of its own client (as T3 Code and Cursor do): the menu the
  // reader would see in that client, so a model the plan lacks is never offered
  const plan = localTools.find(x => activeRoute()?.route.id === x.id)?.id;
  const [planModels, setPlanModels] = useState<ModelInfo[]>([]);
  const [planList, setPlanList] = useState<ListState>("ok");
  async function learnPlan(pid: string) {
    setPlanList("loading");
    const got = await listLocalModels(pid).catch(() => [] as ModelInfo[]);
    if (!got.length) { setPlanList("failed"); return; }
    setPlanList("ok"); saveModels(pid, got); setPlanModels(got);
    const r = routeById(pid)!, pick = pickPlanModel(got, r.model, r.cheap);
    if (pick !== r.model) setModel(pid, pick);
    again();
  }
  useEffect(() => {
    if (!plan) return;
    setPlanModels(cachedModels(plan)); setPlanList("ok");
    if (!modelsFresh(plan)) void learnPlan(plan);
  }, [plan]);
  // coming back from OpenRouter's sign-in with a code in the address
  useEffect(() => {
    const code = orPending(); if (!code) return;
    setId("openrouter"); setState(t("settings.checking"));
    orFinish(code).then(k => { history.replaceState(history.state, "", `${BASE}/settings#ai`); if (k) { setKey("openrouter", k); setActive("openrouter"); setState(t("settings.keyAccepted", { name: "OpenRouter" })); again(); } else setState(t("settings.signInFailed")); });
  }, []);
  // the models this key can use, by name: shown from the last visit at once, refreshed quietly once a day
  async function learnModels(route: Route, k: string) {
    setList("loading");
    const list = await listModelInfo(route, k).catch(() => [] as ModelInfo[]);
    if (!list.length) { setList("failed"); return; }
    setList("ok"); saveModels(route.id, list); setModels(list);
    const pick = pickModel(list.map(m => m.id), routeById(route.id)!.model, route.cheap);
    if (pick && pick !== routeById(route.id)!.model) setModel(route.id, pick);
    again();
  }
  useEffect(() => {
    setModels(cachedModels(id)); setList("ok");
    if (hasKey(id) && !modelsFresh(id)) void learnModels(routeById(id)!, getKey(id));
  }, [id]);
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
  const connectOpenRouter = async () => {
    if (!isNative()) { void orStart(location.origin + BASE + "/settings"); return; }
    setOrWaiting(true); setState("");
    try {
      const k = await orNativeConnect();
      if (k) {
        setId("openrouter");
        setKey("openrouter", k);
        setActive("openrouter");
        setState(t("settings.keyAccepted", { name: "OpenRouter" }));
        void learnModels(routeById("openrouter")!, k);
        again();
      } else {
        setState(t("settings.signInFailed"));
      }
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (!msg.includes("denied")) setState(t("settings.signInFailed"));
    } finally {
      setOrWaiting(false);
    }
  };
  const hasOr = hasKey("openrouter");
  return (
    <>
      <h2 id="ai">{t("settings.aiHeading")}</h2>
      {(chatgptAvailable() || localTools.length > 0 || !hasOr) && <h3 class="small">{t("settings.plansHeading")}</h3>}
      {chatgptAvailable() && <ChatGPTPlan again={again} />}
      {!hasOr && (
        <div class="row" style="margin-top:.35rem">
          {orWaiting ? (
            <>
              <span class="muted small" role="status">{t("settings.openrouterWaiting")}</span>
              <button type="button" class="link" onClick={() => { void orNativeCancel(); setOrWaiting(false); }}>{t("settings.cancelSignIn")}</button>
            </>
          ) : (
            <button type="button" class="btn ghost" onClick={() => void connectOpenRouter()}>{t("settings.signInOpenRouter")}</button>
          )}
        </div>
      )}
      {!hasOr && <p class="muted small" style="margin-top:.2rem">{t("settings.openrouterHint")}</p>}
      {localTools.length > 0 && (
        <div class="row" role="group" aria-label={t("settings.yourPlans")}>
          {localTools.map(tool => {
            const on = activeRoute()?.route.id === tool.id;
            return (
              <button key={tool.id} type="button" class={`chip ${on ? "on" : ""}`} aria-pressed={on} title={tool.detail} onClick={() => {
                if (on && activeLocal === tool.id) setLocalEnabled("");
                else setLocalEnabled(tool.id, tool.model);
                again();
              }}>{on ? "✓ " : ""}{tool.id === "local-ollama" ? tool.name : t("settings.usePlan", { name: tool.name })}</button>
            );
          })}
        </div>
      )}
      {plan && <div class="row"><ModelMenu id={plan} field="planmodel" models={planModels} list={planList} retry={() => void learnPlan(plan)} again={again} /></div>}
      <details class="keys" open={!chatgptAvailable() || ROUTES.some(x => hasKey(x.id))}>
      <summary>{t("settings.orKey")}</summary>
      <label class="row">{t("settings.provider")} <select value={id} onChange={e => { setId((e.target as HTMLSelectElement).value); setVal(""); setState(""); }}>
        {ROUTES.slice(0, 2).map(x => <option key={x.id} value={x.id}>{hasKey(x.id) ? "✓ " : ""}{x.name}</option>)}
        <optgroup label={t("settings.direct")}>{ROUTES.slice(2).map(x => <option key={x.id} value={x.id}>{hasKey(x.id) ? "✓ " : ""}{x.name}</option>)}</optgroup>
      </select></label>
      {has ? (
        <div class="row">
          <ModelMenu id={id} field="aimodel" models={models} list={list} retry={() => void learnModels(r, getKey(id))} again={again} />
          {!using && <button class="btn ghost" onClick={() => { setActive(id); again(); }}>{t("settings.useThis")}</button>}
          <button class="link danger" onClick={() => { setKey(id, ""); saveModels(id, []); setModels([]); setState(""); again(); }}>{t("settings.removeKey")}</button>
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
          <a class="link" href={r.keyUrl} target="_blank" rel="noopener" onClick={e => { if (isNative()) { e.preventDefault(); void openExternal(r.keyUrl); } }}>{t("settings.getKey")}</a>
        </form>
      )}
      {state && <p class="muted small" role="status">{state}</p>}
      </details>
    </>
  );
}

function SkillsSettings() {
  const [list, setList] = useState<Skill[]>(() => loadSkills(lang));
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [idea, setIdea] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const ideaRef = useRef("");
  const ai = activeRoute();
  useEffect(() => onSkills(() => setList(loadSkills(lang))), []);

  const updateIdea = (next: string | ((prev: string) => string)) => {
    setIdea(prev => {
      const val = typeof next === "function" ? next(prev) : next;
      ideaRef.current = val;
      return val;
    });
  };

  const draftFrom = async (text: string) => {
    if (!ai || !text.trim() || drafting) return;
    setDrafting(true);
    try {
      const d = await draftSkillFromIdea(ai.route, ai.key, text, lang);
      setName(d.name);
      setPrompt(d.prompt);
      updateIdea("");
      toast(t("skills.draftReady"));
    } catch (err) {
      toast((err as Error).message || t("chat.somethingWrong"));
    } finally {
      setDrafting(false);
    }
  };

  const dictation = useDictation({
    text: idea,
    setText: updateIdea,
    done: () => {
      const spoken = ideaRef.current.trim();
      if (spoken && ai) void draftFrom(spoken);
    },
  });

  return (
    <div class="skills-set">
      <p class="muted small">{t("skills.body")}</p>
      {ai && (
        <form class="row skill-creator" onSubmit={async e => {
          e.preventDefault();
          await draftFrom(idea);
        }}>
          <input value={idea} maxLength={400} placeholder={t("skills.creatorPlaceholder")} aria-label={t("skills.creatorPlaceholder")} onInput={e => updateIdea((e.target as HTMLInputElement).value)} />
          {dictation.available && (
            <button type="button" class={`chip skill-mic ${dictation.listening ? "on" : ""}`} aria-pressed={dictation.listening} aria-label={t("skills.voiceBtn")} title={t("skills.voiceBtn")} onClick={() => void dictation.toggle()}>
              {dictation.listening
                ? <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor" /></svg>
                : <svg width="14" height="14" viewBox="0 0 18 18" aria-hidden="true"><rect x="6.5" y="2.2" width="5" height="8.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5" /><path d="M4.2 8.8a4.8 4.8 0 0 0 9.6 0M9 13.6v2.2M6.8 15.8h4.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>}
              <span>{dictation.listening ? t("chat.stop") : t("skills.voiceBtn")}</span>
            </button>
          )}
          <button type="submit" class="btn ghost" disabled={!idea.trim() || drafting}>{drafting ? t("skills.drafting") : t("skills.draftBtn")}</button>
        </form>
      )}
      {list.length > 0 ? (
        <ul class="skills-list">
          {list.map((sk, at) => (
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
                    <button type="button" class="link danger" onClick={() => { setList(deleteSkill(sk.id, lang)); toast(t("settings.removed", { title: sk.name }), { action: { label: t("settings.undo"), run: () => setList(restoreSkill(sk, at, lang)) }, ms: 8000 }); }}>{t("settings.remove")}</button>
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
