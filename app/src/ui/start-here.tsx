// A first launch: an essay and two books to read or hear right away (one tap opens it, Listen reads it), then the
// reader's own books. Rosa, who has not finished a book in years, had a screen that asked for an "EPUB or PDF" and
// three taps through 235 words of Discover to hear a first sentence (eval/scenarios/rosa-day0.mjs).
import "../core/i18n-more";
import { useState } from "preact/hooks";
import { BASE, go, toast } from "./state";
import { importFiles } from "./importer";
import { START_HERE, readingTime, type StartPick } from "./start-here-list";
import { lang, t } from "../core/i18n";

export function StartHere(p: { onAddOwn: () => void }) {
  const [busy, setBusy] = useState("");
  const picks = START_HERE[lang] ?? START_HERE.en;
  async function open(s: StartPick) {
    if (busy) return;
    setBusy(s.file ?? s.url ?? "");
    try {
      if (s.file) {
        const r = await fetch(`${BASE}/classics/${s.file}`); if (!r.ok) throw new Error(String(r.status));
        await importFiles([new File([await r.arrayBuffer()], s.file, { type: "application/epub+zip" })], true);
      } else if (s.url) await saveEssay(s);
    } catch { toast(t("library.startFailed")); } finally { setBusy(""); }
  }
  return (
    <div class="empty-lib starthere">
      <h2>{t("library.startTitle")}</h2>
      <p class="muted">{t("library.startBody")}</p>
      <div class="startpicks">
        {picks.map(s => (
          <button key={s.title} type="button" class="startcard" disabled={!!busy} aria-busy={busy === (s.file ?? s.url)} onClick={() => void open(s)}>
            <b>{s.title}</b>
            <span class="small">{s.author} · {(({ key, n }) => t(key, { n }))(readingTime(s.minutes))}</span>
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

// An essay is its author's: the apps fetch it from his site, as Discover saves an article; a web page cannot read
// another site, so there it opens on the author's site
async function saveEssay(s: StartPick) {
  const url = s.url!;
  if (!("__TAURI_INTERNALS__" in window)) { window.open(url, "_blank", "noopener"); return; }
  const [{ invoke }, art] = await Promise.all([import("@tauri-apps/api/core"), import("../core/article")]);
  const a = art.extractArticle(await invoke<string>("native_fetch_text", { url }), url);
  a.title = s.title; a.author = s.author;
  await importFiles([new File([art.buildArticleEpub(a) as BlobPart], `${s.title}.epub`, { type: "application/epub+zip" })], true);
}
