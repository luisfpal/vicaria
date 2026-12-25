import { listBooks } from "../core/read";
import { whileBusy } from "../core/busy";
import { t } from "../core/i18n";
import { lastSpot } from "./bookcache";
import { books, library, progressStore, setLibrary, setPrefs, toast } from "./state";

// After an update every item is read again, and its paragraphs may be counted otherwise: the place this device remembers
// goes to the same words (an article opened two paragraphs early)
export async function freshen() {
  const spots = Object.fromEntries(library.get().flatMap(b => { const s = lastSpot(b.id); return s ? [[b.id, s]] : []; }));
  for (const [id, at] of Object.entries(await books.call("refresh", [spots]))) {
    const s = lastSpot(id); if (s && s.section === spots[id].section && s.block === spots[id].block) localStorage.setItem("vic:pos:" + id, JSON.stringify({ ...s, ...at }));
  }
  setLibrary(await listBooks());
}

// The 0.x app on this device: its books, highlights, positions and cards move over in the background the first
// time, and again whenever the 0.x app changed something (it keeps working side by side until it is retired).
export interface LegacyResult { first: boolean; report: { books: { id: string }[]; highlights: { total: number; placed: number }; reader: Record<string, unknown> | null } }
export async function moveLegacy(): Promise<LegacyResult | null> {
  try {
    const r = await whileBusy("legacy", () => books.call("legacy"));
    progressStore.set(null);
    if (!r) return null;
    setLibrary(await listBooks());
    if (r.report.books.length) localStorage.setItem("vic:classic", "done"); // their own library replaces the starter classic
    if (r.first) {
      const rp = r.report.reader;
      if (rp && !localStorage.getItem("vic:prefs")) {
        const theme = ["light", "sepia", "dark"].includes(String(rp.theme)) ? rp.theme as "light" | "sepia" | "dark" : undefined;
        const font = rp.font === "sans" ? "sans" as const : rp.font === "serif" ? "serif" as const : undefined;
        const size = typeof rp.size === "number" && rp.size >= 12 && rp.size <= 40 ? rp.size : undefined;
        setPrefs({ ...(theme && { theme }), ...(font && { font }), ...(size && { size }) });
      }
      const n = r.report.books.length, h = r.report.highlights;
      if (n) toast(t("importer.moved", { n, h: h.placed }) + (h.placed < h.total ? " " + t("importer.movedSome", { n: h.total - h.placed }) : ""));
    }
    return r;
  } catch (e) { progressStore.set(null); console.warn("moving the previous library failed:", e); return null; }
}
