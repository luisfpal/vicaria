// The Pages build is how an iPad or iPhone installs Vicaria: Safari's Add to Home Screen gives an app with no account,
// no expiry, and updates that arrive on their own. It runs only once installed: in a Safari tab it shows the three
// steps instead, because Safari and the Home Screen app keep separate storage, and books added in the tab would be
// missing from the app. Other phones and computers get their own app.

export type Device = { ua: string; platform: string; touch: number; standalone: boolean; lang: string };
export type Gate = { kind: "ios" | "android" | "desktop"; html: string };

const APK = "https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Android.apk";
const DOWNLOADS = "https://github.com/luisfpal/vicaria#readme";
// Safari's Share icon, drawn so the step shows what to look for
const SHARE = `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5v10h14V11h-1"/></svg>`;

const T = {
  en: {
    ios: "Add Vicaria to your Home Screen",
    s1: `In Safari, tap Share ${SHARE}. If you do not see it, tap <b>≡</b> or <b>•••</b> first.`,
    s2: "Tap <b>Add to Home Screen</b> (under <b>View More</b> if it is not shown), then <b>Add</b>.",
    s3: "Open Vicaria from your Home Screen.",
    why: "No account, nothing to renew, and it updates itself.",
    other: "Vicaria is an app for your device",
    android: "Download for Android",
    desktop: "Get it for Mac, Windows or Linux",
  },
  es: {
    ios: "Añade Vicaria a tu pantalla de inicio",
    s1: `En Safari, toca Compartir ${SHARE}. Si no lo ves, toca antes <b>≡</b> o <b>•••</b>.`,
    s2: "Toca <b>Añadir a pantalla de inicio</b> (en <b>Ver más</b> si no aparece) y luego <b>Añadir</b>.",
    s3: "Abre Vicaria desde tu pantalla de inicio.",
    why: "Sin cuenta, nada que renovar, y se actualiza sola.",
    other: "Vicaria es una app para tu dispositivo",
    android: "Descargar para Android",
    desktop: "Descárgala para Mac, Windows o Linux",
  },
};

export function webInstallGate(d: Device): Gate | null {
  if (d.standalone) return null;
  const t = d.lang.toLowerCase().startsWith("es") ? T.es : T.en;
  // iPadOS reports itself as a Mac; touch tells them apart
  const ios = /iPhone|iPad|iPod/.test(d.ua) || (/Mac/.test(d.platform) && d.touch > 1);
  const wrap = (h: string) => `<main class="web-install">${h}</main>`;
  if (ios) return { kind: "ios", html: wrap(`<img src="icons/apple-touch-icon.png" alt="" width="72" height="72"><h1>${t.ios}</h1><ol><li>${t.s1}</li><li>${t.s2}</li><li>${t.s3}</li></ol><p class="muted">${t.why}</p>`) };
  if (/Android/.test(d.ua)) return { kind: "android", html: wrap(`<img src="icons/apple-touch-icon.png" alt="" width="72" height="72"><h1>${t.other}</h1><p><a class="btn" href="${APK}">${t.android}</a></p>`) };
  return { kind: "desktop", html: wrap(`<img src="icons/apple-touch-icon.png" alt="" width="72" height="72"><h1>${t.other}</h1><p><a class="btn" href="${DOWNLOADS}">${t.desktop}</a></p>`) };
}
