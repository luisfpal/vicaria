import { isNative } from "./platform";

// A link to another site never replaces Vicaria: in the apps it opens in the system browser (on Android the app's
// own window would otherwise load the site, with no way back but the Back key), on the web in a new tab.
export function externalHref(a: HTMLAnchorElement, here = location.origin): string | null {
  const href = a.getAttribute("href") || "";
  if (!/^https?:\/\//i.test(href)) return null;
  try { return new URL(href).origin === here ? null : href; } catch { return null; }
}

export function keepLinksOutside(doc: Document = document) {
  doc.addEventListener("click", e => {
    if (e.defaultPrevented || e.button !== 0) return;
    const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    const url = a && externalHref(a);
    if (!url) return;
    e.preventDefault();
    // the tap gave it focus; back from the browser it would wear the keyboard's focus ring
    if (e.detail) a.blur();
    if (!isNative()) { window.open(url, "_blank", "noopener,noreferrer"); return; }
    void import("../ai/openrouter").then(m => m.openExternal(url.replace(/^http:/i, "https:"))).catch(console.warn);
  });
}
