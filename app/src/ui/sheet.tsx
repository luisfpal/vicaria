// A sheet: from the bottom edge on a phone, beside its button on a wide screen. Rows with a name, never a wall of
// buttons. A tap outside, a drag down, Escape and the system's back all close it, and back closes only the sheet.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { render, type ComponentChildren } from "preact";
import { t } from "../core/i18n";
import { inTurn, stepBack } from "./state"; // not from core/step: the first load would carry it as a file of its own
import { Icon, ICON } from "./icons";
import "./sheet.css";

const open: (() => void)[] = [];
if (typeof addEventListener === "function") addEventListener("popstate", e => {
  const last = open.pop(); if (last) { e.stopImmediatePropagation(); last(); }
}, true);

// A field opened by a tap takes the keyboard in that same tap: an iPhone raises it for focus() inside the tap and for
// nothing later, and the autofocus attribute is later. A constant, so it runs when the field appears, not at every key.
export const focusOnce = (el: HTMLElement | null) => el?.focus({ preventScroll: true });

interface SheetProps { title: string; from?: HTMLElement | null; onClose: () => void; children: (close: (after?: () => void) => void) => ComponentChildren }
// drawn at the end of the document: inside the bar that opened it, the bar's glass would hold it and cut it off
export function Sheet(p: SheetProps) {
  const host = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = host.current = document.createElement("div"); document.body.append(el);
    return () => {
      const wrap = el.firstElementChild as HTMLElement | null, box = wrap?.firstElementChild, gone = () => { render(null, el); el.remove(); };
      if (!wrap || !box?.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) { gone(); return; }
      wrap.inert = true; // it is already closed: nothing in it can be reached while it leaves
      wrap.animate([{}, { opacity: 0 }], { duration: 200, fill: "forwards" });
      const out = innerWidth < 700 ? box.animate([{}, { translate: "0 100%" }], { duration: 220, easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" }) : null;
      if (out) out.onfinish = out.oncancel = gone; else setTimeout(gone, 200);
    };
  }, []);
  useLayoutEffect(() => { render(<Drawn {...p} />, host.current!); });
  return null;
}

// Whatever covers the screen takes one step in the history while it is there: the system's Back and Escape close it, and
// only it. Answers with how to close it (and what to do after that).
export function useBackCloses(onClose: () => void, box: { current: HTMLElement | null }) {
  const leave = useRef(onClose); leave.current = onClose;
  const mine = useRef(() => leave.current());
  const close = (after?: () => void) => {
    const k = open.indexOf(mine.current); if (k < 0) return;
    open.splice(k, 1); stepBack(after); leave.current();
  };
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null, me = mine.current, el = box.current;
    inTurn(() => history.pushState({ ...(history.state ?? {}), vicSheet: true }, "", location.href)); open.push(me);
    if (!box.current?.contains(document.activeElement)) box.current?.focus({ preventScroll: true }); // a field that asked for it keeps it
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); close(); } };
    addEventListener("keydown", key, true);
    return () => { removeEventListener("keydown", key, true); const k = open.indexOf(me); if (k >= 0) open.splice(k, 1); const at = document.activeElement; if (!at || at === document.body || el?.contains(at)) was?.focus?.({ preventScroll: true }); }; // what the sheet opened may hold a field that took it
  }, []);
  return close;
}

function Drawn({ title, from, onClose, children }: SheetProps) {
  const box = useRef<HTMLDivElement>(null), drag = useRef<{ y: number; at: number } | null>(null), close = useBackCloses(onClose, box);
  // beside its button where there is room for that
  const [spot, setSpot] = useState<Record<string, string>>({});
  useLayoutEffect(() => {
    if (innerWidth < 700 || !from) return;
    const b = from.getBoundingClientRect(), right = Math.max(12, Math.min(innerWidth - 332, innerWidth - b.right));
    setSpot(b.top > innerHeight / 2 ? { right: `${right}px`, bottom: `${innerHeight - b.top + 10}px` } : { right: `${right}px`, top: `${b.bottom + 8}px` });
  }, []);
  const pull = {
    onPointerDown: (e: PointerEvent) => { if (innerWidth >= 700 || (e.target as HTMLElement).closest("button")) return; drag.current = { y: e.clientY, at: e.timeStamp }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); },
    onPointerMove: (e: PointerEvent) => { const d = drag.current; if (d && box.current) { box.current.style.transition = "none"; box.current.style.transform = `translateY(${Math.max(0, e.clientY - d.y)}px)`; } },
    onPointerUp: (e: PointerEvent) => {
      const d = drag.current, el = box.current; drag.current = null; if (!d || !el) return;
      const by = e.clientY - d.y; el.style.transition = "";
      if (by > 90 || by / Math.max(1, e.timeStamp - d.at) > 0.6) close(); else el.style.transform = "";
    },
  };
  return (
    <div class="sheetwrap" onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={box} style={spot}>
        <div class="sh-top" {...pull}><i aria-hidden="true" /><b>{title}</b>
          <button type="button" class="icon sh-x" aria-label={t("reader.close")} onClick={() => close()}><Icon d={ICON.close} size={18} w={2} /></button></div>
        <div class="sh-body">{children(close)}</div>
      </div>
    </div>
  );
}

export function Row({ icon, label, value, on, danger, onClick }: { icon?: string; label: string; value?: string; on?: boolean; danger?: boolean; onClick?: (e: MouseEvent) => void }) {
  return (
    <button type="button" class={`sh-row${danger ? " danger" : ""}`} {...(on === undefined ? {} : { role: "switch", "aria-checked": on })} onClick={onClick}>
      {icon && <Icon d={icon} />}<span class="sh-label">{label}</span>{value && <span class="sh-value">{value}</span>}{on !== undefined && <i class="switch" aria-hidden="true" />}
    </button>
  );
}
