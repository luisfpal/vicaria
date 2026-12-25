import { render } from "preact";
import { App, screenReady } from "./ui/app";
import { applyPrefs, mark } from "./ui/state";
import { langReady } from "./core/i18n";
import "./ui/styles.css";
import { webInstallGate } from "./web-install";

declare const __WEB_INSTALL__: boolean;

applyPrefs(); matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyPrefs()); // the phone goes dark in the evening, and so does the app
const root = document.getElementById("app")!;
// the Pages build runs only from the Home Screen (web-install.ts); every other build has the gate compiled out
const gate = __WEB_INSTALL__ ? webInstallGate({ ua: navigator.userAgent, platform: navigator.platform, touch: navigator.maxTouchPoints, lang: navigator.language || "",
  standalone: matchMedia("(display-mode: standalone)").matches || !!(navigator as Navigator & { standalone?: boolean }).standalone }) : null;
if (gate) root.innerHTML = gate.html;
else start();

function start() {
  // links to other sites open in the browser, never inside the app (loaded after the first screen: nothing to click before it)
  void import("./ui/external-links").then(m => m.keepLinksOutside()).catch(console.warn);

  // the page ships a top bar so the first paint is not blank; a book has no top bar, so the one left over would sit under the text
  void Promise.all([langReady, screenReady(location.pathname)]).then(() => {
    if (/\/book\/[0-9a-f]{16}/.test(location.pathname)) root.textContent = "";
    render(<App />, root);
    mark("vic:shell");
  });
}
