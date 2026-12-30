// What "Add" offers: links, one or many, and files. Links go to the list on disk that shared links wait in (inbox.ts),
// so closing the app does not lose them.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import "../core/i18n-more";
import { t } from "../core/i18n";
import { linksIn } from "../core/same-source";
import { toast } from "./state";
import { Row, Sheet } from "./sheet";

export function AddSheet(p: { from: HTMLElement; files(): void; done(): void }) {
  const [text, setText] = useState(""), links = linksIn(text);
  const save = (close: (after?: () => void) => void) => { if (links.length) send(links, close); };
  const send = (links: string[], close: (after?: () => void) => void) => {
    close(); void import("./inbox").then(i => i.receive(links)).catch(e => { console.warn("add", e); toast(t("reader.saveFailed")); });
  };
  // Apple keeps web apps out of the share menu, so on an iPhone a link is copied there and saved here with one button
  const [paste, setPaste] = useState(!!(navigator as { standalone?: boolean }).standalone && !!navigator.clipboard?.readText), field = useRef<HTMLTextAreaElement>(null);
  // not the autofocus attribute: a browser obeys it once in the life of a page, and the second Add had no keyboard
  useLayoutEffect(() => { if (innerWidth >= 700) field.current?.focus(); }, []);
  const fromClipboard = (close: (after?: () => void) => void) => navigator.clipboard.readText().then(s => { setText(s); if (linksIn(s).length) send(linksIn(s), close); }, () => { setPaste(false); field.current?.focus(); });
  return (
    <Sheet title={t("library.add")} from={p.from} onClose={p.done}>{close => <form class="shelfsheet" onSubmit={e => { e.preventDefault(); save(close); }}>
      <textarea ref={field} rows={2} value={text} inputMode="url" autoCapitalize="off" autoCorrect="off" spellcheck={false} placeholder={t("add.links")} aria-label={t("add.links")}
        onInput={e => setText((e.target as HTMLTextAreaElement).value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && links.length) { e.preventDefault(); save(close); } }} />
      {paste && !text ? <button type="button" class="btn" onClick={() => void fromClipboard(close)}>{t("add.paste")}</button>
        : <button type="submit" class="btn" disabled={!links.length}>{links.length > 1 ? t("add.saveMany", { n: links.length }) : t("add.save")}</button>}
      <Row icon="M6 3.5h8L18.5 8v12.5H6zM14 3.5V8h4.5" label={t("add.files")} onClick={() => { p.files(); close(); }} />
    </form>}</Sheet>
  );
}
