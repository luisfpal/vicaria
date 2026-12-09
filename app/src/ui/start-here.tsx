// A first launch: three short stories to read or hear right away, one for all ages (one tap opens the story, Listen reads it), then the
// reader's own books. Rosa, who has not finished a book in years, had a screen that asked for an "EPUB or PDF" and
// three taps through 235 words of Discover to hear a first sentence (eval/scenarios/rosa-day0.mjs).
import "../core/i18n-more";
import { useState } from "preact/hooks";
import { BASE, go, toast } from "./state";
import { importFiles } from "./importer";
import { START_HERE, type StartPick } from "./start-here-list";
import { lang, t } from "../core/i18n";

export function StartHere(p: { onAddOwn: () => void }) {
  const [busy, setBusy] = useState("");
  const picks = START_HERE[lang] ?? START_HERE.en;
  async function open(s: StartPick) {
    if (busy) return;
    setBusy(s.file);
    try {
      const r = await fetch(`${BASE}/classics/${s.file}`); if (!r.ok) throw new Error(String(r.status));
      await importFiles([new File([await r.arrayBuffer()], s.file, { type: "application/epub+zip" })], true);
    } catch { toast(t("library.startFailed")); } finally { setBusy(""); }
  }
  return (
    <div class="empty-lib starthere">
      <h2>{t("library.startTitle")}</h2>
      <p class="muted">{t("library.startBody")}</p>
      <div class="startpicks">
        {picks.map(s => (
          <button key={s.file} type="button" class="startcard" disabled={!!busy} aria-busy={busy === s.file} onClick={() => void open(s)}>
            <b>{s.title}</b>
            <span class="small">{s.author} · {t("library.minutes", { n: s.minutes })}{s.allAges && <> · {t("library.allAges")}</>}</span>
            <span class="small muted">{s.line}</span>
          </button>
        ))}
      </div>
      <div class="row">
        <button type="button" class="btn ghost" onClick={p.onAddOwn}>{t("library.addOwn")}</button>
        <button type="button" class="link" onClick={() => go("/discover")}>{t("library.moreFree")}</button>
      </div>
    </div>
  );
}
