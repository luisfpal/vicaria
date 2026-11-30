import { render } from "preact";
import { App, screenReady } from "./ui/app";
import { applyPrefs, mark } from "./ui/state";
import { langReady } from "./core/i18n";
import "./ui/styles.css";

declare const __IOS_INSTALL_ONLY__: boolean;

applyPrefs();
const root = document.getElementById("app")!;

// The GitHub Pages iOS shell only runs once installed to the Home Screen (standalone mode), so visiting it in a
// regular browser tab never creates a confusing "browser version" alongside the native apps.
function iosInstallGate(): boolean {
  if (!__IOS_INSTALL_ONLY__) return false;
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) return false;
  const standalone = matchMedia("(display-mode: standalone)").matches || !!(navigator as Navigator & { standalone?: boolean }).standalone;
  if (standalone) return false;
  const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
  const es = (navigator.language || "").toLowerCase().startsWith("es");
  const title = isIos ? (es ? "Instala Vicaria en este dispositivo" : "Install Vicaria on this device") : (es ? "Descarga la app de Vicaria" : "Download the Vicaria app");
  const body = isIos
    ? (es
      ? "<ol style='text-align:left;max-width:22rem;margin:1.2rem auto;line-height:1.6'><li>Toca el botón <b>Compartir</b> en Safari.</li><li>Elige <b>Añadir a pantalla de inicio</b>.</li><li>Abre Vicaria desde tu pantalla de inicio.</li></ol>"
      : "<ol style='text-align:left;max-width:22rem;margin:1.2rem auto;line-height:1.6'><li>Tap the <b>Share</b> button in Safari.</li><li>Choose <b>Add to Home Screen</b>.</li><li>Open Vicaria from your Home Screen.</li></ol>")
    : `<p style="color:var(--muted);max-width:26rem;margin:1rem auto 1.5rem">${es ? "Vicaria funciona como app local en Mac, Linux, Android, iPad y iPhone. Descarga la app para tu dispositivo." : "Vicaria runs as a local app on Mac, Linux, Android, iPad and iPhone. Download the app for your device."}</p><p><a class="btn" href="https://luisfpal.github.io/vicaria/">${es ? "Ir a descargas" : "Go to downloads"}</a></p>`;
  root.innerHTML = `<main style="max-width:32rem;margin:0 auto;padding:4rem 1.5rem;text-align:center"><h1 style="font-family:var(--serif);margin:0 0 .5rem">${title}</h1>${body}</main>`;
  return true;
}

if (!iosInstallGate()) {
  // the page ships a top bar so the first paint is not blank; a book has no top bar, so the one left over would sit under the text
  void Promise.all([langReady, screenReady(location.pathname)]).then(() => {
    if (/\/book\/[0-9a-f]{16}/.test(location.pathname)) root.textContent = "";
    render(<App />, root);
    mark("vic:shell");
  });
}
