// The chapter close: under the last paragraph of a chapter (or an essay), one question, "what did this say, in one
// sentence?", answered without looking back. The sentence is kept as a note at the start of the chapter; with an AI
// set up, the book's answer follows: what the reader got right, the one thing missed (cited) and a question for the
// next chapter (src/ai/recall.ts). Once per chapter, skippable, and it can be turned off for good. No streaks.
import "../core/i18n-more";
import { kindOf } from "../core/kinds";
import { useState } from "preact/hooks";
import { activeRoute, AiError } from "../ai/providers";
import { renderAnswer, citeLabel } from "../ai/render";
import { placeOf, saidBefore } from "../ai/cite-place";
import type { BookInfo } from "../ai/ask";
import { toast } from "./state";
import { useDictation, MicButton } from "./mic";
import { t } from "../core/i18n";

const OFF = "vic:close:off";
const seenKey = (book: string, section: number) => `vic:close:${book}:${section}`;
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode: it may ask again */ } };

export function ChapterClose(p: { book: BookInfo; section: number; chapter: string; chapterOf: (section: number, block: number) => string | undefined; onCite: (id: string) => void; onKeep: (text: string) => Promise<unknown> }) {
  const k = seenKey(p.book.id, p.section);
  const [gone, setGone] = useState(() => !!read(k) || read(OFF) === "1");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<{ text: string; sent: Set<string> } | null>(null);
  const mic = useDictation({ text, setText }); // say it or type it (src/ui/mic.tsx)
  if (gone) return null;
  const r = activeRoute();
  async function keep() {
    const v = text.trim(); if (!v || busy) return;
    write(k, "kept");
    await p.onKeep(v).catch(() => {});
    if (!r) { toast(t("close.kept")); setGone(true); return; }
    setBusy(true);
    try {
      const { compareRecall } = await import("../ai/recall");
      const res = await compareRecall(r.route, r.key, p.book, p.section, p.chapter, v);
      setReply({ text: res.text, sent: new Set(res.sent) });
    } catch (e) {
      setReply({ text: e instanceof AiError ? e.message : t("chat.somethingWrong"), sent: new Set() });
    } finally { setBusy(false); }
  }
  return (
    <section class="chclose" dir="ltr" aria-label={t("close.label")}>
      {!reply ? <>
        <p class="chq">{t("close.ask")}</p>
        <div class="saybox">
          <textarea rows={2} value={text} placeholder={mic.available ? t("close.placeholderVoice") : t("close.placeholder")} aria-label={t("close.ask")} maxLength={600}
            onInput={e => setText((e.target as HTMLTextAreaElement).value)}
            onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void keep(); } }} />
          <MicButton d={mic} label={t("close.say")} />
        </div>
        <div class="row">
          <button type="button" class="btn" disabled={!text.trim() || busy} onClick={() => void keep()}>{busy ? t("close.comparing") : r ? t("close.compare", { k: kindOf(p.book) }) : t("close.keep")}</button>
          <button type="button" class="link" disabled={busy} onClick={() => { write(k, "skipped"); setGone(true); }}>{t("close.skip")}</button>
        </div>
        <button type="button" class="link small muted chnever" disabled={busy} onClick={() => { write(OFF, "1"); setGone(true); toast(t("close.offToast")); }}>{t("close.never")}</button>
      </> : <>
        <p class="small muted">{t("close.yours")} <i>{text.trim()}</i></p>
        <div class="answer" dangerouslySetInnerHTML={{ __html: renderAnswer(reply.text, { sent: reply.sent, label: id => citeLabel(p.chapterOf(...id.split(".").map(Number) as [number, number]), id, p.book.title) }) }}
          onClick={e => { const b = (e.target as HTMLElement).closest<HTMLElement>("button.cite"); if (b?.dataset.cite) void placeOf(p.book.id, b.dataset.cite, saidBefore(b)).then(at => p.onCite(at.join("."))); }} />
        <div class="row"><button type="button" class="link" onClick={() => setGone(true)}>{t("close.done")}</button></div>
      </>}
    </section>
  );
}
