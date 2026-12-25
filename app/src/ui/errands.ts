// What the iPad and iPhone web app cannot fetch itself (a podcast's audio and feed, a video's transcript, a page no
// reader service can open), a paired phone or computer saves for it. The web app adds the link to the "errands"
// document; it syncs like shelves do; the first app that sees it saves the link with its own network stack, the way
// Android Share does, and clears it. The saved copy then syncs back, and if two apps both saved it the library keeps
// one (core/same-source.ts).
import "../core/i18n-more";
import { t } from "../core/i18n";
import { toast } from "./state";

export interface Errand { url: string; at: number }
type Errands = Record<string, Errand>;

// The web app's half: true when a paired device will do it, false when none is paired (the caller says what to do)
export async function sendErrand(url: string): Promise<boolean> {
  const { pairing } = await import("../sync/pairing");
  if (!pairing()) return false;
  const { readDoc, saveDoc } = await import("../core/docs");
  const { sourceKey } = await import("../core/source-key");
  const prev = (readDoc("errands") ?? {}) as Errands;
  await saveDoc("errands", { ...prev, [(sourceKey(url) || url).slice(0, 200)]: { url, at: Date.now() } }, prev);
  toast(t("errands.sent"), { ms: 8000 });
  return true;
}

// The apps' half: run every errand waiting in the log, one at a time, then follow new ones as they sync in
let running = false;
export async function runErrands(save: (url: string) => Promise<unknown>): Promise<void> {
  if (running) return;
  running = true;
  try {
    const { readDoc, saveDoc } = await import("../core/docs");
    for (;;) {
      const all = (readDoc("errands") ?? {}) as Errands;
      const next = Object.entries(all).find(([, e]) => e && typeof e.url === "string" && /^https:\/\//i.test(e.url));
      if (!next) break;
      const [id, e] = next;
      // written down here (inbox.ts), which sees to it from now on: the errand is cleared. Not written: it stays
      if (!await save(e.url).then(() => true, () => false)) break;
      const now = (readDoc("errands") ?? {}) as Errands;
      const { [id]: _done, ...rest } = now;
      await saveDoc("errands", rest, now);
    }
  } finally { running = false; }
}

export function followErrands(save: (url: string) => Promise<unknown>): void {
  void import("../core/docs").then(({ onDoc }) => {
    void runErrands(save);
    onDoc(k => { if (k === "errands") void runErrands(save); });
  }).catch(console.warn);
}
