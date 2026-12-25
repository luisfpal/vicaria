// A paper's type is 6 px high when its page is as wide as a phone. Two fingers make the pages any size; two taps bring
// the column under them to the width of the screen, or the whole page back; a trackpad's pinch does the same. While the
// fingers move the pages are only scaled. Then they take their new width and are drawn again, so the words stay sharp.
// The size lives on the element, so the next part of the paper opens at it.
type Point = { x: number; y: number };
type Touched = Point & { t: number; el: Element; a: DOMRect };
const EDGE = 12, within = (z: number) => Math.min(5, Math.max(1, z));

export function zoomPages(root: HTMLElement, signal: AbortSignal) {
  const pages = [...root.querySelectorAll<HTMLElement>(".pdfpage")], box = (p: Element) => p.getBoundingClientRect();
  const pageAt = (y: number) => pages.find(p => box(p).bottom > y) ?? pages.at(-1)!;
  const zoom = () => +root.style.getPropertyValue("--pz") || 1;
  const on = <E extends Event>(kind: string, f: (e: E) => void) => root.addEventListener(kind, f as EventListener, { signal, passive: false });

  // the pages at another size, what was at one point of the screen now at another
  const set = (z: number, from: Point, to: Point) => {
    const p = pageAt(from.y), a = box(p);
    root.style.setProperty("--pz", z.toFixed(3));
    const b = box(p);
    root.scrollLeft += b.left + (from.x - a.left) / a.width * b.width - to.x;
    scrollBy(0, b.top + (from.y - a.top) / a.height * b.height - to.y);
  };

  // scaled only, around a point, and where that leaves them
  let held: { from: Point; to: Point; k: number } | null = null;
  const hold = (from: Point) => {
    held = { from, to: from, k: 1 };
    const at = pages.map(box);
    pages.forEach((p, i) => { p.style.transformOrigin = `${from.x - at[i].left}px ${from.y - at[i].top}px`; p.style.willChange = "transform"; });
  };
  const scale = (k: number, to: Point, slowly = "") => {
    Object.assign(held!, { k, to });
    for (const p of pages) { p.style.transition = slowly; p.style.transform = `translate(${to.x - held!.from.x}px, ${to.y - held!.from.y}px) scale(${k})`; }
  };
  const settle = () => {
    clearTimeout(gliding); gliding = 0; if (!held) return;
    const { from, to, k } = held; held = null;
    for (const p of pages) p.style.transform = p.style.transformOrigin = p.style.transition = p.style.willChange = "";
    const z = within(zoom() * k); set(z < 1.08 ? 1 : z, from, to);
  };
  let gliding = 0;
  const glide = (z: number, from: Point, to: Point) => { hold(from); void root.offsetWidth; scale(z / zoom(), to, "transform .24s ease-out"); gliding = window.setTimeout(settle, 250); };

  // the paragraphs long enough to fill their column, on the page at a height, and how far a point lies outside them
  const texts = (y: number) => [...pageAt(y).querySelectorAll(".pl")].filter(p => p.textContent!.length > 120).map(box);
  const beside = (r: DOMRect, x: number) => Math.max(r.left - x, x - r.right, 0), above = (r: DOMRect, y: number) => Math.max(r.top - y, y - r.bottom, 0);
  const twice = (at: Point) => {
    if (zoom() > 1) { glide(1, { x: box(pageAt(at.y)).left, y: at.y }, { x: EDGE, y: at.y }); return; }
    const c = texts(at.y).filter(r => !beside(r, at.x)).sort((a, b) => above(a, at.y) - above(b, at.y))[0], z = c ? within((root.clientWidth - 2 * EDGE) / c.width) : 1;
    if (z > 1.15) glide(z, { x: c.left, y: at.y }, { x: EDGE, y: at.y }); else glide(2, at, at);
  };

  // moved sideways over text by a finger: once it rests, the column nearest the middle of the screen comes in whole
  let touching: boolean | null = null, moved = false, resting = 0; // null: no finger yet, so a mouse or keys move the page
  const rest = () => { clearTimeout(resting); resting = window.setTimeout(() => {
    if (touching !== false || held) return;
    const x = innerWidth / 2, y = innerHeight / 2, c = texts(y).filter(r => above(r, y) < 120).sort((a, b) => beside(a, x) - beside(b, x))[0];
    if (c && c.width > innerWidth * 0.6 && c.width < innerWidth && (c.left < 0 || c.right > innerWidth)) root.scrollBy({ left: c.left - EDGE, behavior: "smooth" });
  }, 140); };
  root.addEventListener("scroll", () => { moved = true; rest(); }, { signal, passive: true });

  const two = ({ touches: [a, b] }: TouchEvent) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1 });
  let apart = 0, once = 0, down: Touched | null = null, tapped: Touched | null = null;
  on<TouchEvent>("touchstart", e => {
    if (gliding) settle();
    touching = true; moved = false;
    const [f] = e.touches; down = e.touches.length === 1 ? { x: f.clientX, y: f.clientY, t: e.timeStamp, el: e.target as Element, a: box(e.target as Element) } : null;
    if (e.touches.length !== 2) return;
    e.preventDefault(); tapped = null; const p = two(e); apart = p.d; hold(p);
  });
  on<TouchEvent>("touchmove", e => {
    if (!held || !apart || e.touches.length !== 2) return;
    e.preventDefault(); const p = two(e); scale(within(zoom() * p.d / apart) / zoom(), p);
  });
  on<TouchEvent>("touchend", e => {
    touching = e.touches.length > 0; if (moved) rest();
    if (apart) { if (e.touches.length < 2) { apart = 0; settle(); } return; }
    const [f] = e.changedTouches, at = { x: f.clientX, y: f.clientY, t: e.timeStamp }, near = (p: Point, px: number) => Math.hypot(p.x - at.x, p.y - at.y) < px;
    const tap = down && near(down, 12) && at.t - down.t < 300 ? { ...down, t: at.t } : null; down = null;
    if (!tap) { tapped = null; return; }
    if (tapped && near(tapped, 40) && at.t - tapped.t < 400) { e.preventDefault(); clearTimeout(once); tapped = null; twice(at); } else tapped = tap;
  });
  on("touchcancel", () => { touching = false; apart = 0; down = tapped = null; settle(); if (moved) rest(); });
  // one tap waits a moment for the second: it would send the voice to that sentence, or open the highlight under it
  root.addEventListener("click", e => {
    if (!e.isTrusted || !tapped || e.timeStamp - tapped.t > 700) return;
    e.stopPropagation(); const { el, a, x, y } = tapped; // what the finger touched: the page may have moved since, with the voice
    once = window.setTimeout(() => { const b = box(el); el.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x + b.left - a.left, clientY: y + b.top - a.top })); }, 300);
  }, { signal, capture: true });

  // a trackpad: Chromium and WebView2 send its pinch as a wheel with Control held, WebKit as gestures
  let z0 = 1;
  on<WheelEvent>("wheel", e => { if (!e.ctrlKey) return; e.preventDefault(); const at = { x: e.clientX, y: e.clientY }; set(within(zoom() * Math.exp(Math.max(-25, Math.min(25, -e.deltaY)) / 100)), at, at); });
  on("gesturestart", e => { e.preventDefault(); z0 = zoom(); });
  on<MouseEvent & { scale: number }>("gesturechange", e => { e.preventDefault(); if (!held) { const at = { x: e.clientX, y: e.clientY }; set(within(z0 * e.scale), at, at); } });
}

// a place opened in pages wider than the screen: its column comes into view
export function showColumn(root: HTMLElement, el: Element | null) {
  const r = el?.getBoundingClientRect(); if (r && (r.left < 0 || r.right > innerWidth)) root.scrollLeft += r.left - EDGE;
}
