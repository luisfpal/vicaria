import { render } from "preact";
import { App, screenReady } from "./ui/app";
import { applyPrefs, mark } from "./ui/state";
import { langReady } from "./core/i18n";
import "./ui/styles.css";

declare const __IOS_INSTALL_ONLY__: boolean;

applyPrefs();
const root = document.getElementById("app")!;

// The iOS Home Screen bundle only activates on iPad/iPhone Safari (or once added to the Home Screen in standalone mode).
// Any desktop or Android browser that hits it is sent straight to GitHub Releases so there is never a confusing web version.
function iosInstallGate(): boolean {
  if (!__IOS_INSTALL_ONLY__) return false;
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) return false;
  const standalone = matchMedia("(display-mode: standalone)").matches || !!(navigator as Navigator & { standalone?: boolean }).standalone;
  if (standalone) return false;
  const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
  if (!isIos) {
    location.replace("https://github.com/luisfpal/vicaria#download");
    root.innerHTML = `<main style="max-width:28rem;margin:0 auto;padding:4rem 1.5rem;text-align:center"><p><a class="btn" href="https://github.com/luisfpal/vicaria#download">Download Vicaria</a></p></main>`;
    return true;
  }
  const es = (navigator.language || "").toLowerCase().startsWith("es");
  const title = es ? "Instala Vicaria en tu iPad o iPhone" : "Install Vicaria on iPad & iPhone";
  const sub = es
    ? "Funciona sin conexión como app propia en tu pantalla de inicio."
    : "Runs offline as its own full-screen app on your Home Screen.";
  const steps = es
    ? "<li>Toca el botón <b>Compartir</b> en Safari.</li><li>Elige <b>Añadir a pantalla de inicio</b> y toca <b>Añadir</b>.</li><li>Abre <b>Vicaria</b> desde tu pantalla de inicio.</li>"
    : "<li>Tap the <b>Share</b> button in Safari.</li><li>Choose <b>Add to Home Screen</b>, then tap <b>Add</b>.</li><li>Open <b>Vicaria</b> from your Home Screen.</li>";
  root.innerHTML = `<main style="max-width:26rem;margin:0 auto;padding:3.5rem 1.5rem;text-align:center">
    <img src="${import.meta.env.BASE_URL}icons/icon-192.png" width="84" height="84" alt="" style="border-radius:20px;box-shadow:0 12px 30px rgba(0,0,0,.22);margin-bottom:1.1rem">
    <h1 style="font-family:var(--serif);font-size:1.75rem;margin:0 0 .45rem">${title}</h1>
    <p style="color:var(--muted);margin:0 0 1.4rem;line-height:1.45">${sub}</p>
    <ol style="text-align:left;background:var(--surface,rgba(127,127,127,.08));border-radius:16px;padding:1.1rem 1.3rem 1.1rem 2.3rem;margin:0;line-height:1.7">${steps}</ol>
  </main>`;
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
