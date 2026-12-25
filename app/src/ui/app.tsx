import { useEffect, useState, useErrorBoundary } from "preact/hooks";
import { route, use, go, toasts, dismiss, BASE, books, setLibrary, library, progressStore } from "./state";
import { Library } from "./library";
import { Background, screen } from "./lazy";
import { ErrorScreen } from "./errors";
import { Icon, ICON } from "./icons";
import { listBooks } from "../core/read";
import { t } from "../core/i18n";

// the reader too: the library's first paint does not wait for it, and main.tsx starts fetching it at once when the
// page opened is a book
const Reader = screen<{ id: string }>(() => import("./reader").then(m => m.Reader));
// what the first render needs in hand: on a book, the reader (so the page does not draw an empty frame first)
export const screenReady = (path: string) => /\/book\/[0-9a-f]{16}/.test(path) ? Reader.preload() : Promise.resolve();
const Discover = screen(() => import("./discover").then(m => m.Discover));
const Places = screen(() => import("./places").then(m => m.Places));
const Ideas = screen(() => import("./ideas").then(m => m.Ideas));
const Settings = screen(() => import("./settings").then(m => m.Settings));
const Wiser = screen(() => import("./wiser").then(m => m.Wiser));
const Privacy = screen(() => import("./privacy").then(m => m.Privacy));

export function Link(p: { href: string; class?: string; children: preact.ComponentChildren; label?: string; replace?: boolean }) {
  return <a href={BASE + p.href} class={p.class} aria-label={p.label} onClick={e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); if (route.get() !== p.href) { go(p.href, p.replace); scrollTo(0, 0); } else scrollTo({ top: 0, behavior: "smooth" }); }}>{p.children}</a>;
}

const TABS = [["library", "/", "shelf"], ["discover", "/discover", "discover"], ["ideas", "/ideas", "ideas"], ["places", "/places", "bookmark"], ["wiser", "/wiser", "wiser"]] as const;

export function App() {
  const r = use(route);
  const ts = use(toasts);
  const pr = use(progressStore);
  const [crash, resetCrash] = useErrorBoundary();
  const [noStorage, setNoStorage] = useState(false);
  useEffect(() => {
    if (location.hash.startsWith("#pair=")) void import("./sync-ui").then(m => m.pickUpPairLink()).catch(console.warn);
    listBooks().then(bs => { if (bs.length || !library.get().length) setLibrary(bs); }).catch(() => setNoStorage(true)).finally(() => { void import("./updates").then(m => m.afterOpen()).catch(() => {}); });
    void import("./updates").then(m => m.setupUpdates()).catch(() => {});
    const idle = (window as unknown as { requestIdleCallback?: (f: () => void) => void }).requestIdleCallback || ((f: () => void) => setTimeout(f, 300));
    idle(async () => {
      void import("./now-playing").catch(() => {}); // the player: it shows itself when something sounds or could
      for (const S of [Reader, Ideas, Places, Discover, Settings, Privacy, Wiser]) void S.preload();
      books.warm();
      await import("./legacy-move").then(async m => { await m.moveLegacy(); void m.freshen().catch(console.warn); }).catch(console.warn);
      if (localStorage.getItem("vic:bg")) void import("./background").then(m => m.applySyncedBg()).catch(() => {});
      import("../core/docs").then(m => m.startDocs()).catch(e => console.warn("docs", e)); // shelves, review, links...: log to local copy
      if (localStorage.getItem("vic:wiser:notify")) import("../wiser/notify").then(m => m.start()).catch(() => {}); // the optional daily reminder
      if (localStorage.getItem("xsync")) import("./sync-ui").then(m => m.startSync()).catch(() => {}); // only on a paired device; loads sync code then
      // models the reader asked for: an interrupted download resumes (the code loads only if there is one)
      if (localStorage.getItem("vicaria.models.wanted")) import("../models/client").then(m => m.checkModels()).catch(() => {});
      setTimeout(() => books.call("compact").catch(e => console.warn("compact", e)), 2000); // pack the mark log so big libraries stay fast to read, after start-up settles
    });
    // Android's system bars, before anything is drawn under them (MainActivity tells every later change)
    const bars = (window as unknown as { VicariaInsets?: { get(): string } }).VicariaInsets;
    try { bars?.get().split(",").forEach((v, k) => { if (+v >= 0) document.documentElement.style.setProperty(["--vic-sat", "--vic-sab", "--vic-sal", "--vic-sar"][k], `${+v}px`); }); } catch { /* an older shell */ }
    void import("./intake").then(m => m.takeIn()).catch(console.warn);
  }, []);
  // while someone types, the tabs give their room to the keyboard. They come back only after the tap that ended the typing:
  // brought back as the finger went down, they moved the button that finger was on, and the tap was lost
  useEffect(() => {
    const cl = document.documentElement.classList, field = (e: EventTarget | null) => e instanceof HTMLElement && e.matches("textarea,input:not([type=checkbox],[type=radio],[type=range],[type=file])");
    let timer = 0;
    addEventListener("focusin", e => { if (field(e.target)) { clearTimeout(timer); cl.add("typing"); import("./keyboard").catch(() => {}); } });
    // Safari says nothing when a field leaves the page with its card: the tap or the key that closed it is the sign
    for (const over of ["focusout", "click", "keyup"]) addEventListener(over, () => { clearTimeout(timer); timer = window.setTimeout(() => { if (!field(document.activeElement)) cl.remove("typing"); }, 350); }, true);
  }, []);
  useEffect(() => { if (pr && pr.done >= pr.total) setTimeout(() => progressStore.set(null), 800); }, [pr]);

  const m = r.match(/^\/book\/([0-9a-f]{16})/);
  const known = r === "/" || r === "/index.html" || /^\/(discover|settings|places|ideas|privacy|wiser)(\/|$)/.test(r);
  const tab = m ? "read" : r.startsWith("/discover") ? "discover" : r.startsWith("/settings") ? "settings" : r.startsWith("/places") ? "places" : r.startsWith("/ideas") ? "ideas" : r.startsWith("/wiser") ? "wiser" : r.startsWith("/privacy") ? "privacy" : "library";
  return (
    <>
      {!m && <Background textShown appWideOnly />}
      {!m && (
        <header class="bar" data-tab={tab}>
          <Link href="/" class="brand" replace={tab !== "library"}>
            <img class="brand-mark" src={`${BASE}/icons/favicon.svg`} width={24} height={24} alt="" />
            <b>Vicaria</b>
          </Link>
          {/* one list of places: words along the top of a wide window, a bar under the thumb on a phone (styles.css) */}
          <nav aria-label={t("app.nav")}>
            {TABS.map(([name, href, icon]) => (
              <Link key={name} href={href} class={tab === name ? "on" : ""} replace={tab !== "library"}><Icon d={ICON[icon]} size={24} /><span>{t(`app.${name}`)}</span></Link>
            ))}
          </nav>
          <Link href="/settings" class={`icon gear${tab === "settings" ? " on" : ""}`} label={t("app.settings")} replace={tab !== "library"}><Icon d={ICON.settings} size={24} /></Link>
        </header>
      )}
      <main>
        {crash ? <ErrorScreen title={t("errors.title")} body={t("errors.body")} problem={String((crash as Error).message ?? crash)} reload onLibrary={resetCrash} />
          : noStorage ? <ErrorScreen title={t("errors.storageTitle")} body={t("errors.storageBody")} />
          : m ? <Reader id={m[1]} key={m[1]} /> : !known ? <ErrorScreen title={t("errors.notFoundTitle")} body={t("errors.notFoundBody")} />
          : tab === "wiser" ? <Wiser /> : tab === "privacy" ? <Privacy /> : tab === "discover" ? <Discover /> : tab === "settings" ? <Settings /> : tab === "places" ? <Places /> : tab === "ideas" ? <Ideas /> : <Library />}
      </main>
      {pr && <div class="progress" role="status">{pr.step === "backup" ? t("app.progressBackup", { done: pr.done, total: pr.total }) : pr.step === "restore" ? t("app.progressRestore", { done: pr.done, total: pr.total }) : pr.step === "legacy" ? t("app.progressLegacy", { done: pr.done, total: pr.total }) : t("app.progressWorking", { done: pr.done, total: pr.total })}</div>}
      <div class="toasts" aria-live="polite">
        {ts.map(item => <div class="toast" key={item.id}><div>{item.text.split("\n").map(x => <p>{x}</p>)}</div>{item.action && <button onClick={() => { item.action!.run(); dismiss(item.id); }}>{item.action.label}</button>}<button class="x" aria-label={t("app.dismiss")} onClick={() => dismiss(item.id)}><Icon d={ICON.close} size={18} w={2} /></button></div>)}
      </div>
    </>
  );
}
