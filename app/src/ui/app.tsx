import { useEffect, useLayoutEffect, useRef, useState, useErrorBoundary } from "preact/hooks";
import { route, use, go, toasts, dismiss, BASE, books, setLibrary, library, toast, progressStore } from "./state";
import { Library } from "./library";
import { applySyncedBg, BgLayer } from "./background";
import type { FunctionComponent } from "preact";
import { ErrorScreen } from "./errors";
import { listBooks } from "../core/read";
import { importFiles, moveLegacy, pickupNativeIncoming } from "./importer";
import { t } from "../core/i18n";

// Screens other than the library and the book are their own files, so the first script stays small; they are
// fetched when the browser is idle after start-up (and cached by the service worker), so a tab opens at once.
function screen<P extends object = object>(load: () => Promise<FunctionComponent<P>>) {
  let C: FunctionComponent<P> | null = null, p: Promise<void> | null = null;
  const get = () => p ??= load().then(c => { C = c; }, e => { p = null; throw e; });
  // a file that cannot be fetched (offline before it was ever cached, or a new version replaced it) shows the error
  // screen with Reload instead of an empty page
  const S = (props: P) => {
    const [st, set] = useState(0);
    useEffect(() => { if (!C) get().then(() => set(1), () => set(2)); }, []);
    if (C) return <C {...props} />;
    return st === 2 ? <ErrorScreen title={t("errors.title")} body={t("errors.body")} problem="screen file not loaded" reload /> : null;
  };
  return Object.assign(S, { preload: () => get().catch(() => {}) });
}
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
  return <a href={BASE + p.href} class={p.class} aria-label={p.label} onClick={e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(p.href, p.replace); }}>{p.children}</a>;
}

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
      for (const S of [Reader, Ideas, Places, Discover, Settings, Privacy, Wiser]) void S.preload();
      books.warm();
      await moveLegacy();
      books.call("refresh").then(() => listBooks()).then(setLibrary).catch(() => {});
      applySyncedBg().catch(() => {});
      import("../core/docs").then(m => m.startDocs()).catch(e => console.warn("docs", e)); // shelves, review, links...: log to local copy
      if (localStorage.getItem("vic:wiser:notify")) import("../wiser/notify").then(m => m.start()).catch(() => {}); // the optional daily reminder
      if (localStorage.getItem("xsync")) import("./sync-ui").then(m => m.startSync()).catch(() => {}); // only on a paired device; loads sync code then
      // models the reader asked for: an interrupted download resumes (the code loads only if there is one)
      if (localStorage.getItem("vicaria.models.wanted")) import("../models/client").then(m => m.checkModels()).catch(() => {});
      setTimeout(() => books.call("compact").catch(e => console.warn("compact", e)), 2000); // pack the mark log so big libraries stay fast to read, after start-up settles
    });
    const isImg = (f: File) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|avif|heic|heif|bmp)$/i.test(f.name);
    const routeIncomingFiles = (incoming: File[]) => {
      const imgs = incoming.filter(isImg);
      const rest = incoming.filter(f => !isImg(f));
      if (imgs.length) void import("./share-intake").then(m => m.importSharedClips(imgs, { navigate: !rest.length })).catch(console.warn);
      if (rest.length) void importFiles(rest);
    };
    const drop = (e: DragEvent) => { e.preventDefault(); if (e.dataTransfer?.files.length) routeIncomingFiles([...e.dataTransfer.files]); };
    const over = (e: DragEvent) => e.preventDefault();
    addEventListener("drop", drop); addEventListener("dragover", over);
    // files opened with Vicaria from the system (installed app or native Tauri shell)
    const lq = (window as unknown as { launchQueue?: { setConsumer(f: (p: { files: FileSystemFileHandle[] }) => void): void } }).launchQueue;
    lq?.setConsumer(async p => { if (p.files?.length) routeIncomingFiles(await Promise.all(p.files.map(f => f.getFile()))); });
    if (/[?&]shared=1\b/.test(location.search)) {
      const cleanUrl = location.pathname + location.search.replace(/([?&])shared=1(&|$)/, (_, a, b) => (b ? a : "")).replace(/[?&]$/, "");
      history.replaceState(null, "", cleanUrl + location.hash);
      void import("./share-intake").then(m => m.pickupPwaShareQueue()).catch(console.warn);
    }
    const onFocus = () => { if ("__TAURI_INTERNALS__" in window) void pickupNativeIncoming(); };
    if ("__TAURI_INTERNALS__" in window) {
      // Pull Android system bar insets immediately on startup if the bridge is present.
      const ib = (window as unknown as { VicariaInsets?: { get(): string } }).VicariaInsets;
      if (ib) {
        try {
          const [top, bottom, left, right] = ib.get().split(",").map(Number);
          const s = document.documentElement.style;
          if (top >= 0) s.setProperty("--vic-sat", `${top}px`);
          if (bottom >= 0) s.setProperty("--vic-sab", `${bottom}px`);
          if (left >= 0) s.setProperty("--vic-sal", `${left}px`);
          if (right >= 0) s.setProperty("--vic-sar", `${right}px`);
        } catch { /* ignore */ }
      }
      (window as unknown as { __vicIncomingReady?: () => void }).__vicIncomingReady = () => { void pickupNativeIncoming(); };
      void pickupNativeIncoming();
      // links a paired iPad or iPhone asked this app to save (errands.ts)
      void Promise.all([import("./errands"), import("./native-incoming")]).then(([e, n]) => e.followErrands(n.saveErrand)).catch(console.warn);
      import("@tauri-apps/api/event").then(m => m.listen("native-incoming-file", () => void pickupNativeIncoming())).catch(() => {});
    }
    addEventListener("focus", onFocus);
    return () => { removeEventListener("drop", drop); removeEventListener("dragover", over); removeEventListener("focus", onFocus); };
  }, []);
  useEffect(() => { if (pr && pr.done >= pr.total) setTimeout(() => progressStore.set(null), 800); }, [pr]);
  void toast;

  const m = r.match(/^\/book\/([0-9a-f]{16})/);
  // on a narrow phone, or with longer labels (Spanish) or a wide system font, the word mark gives its room to the
  // tabs; the open tab is kept in view if the tabs still have to scroll
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = bar.current, nav = el?.querySelector("nav"); if (!el || !nav) return;
    const fit = () => {
      el.classList.remove("tight", "tighter");
      if (nav.scrollWidth > nav.clientWidth + 1) el.classList.add("tight");
      if (nav.scrollWidth > nav.clientWidth + 1) el.classList.add("tighter");
      const on = nav.querySelector<HTMLElement>("a.on");
      if (on && (on.offsetLeft < nav.scrollLeft || on.offsetLeft + on.offsetWidth > nav.scrollLeft + nav.clientWidth)) nav.scrollLeft = on.offsetLeft - 8;
    };
    fit(); const ro = new ResizeObserver(fit); ro.observe(el); return () => ro.disconnect();
  }, [r, !!m]);
  const known = r === "/" || r === "/index.html" || /^\/(discover|settings|places|ideas|privacy|wiser)(\/|$)/.test(r);
  const tab = m ? "read" : r.startsWith("/discover") ? "discover" : r.startsWith("/settings") ? "settings" : r.startsWith("/places") ? "places" : r.startsWith("/ideas") ? "ideas" : r.startsWith("/wiser") ? "wiser" : r.startsWith("/privacy") ? "privacy" : "library";
  return (
    <>
      {!m && <BgLayer textShown appWideOnly />}
      {!m && (
        <header class="bar" ref={bar}>
          <Link href="/" class="brand" replace={tab !== "library"}>
            <img class="brand-mark" src={`${BASE}/icons/favicon.svg`} width={20} height={20} alt="" />
            <b>Vicaria</b>
          </Link>
          <nav>
            <Link href="/" class={tab === "library" ? "on" : ""} replace={tab !== "library"}>{t("app.library")}</Link>
            <Link href="/ideas" class={tab === "ideas" ? "on" : ""} replace={tab !== "library"}>{t("app.ideas")}</Link>
            <Link href="/places" class={tab === "places" ? "on" : ""} replace={tab !== "library"}>{t("app.places")}</Link>
            <Link href="/discover" class={tab === "discover" ? "on" : ""} replace={tab !== "library"}>{t("app.discover")}</Link>
            <Link href="/settings" class={tab === "settings" ? "on" : ""} replace={tab !== "library"}>{t("app.settings")}</Link>
          </nav>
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
        {ts.map(item => <div class="toast" key={item.id}><span>{item.text}</span>{item.action && <button onClick={() => { item.action!.run(); dismiss(item.id); }}>{item.action.label}</button>}<button class="x" aria-label={t("app.dismiss")} onClick={() => dismiss(item.id)}>×</button></div>)}
      </div>
    </>
  );
}
