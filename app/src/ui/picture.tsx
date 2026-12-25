// A picture seen whole and large: a tap on one in an article, a book or an answer. Two fingers, two taps, the wheel or a
// trackpad's pinch make it larger where they are; dragged down, it goes away as in the phone's own photos. What can be
// done with it stands under it: the menu that did this before covered the picture it was about.
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { render } from "preact";
import "../core/i18n-reader";
import { t } from "../core/i18n";
import { Icon, ICON } from "./icons";
import { useBackCloses } from "./sheet";
import "./picture.css";

export interface PictureAct { label: string; name?: string; icon: string; run: () => void }
export interface View { z: number; x: number; y: number } // how much larger, and how far its middle is from the middle of the screen
interface Point { x: number; y: number }
const MOST = 6;

// Larger or smaller around a point (from the middle of the screen): what was under the fingers stays under them
export function zoomAt(v: View, z: number, from: Point, to: Point = from): View {
  const next = Math.min(MOST, Math.max(1, z)), k = next / v.z;
  return { z: next, x: to.x - (from.x - v.x) * k, y: to.y - (from.y - v.y) * k };
}
// It never leaves the screen: a side that is wider than the screen reaches its edges, one that is not stays in the middle
export function within(v: View, size: { w: number; h: number }, room: { w: number; h: number }): View {
  const hold = (at: number, side: number, space: number) => { const over = Math.max(0, (side * v.z - space) / 2); return Math.min(over, Math.max(-over, at)); };
  return { z: v.z, x: hold(v.x, size.w, room.w), y: hold(v.y, size.h, room.h) };
}

export function showPicture(from: Element, caption = "", acts: PictureAct[] = []) {
  const host = document.createElement("div"); document.body.append(host);
  render(<Picture from={from} caption={caption} acts={acts} gone={() => { render(null, host); host.remove(); }} />, host);
}

function Picture({ from, caption, acts, gone }: { from: Element; caption: string; acts: PictureAct[]; gone: () => void }) {
  const box = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), held = useRef<HTMLDivElement>(null);
  const close = useBackCloses(gone, box);
  useLayoutEffect(() => {
    const it = from.cloneNode(true) as HTMLElement; it.removeAttribute("width"); it.removeAttribute("height"); it.removeAttribute("style"); it.removeAttribute("data-b");
    held.current!.replaceChildren(it);
    // it grows out of its place on the page
    const a = from.getBoundingClientRect(), b = held.current!.getBoundingClientRect();
    if (a.width && b.width && !matchMedia("(prefers-reduced-motion: reduce)").matches)
      held.current!.animate([{ translate: `${a.left + a.width / 2 - b.left - b.width / 2}px ${a.top + a.height / 2 - b.top - b.height / 2}px`, scale: String(a.width / b.width) }, {}], { duration: 240, easing: "cubic-bezier(.2, .8, .2, 1)" });
  }, []);
  useEffect(() => {
    const el = stage.current!, it = held.current!, off = new AbortController(), fingers = new Map<number, Point>();
    let v: View = { z: 1, x: 0, y: 0 }, start: { v: View; at: Point; d: number; t: number } | null = null, last = { t: 0, x: 0, y: 0 }, moved = false;
    const size = () => ({ w: it.offsetWidth, h: it.offsetHeight }), room = () => ({ w: el.clientWidth, h: el.clientHeight });
    const mid = (p: Point) => { const r = el.getBoundingClientRect(); return { x: p.x - r.left - r.width / 2, y: p.y - r.top - r.height / 2 }; };
    const put = (next: View, slowly = false) => {
      v = next; it.style.transition = slowly ? "transform .24s cubic-bezier(.2, .8, .2, 1)" : "none";
      it.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.z})`; el.dataset.zoom = v.z.toFixed(2);
      box.current!.style.setProperty("--away", String(v.z > 1 ? 0 : Math.min(1, Math.max(0, v.y) / 300)));
    };
    const larger = (z: number, at: Point, slowly = false) => put(within(zoomAt(v, z, at), size(), room()), slowly);
    const grip = () => { const p = [...fingers.values()], [a, b = a] = p; return { at: mid({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }), d: Math.hypot(a.x - b.x, a.y - b.y) }; };
    const on = <E extends Event>(kind: string, f: (e: E) => void, to: EventTarget = el) => to.addEventListener(kind, f as EventListener, { signal: off.signal, passive: false });
    const hold = (now: number) => { start = fingers.size ? { v, ...grip(), t: now } : null; };
    on<PointerEvent>("pointerdown", e => { if (fingers.size > 1) return; el.setPointerCapture(e.pointerId); if (!fingers.size) moved = false; fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); hold(e.timeStamp); });
    on<PointerEvent>("pointermove", e => {
      if (!fingers.has(e.pointerId) || !start) return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const g = grip(); if (Math.hypot(g.at.x - start.at.x, g.at.y - start.at.y) > 8 || fingers.size > 1) moved = true;
      if (!moved) return;
      if (fingers.size > 1) put(within(zoomAt(start.v, start.v.z * g.d / (start.d || 1), start.at, g.at), size(), room()));
      else if (start.v.z > 1) put(within({ z: start.v.z, x: start.v.x + g.at.x - start.at.x, y: start.v.y + g.at.y - start.at.y }, size(), room()));
      else put({ z: 1, x: 0, y: Math.max(0, g.at.y - start.at.y) });
    });
    const up = (e: PointerEvent) => {
      if (!fingers.delete(e.pointerId)) return;
      const s = start; hold(e.timeStamp); if (fingers.size) return;
      if (v.z === 1 && v.y > 0) { if (v.y > 110 || s && v.y / Math.max(1, e.timeStamp - s.t) > 0.6) close(); else put({ z: 1, x: 0, y: 0 }, true); return; }
      if (moved || e.type !== "pointerup") return;
      const twice = e.timeStamp - last.t < 320 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 30;
      last = twice ? { t: 0, x: 0, y: 0 } : { t: e.timeStamp, x: e.clientX, y: e.clientY };
      if (twice) larger(v.z > 1 ? 1 : 2.5, mid({ x: e.clientX, y: e.clientY }), true);
    };
    on<PointerEvent>("pointerup", up); on<PointerEvent>("pointercancel", up);
    on<WheelEvent>("wheel", e => { e.preventDefault(); larger(v.z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), mid({ x: e.clientX, y: e.clientY })); });
    // a trackpad in WebKit says it in its own words
    let was = 1; type Pinch = Event & { scale: number; clientX: number; clientY: number };
    on<Pinch>("gesturestart", e => { e.preventDefault(); was = v.z; }); on<Pinch>("gesturechange", e => { e.preventDefault(); if (!fingers.size) larger(was * e.scale, mid({ x: e.clientX, y: e.clientY })); });
    on<KeyboardEvent>("keydown", e => { if (e.key === "+" || e.key === "=") larger(v.z * 1.4, { x: 0, y: 0 }, true); else if (e.key === "-") larger(v.z / 1.4, { x: 0, y: 0 }, true); }, window);
    on("resize", () => put({ z: 1, x: 0, y: 0 }), window);
    put(v);
    return () => off.abort();
  }, []);
  return (
    <div class="picview" role="dialog" aria-modal="true" aria-label={(from as HTMLImageElement).alt || t("reader.picture")} tabIndex={-1} ref={box}>
      <div class="pv-stage" ref={stage}><div class="pv-it" ref={held} /></div>
      <button type="button" class="icon pv-x" aria-label={t("reader.close")} onClick={() => close()}><Icon d={ICON.close} size={20} w={2} /></button>
      {(caption || acts.length > 0) && <div class="pv-foot">
        {caption && <p>{caption}</p>}
        {acts.length > 0 && <div class="pv-acts">{acts.map(a => <button type="button" key={a.label} aria-label={a.name} onClick={() => close(a.run)}><Icon d={a.icon} size={19} />{a.label}</button>)}</div>}
      </div>}
    </div>
  );
}
