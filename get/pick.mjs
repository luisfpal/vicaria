// Which download to offer: pure functions, tested by app/tests/get.test.ts; index.html wires them to the page.
export const REPO = "luisfpal/vicaria";
export const IOS_APP = "https://luisfpal.github.io/vicaria/ios/";
export const INSTALL = "curl -fsSL https://luisfpal.github.io/vicaria/install.sh | sh";

export function detect(ua, platform = "", touchPoints = 0) {
  if (/iPhone|iPad|iPod/.test(ua) || (/Mac/.test(platform || ua) && touchPoints > 1)) return "ios"; // iPadOS says it is a Mac
  if (/Android/.test(ua)) return "android";
  if (/Windows/.test(ua)) return "windows";
  if (/Mac/.test(ua)) return "mac";
  if (/Linux|X11|CrOS/.test(ua)) return "linux";
  return "other";
}

// assets: [{ name, browser_download_url }] of the latest release
export function assetFor(kind, assets) {
  const by = re => assets.find(a => re.test(a.name))?.browser_download_url ?? null;
  if (kind === "android") return { apk: by(/_android\.apk$/) };
  if (kind === "mac") return { arm: by(/_aarch64\.dmg$/), intel: by(/_x64\.dmg$/) };
  if (kind === "linux") return { appimage: by(/_amd64\.AppImage$/), deb: by(/_amd64\.deb$/) };
  return {};
}

export const obtainiumLink = `obtainium://add/https://github.com/${REPO}`;

export const PLATFORMS = ["mac", "android", "linux", "ios"];

export const TEXT = {
  en: {
    benefits: [
      ["Ask the book", "Answers quote the passages they came from. Tap one to jump to the page. Only what you have read is sent."],
      ["Daily review and ideas", "Review highlights on a spaced-repetition schedule, save nuggets by domain, and map how your books connect."],
      ["Listen offline", "Read any book or saved Substack essay aloud with on-device studio voices and lock-screen controls."],
      ["Yours alone", "Books, notes, and keys stay on your device. No account, no ads. Encrypted sync by scanning a code."],
    ],
    galleryHeading: "Inside the app",
    gallery: [
      ["library", "Your library", "29 books on one shelf with reading progress, search, and offline EPUB, PDF, and web article import."],
      ["wiser", "Daily review and lessons", "Spaced-repetition review over your highlights, editable life domains, and mental-model lessons."],
      ["share", "One-tap quote cards", "Turn any highlight, thought, or lesson into a clean PNG card ready for X, WhatsApp, or Telegram."],
      ["ideas", "Ideas map", "See how your books connect through the tags and notes you made while reading."],
    ],
    title: "Vicaria",
    lead: "Read a book, ask it anything, keep what it taught you.",
    copy: "Copy",
    copied: "Copied",
    tabMac: "Mac",
    tabAndroid: "Android",
    tabLinux: "Linux",
    tabIos: "iPad & iPhone",
    ios: "Install on iPad and iPhone",
    iosSteps: [
      "Open the install page in Safari.",
      "Tap the Share button.",
      "Choose Add to Home Screen, then Add. Vicaria opens as its own app.",
    ],
    iosOpen: "Open iPad & iPhone installer",
    iosNote: "Runs locally on your device after you add it to your Home Screen.",
    android: "Download for Android",
    androidApk: "Download APK",
    androidObt: "Auto-update with Obtainium",
    androidNote: "Android asks once to allow installs from your browser. Obtainium keeps Vicaria updated automatically from GitHub releases, or tap Check for updates in Settings.",
    mac: "Download for Mac",
    macCmd: "Install in one line (Terminal)",
    macArm: "Apple silicon (.dmg)",
    macIntel: "Intel (.dmg)",
    macNote: "Unsigned app: the Terminal line opens it without a warning. With the .dmg, open System Settings, Privacy & Security, and choose Open Anyway once.",
    linux: "Download for Linux",
    linuxCmd: "Install in one line (Terminal)",
    linuxAppimage: "AppImage (x64)",
    linuxDeb: "Debian / Ubuntu (.deb)",
    linuxNote: "On Ubuntu 24.04 and later the AppImage needs FUSE 2: sudo apt install libfuse2t64.",
    windows: "Built for Mac, Linux, Android, iPad and iPhone",
    windowsNote: "There is no Windows app yet. Pick a device above or inspect the source on GitHub.",
    other: "Downloads",
    pending: "Release downloads will appear here once published.",
    all: "All releases on GitHub",
    source: "Source code",
    localBadge: "Local apps for your devices. Free, open source, no account.",
  },
  es: {
    benefits: [
      ["Pregunta al libro", "Las respuestas citan los pasajes de donde vienen. Toca uno para ir a la página. Solo se envía lo que ya leíste."],
      ["Repaso diario e ideas", "Repasa subrayados con repetición espaciada, guarda ideas por área y mira cómo se conectan tus libros."],
      ["Escucha sin conexión", "Escucha cualquier libro o ensayo de Substack con voces de estudio en tu dispositivo y controles en pantalla bloqueada."],
      ["Solo tuyo", "Libros, notas y claves se quedan en tu dispositivo. Sin cuenta ni anuncios. Sincronización cifrada con código QR."],
    ],
    galleryHeading: "Por dentro",
    gallery: [
      ["library", "Tu biblioteca", "29 libros en un estante con progreso de lectura, búsqueda e importación de EPUB, PDF y artículos web."],
      ["wiser", "Repaso diario y lecciones", "Repetición espaciada sobre tus subrayados, áreas de vida editables y lecciones sobre modelos mentales."],
      ["share", "Tarjetas para compartir", "Convierte cualquier cita, subrayado o lección en una imagen PNG limpia para X, WhatsApp o Telegram."],
      ["ideas", "Mapa de ideas", "Descubre cómo se conectan tus libros a través de las etiquetas y notas que escribiste."],
    ],
    title: "Vicaria",
    lead: "Lee un libro, pregúntale lo que quieras y conserva lo que te enseñó.",
    copy: "Copiar",
    copied: "Copiado",
    tabMac: "Mac",
    tabAndroid: "Android",
    tabLinux: "Linux",
    tabIos: "iPad y iPhone",
    ios: "Instala en iPad y iPhone",
    iosSteps: [
      "Abre la página de instalación en Safari.",
      "Toca el botón Compartir.",
      "Elige Añadir a pantalla de inicio y luego Añadir. Vicaria se abrirá como su propia app.",
    ],
    iosOpen: "Abrir instalador para iPad y iPhone",
    iosNote: "Funciona en tu dispositivo una vez añadida a la pantalla de inicio.",
    android: "Descarga para Android",
    androidApk: "Descargar APK",
    androidObt: "Actualizar con Obtainium",
    androidNote: "Android pide una vez permiso para instalar desde tu navegador. Obtainium mantiene Vicaria al día automáticamente desde GitHub, o toca Buscar actualizaciones en Ajustes.",
    mac: "Descarga para Mac",
    macCmd: "Instala en una línea (Terminal)",
    macArm: "Apple silicon (.dmg)",
    macIntel: "Intel (.dmg)",
    macNote: "App sin firma de Apple: la línea de Terminal la abre sin aviso. Con el .dmg, abre Ajustes del Sistema, Privacidad y seguridad, y elige Abrir de todos modos una vez.",
    linux: "Descarga para Linux",
    linuxCmd: "Instala en una línea (Terminal)",
    linuxAppimage: "AppImage (x64)",
    linuxDeb: "Debian / Ubuntu (.deb)",
    linuxNote: "En Ubuntu 24.04 y posteriores el AppImage necesita FUSE 2: sudo apt install libfuse2t64.",
    windows: "Disponible para Mac, Linux, Android, iPad y iPhone",
    windowsNote: "Todavía no hay app para Windows. Elige un dispositivo arriba o revisa el código en GitHub.",
    other: "Descargas",
    pending: "Las descargas aparecerán aquí cuando se publique la versión.",
    all: "Todas las versiones en GitHub",
    source: "Código fuente",
    localBadge: "Apps locales para tus dispositivos. Gratis, código abierto, sin cuenta.",
  },
};
