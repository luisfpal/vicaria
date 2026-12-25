// The Pages build is how an iPad or iPhone installs Vicaria: Safari's Add to Home Screen gives an app with no account,
// no expiry, and updates that arrive on their own. It runs only once installed: in a Safari tab it shows the
// steps instead, because Safari and the Home Screen app keep separate storage, and books added in the tab would be
// missing from the app. Other phones and computers get their own app.

export type Device = { ua: string; platform: string; touch: number; standalone: boolean; lang: string };
export type Gate = { kind: "ios" | "android" | "desktop"; html: string };

const APK = "https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Android.apk";
const DOWNLOADS = "https://github.com/luisfpal/vicaria#readme";
// The iPhone's own buttons, drawn as they look there, with the words they carry there (read from an iPhone with iOS 27 in
// Spanish, 2026-12-25): the steps show what to look for
const icon = (d: string) => `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const DOTS = () => `<b class="wi-key">${icon('<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.4"/>')}</b>`;
const key = (word: string, d = "") => `<b class="wi-key">${d && icon(d)}${word}</b>`;
const SHARE = '<path d="M12 15V3M8 6.5 12 3l4 3.5"/><path d="M8 10H5.5v11h13V10H16"/>', MORE = '<path d="m6 9 6 6 6-6"/>', PLUS = '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.5v7M8.5 12h7"/>';
const steps = (w: { share: string; more: string; home: string; web: string; add: string }, say: { a: string; b: string; c: string; then: string; last: string }) => [
  `${say.a} <span class="wi-phone">${DOTS()} ${say.then}</span> ${key(w.share, SHARE)}`, // an iPad has Share in its bar
  `${say.b} ${key(w.more, MORE)} ${say.then} ${key(w.home, PLUS)}`,
  `${say.c} <span class="wi-key wi-row">${w.web}<i class="wi-on"></i></span> ${say.then} <b class="wi-key wi-add">${w.add}</b>`,
  say.last,
];

// a function: a build without this page leaves all of it out
const words = () => ({
  en: {
    ios: "Add Vicaria to your Home Screen",
    steps: steps({ share: "Share", more: "View More", home: "Add to Home Screen", web: "Open as Web App", add: "Add" },
      { a: "In Safari, tap", b: "Tap", c: "Leave this on:", then: "then", last: "Open Vicaria from its new icon. This page is no longer needed." }),
    why: "No account, nothing to renew, and it updates itself.",
    stuck: "The icon opens Safari again? \u201cOpen as Web App\u201d was off. Delete the icon and add it once more with it on.",
    other: "Vicaria is an app for your device",
    android: "Download for Android",
    desktop: "Get it for Mac, Windows or Linux",
  },
  es: {
    ios: "Agrega Vicaria a tu pantalla de inicio",
    steps: steps({ share: "Compartir", more: "Ver más", home: "Agregar a Inicio", web: "Abrir como app web", add: "Agregar" },
      { a: "En Safari, toca", b: "Toca", c: "Déjalo activado:", then: "y luego", last: "Abre Vicaria desde su nuevo ícono. Esta página ya no hace falta." }),
    why: "Sin cuenta, nada que renovar, y se actualiza sola.",
    stuck: "¿El ícono vuelve a abrir Safari? \u201cAbrir como app web\u201d estaba desactivado. Borra el ícono y agrégalo otra vez con esa opción activada.",
    other: "Vicaria es una app para tu dispositivo",
    android: "Descargar para Android",
    desktop: "Descárgala para Mac, Windows o Linux",
  },
});
// an iPhone set to the Spanish of Spain uses other words for the same buttons
const SPAIN: [string, string][] = [["Agregar a Inicio", "Añadir a pantalla de inicio"], [">Agregar<", ">Añadir<"], ["Agrega ", "Añade "], ["agrégalo", "añádelo"], ["ícono", "icono"]];

export function webInstallGate(d: Device): Gate | null {
  if (d.standalone) return null;
  const t = words()[d.lang.toLowerCase().startsWith("es") ? "es" : "en"];
  // iPadOS reports itself as a Mac; touch tells them apart
  const ios = /iPhone|iPad|iPod/.test(d.ua) || (/Mac/.test(d.platform) && d.touch > 1);
  const spain = /^es-es/i.test(d.lang);
  const wrap = (h: string) => `<main class="web-install${ios && !/iPhone|iPod/.test(d.ua) ? " wi-pad" : ""}">${spain ? SPAIN.reduce((x, [a, b]) => x.replaceAll(a, b), h) : h}</main>`;
  if (ios) return { kind: "ios", html: wrap(`<img src="icons/apple-touch-icon.png" alt="" width="72" height="72"><h1>${t.ios}</h1><ol>${t.steps.map(x => `<li><span>${x}</span></li>`).join("")}</ol><p>${t.why}</p><p class="muted">${t.stuck}</p>`) };
  if (/Android/.test(d.ua)) return { kind: "android", html: wrap(`<img src="icons/apple-touch-icon.png" alt="" width="72" height="72"><h1>${t.other}</h1><p><a class="btn" href="${APK}">${t.android}</a></p>`) };
  return { kind: "desktop", html: wrap(`<img src="icons/apple-touch-icon.png" alt="" width="72" height="72"><h1>${t.other}</h1><p><a class="btn" href="${DOWNLOADS}">${t.desktop}</a></p>`) };
}
