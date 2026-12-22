// The graph of books, the reader's tags and the links they keep, drawn with sigma.js (WebGL). Loaded only when the
// Graph view opens, so it never counts toward the first paint. Books start around their cluster, ForceAtlas2 settles them in slices that give the page back to the
// browser between each, and labels follow sigma's zoom rule: a name shows once its dot is big enough on screen.
import Graph from "graphology";
import forceAtlas2 from "graphology-layout-forceatlas2";
import Sigma from "sigma";
import type { LatticeData, SemanticRelation } from "../core/ideas";
import { placeLabels } from "./graph-labels";

export interface GraphHandle {
  destroy(): void;
  /** books/nodes to keep bright (null: all); everything else fades */
  show(ids: Set<string> | null): void;
  select(id: string | null): void;
  zoomTo(id: string): void;
  zoomIn(): void;
  zoomOut(): void;
  resetView(): void;
  resize(): void;
  ms: { layout: number };
}
const noop = () => {};
const deadHandle = (ms: number, el: HTMLElement): GraphHandle => ({ ms: { layout: ms }, destroy() { el.remove(); }, show: noop, select: noop, zoomTo: noop, zoomIn: noop, zoomOut: noop, resetView: noop, resize: noop });
const shortLabel = (t: string, max = 32) => t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
const GOLDEN = 2.399963;
const LABEL_PX = 12; // sigma's default label size
const hex = (h: number, s: number, l: number) => {
  const a = s * Math.min(l, 1 - l), f = (n: number) => { const k = (n + h / 30) % 12, c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return Math.round(255 * c).toString(16).padStart(2, "0"); };
  return `#${f(0)}${f(8)}${f(4)}`;
};
export const clusterColor = (i: number, dark: boolean) => hex((i * 137.508) % 360, 0.62, dark ? 0.62 : 0.45);

// A graph of one or two nodes can have a bounding box with no width. Sigma 4 scales node sizes relative to graph
// coordinate extent, so a tiny box blows a single node up to fill the entire viewport. Give sparse graphs a generous
// padded box relative to the largest node size and refresh immediately so Sigma recomputes its normalization.
function guardTinyBBox(sigma: Sigma, g: Graph) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, maxSize = 4;
  g.forEachNode((id, a) => {
    const x = Number.isFinite(a.x) ? (a.x as number) : 0;
    const y = Number.isFinite(a.y) ? (a.y as number) : 0;
    const s = Number.isFinite(a.size) ? (a.size as number) : 4;
    if (s > maxSize) maxSize = s;
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
      g.setNodeAttribute(id, "x", x);
      g.setNodeAttribute(id, "y", y);
    }
    if (g.order <= 5) g.setNodeAttribute(id, "forceLabel", true);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  });
  const spanX = Number.isFinite(minX) ? maxX - minX : 0;
  const spanY = Number.isFinite(minY) ? maxY - minY : 0;
  const span = Math.max(spanX, spanY);
  const minSpan = maxSize * 20;
  const skewed = span > 0 && (spanX < span * 0.25 || spanY < span * 0.25);
  if (g.order <= 3 || !Number.isFinite(minX) || span < minSpan || skewed) {
    const cx = Number.isFinite(minX) ? (minX + maxX) / 2 : 0;
    const cy = Number.isFinite(minY) ? (minY + maxY) / 2 : 0;
    const pad = Math.max(minSpan / 2, span * 0.6);
    sigma.setCustomBBox({ x: [cx - pad, cx + pad], y: [cy - pad, cy + pad] });
    sigma.refresh();
  }
}

// Obsidian-style node dragging: while a node is held the camera is switched off, so the node moves alone and the
// graph never pans under the finger or the mouse. Mouse and touch share one path. Nearby nodes follow on a damped
// spring (1 hop strongly, 2 hops lightly, at most 24 each) so the graph feels elastic and settles after release.
function attachNodeDrag(sigma: Sigma, g: Graph, onClick: (node: string) => void) {
  let dragged: string | null = null;
  let didDrag = false;
  const cam = sigma.getCamera();
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  type Follower = { id: string; k: number; rx: number; ry: number; vx: number; vy: number };
  let followers: Follower[] = [];
  let anchor = { x: 0, y: 0 }, delta = { x: 0, y: 0 }, raf = 0;
  const CAP = 24;
  const pick = (node: string) => {
    const out: Follower[] = [], seen = new Set([node]);
    const add = (id: string, k: number) => { seen.add(id); out.push({ id, k, rx: g.getNodeAttribute(id, "x") as number, ry: g.getNodeAttribute(id, "y") as number, vx: 0, vy: 0 }); };
    const one: string[] = [];
    for (const nb of g.neighbors(node)) { if (one.length >= CAP) break; one.push(nb); add(nb, 0.18); }
    let two = 0;
    for (const nb of one) {
      for (const nn of g.neighbors(nb)) { if (two >= CAP) break; if (seen.has(nn)) continue; two++; add(nn, 0.07); }
      if (two >= CAP) break;
    }
    return out;
  };
  const tick = () => {
    raf = 0;
    let moving = !!dragged;
    for (const f of followers) {
      if (!g.hasNode(f.id)) continue;
      const tx = f.rx + delta.x * f.k, ty = f.ry + delta.y * f.k;
      const x = g.getNodeAttribute(f.id, "x") as number, y = g.getNodeAttribute(f.id, "y") as number;
      f.vx = (f.vx + (tx - x) * 0.22) * 0.68; f.vy = (f.vy + (ty - y) * 0.22) * 0.68;
      g.setNodeAttribute(f.id, "x", x + f.vx); g.setNodeAttribute(f.id, "y", y + f.vy);
      if (Math.abs(f.vx) + Math.abs(f.vy) > 1e-4 || Math.abs(tx - x) + Math.abs(ty - y) > 1e-3) moving = true;
    }
    if (moving) raf = requestAnimationFrame(tick);
  };
  const start = (node: string) => {
    dragged = node;
    didDrag = false;
    cam.enabled = false;
    g.setNodeAttribute(node, "highlighted", true);
    if (!reduce) {
      followers = pick(node);
      anchor = { x: g.getNodeAttribute(node, "x") as number, y: g.getNodeAttribute(node, "y") as number };
      delta = { x: 0, y: 0 };
    }
  };
  const move = (p: { x: number; y: number }, e: { preventSigmaDefault(): void; original: Event }) => {
    if (!dragged) return;
    didDrag = true;
    const pos = sigma.viewportToGraph(p);
    g.setNodeAttribute(dragged, "x", pos.x);
    g.setNodeAttribute(dragged, "y", pos.y);
    if (followers.length) { delta = { x: pos.x - anchor.x, y: pos.y - anchor.y }; if (!raf) raf = requestAnimationFrame(tick); }
    e.preventSigmaDefault();
    if (e.original.cancelable) e.original.preventDefault();
    e.original.stopPropagation();
  };
  const end = () => {
    cam.enabled = true;
    if (dragged) {
      if (g.hasNode(dragged)) g.removeNodeAttribute(dragged, "highlighted");
      dragged = null;
      if (followers.length && !raf) raf = requestAnimationFrame(tick); // keep running until the springs settle
    }
  };
  sigma.on("downNode", ({ node }) => start(node));
  // a finger has no hover, so sigma names no node under it and the drag became a pan of the whole graph (measured
  // 2026-12-08, eval graph-drag --phone): find the node under the finger ourselves, with a little slop for a thumb
  sigma.getTouchCaptor().on("touchdown", e => {
    const p = e.touches.length === 1 ? e.touches[0] : null;
    if (!p || dragged) return;
    let best: string | null = null, bestD = Infinity;
    g.forEachNode(id => {
      const d = sigma.getNodeDisplayData(id); if (!d) return;
      const v = sigma.framedGraphToViewport(d), r = sigma.scaleSize(d.size) + 6, dist = Math.hypot(v.x - p.x, v.y - p.y);
      if (dist <= r && dist < bestD) { best = id; bestD = dist; }
    });
    if (best) start(best);
  });
  sigma.getMouseCaptor().on("mousemovebody", e => move(e, e));
  sigma.getTouchCaptor().on("touchmove", e => { if (e.touches[0]) move(e.touches[0], e); });
  sigma.getMouseCaptor().on("mouseup", end);
  sigma.getTouchCaptor().on("touchup", end);
  sigma.getMouseCaptor().on("mouseleave", end);
  sigma.on("clickNode", ({ node }) => {
    if (didDrag) { didDrag = false; return; }
    onClick(node);
  });
  return () => { if (raf) cancelAnimationFrame(raf); raf = 0; followers = []; };
}

const REL_COLOR: Record<SemanticRelation, [string, string]> = {
  supports: ["#52b788", "#2d6a4f"],
  contrasts: ["#e07a5f", "#b5402b"],
  applies: ["#64a6bd", "#256d85"],
  analogous: ["#e9c46a", "#a67c00"],
  derived: ["#b388eb", "#6a3fb5"],
};

export async function drawLatticeGraph(parent: HTMLElement, data: LatticeData, on: { pick(id: string | null): void }, dark: boolean): Promise<GraphHandle> {
  const t0 = performance.now();
  const el = document.createElement("div"); el.style.cssText = "position:absolute;inset:0"; parent.appendChild(el);
  const g = new Graph({ type: "undirected" });
  const compact = parent.clientWidth > 0 && parent.clientWidth < 520;
  const n = data.nodes.length, ring = Math.max(5.5, Math.sqrt(n) * 3.8);

  // Domains on distinct arcs; models sit on their domain's arc, each book in a phyllotaxis disc around its first model.
  const K = Math.max(1, data.clusters.length);
  const arc = (c: number) => (c / K) * Math.PI * 2;
  const modelOf = new Map<string, string>(), modelIdx = new Map<string, number>(), modelsIn = new Array<number>(K + 1).fill(0);
  for (const node of data.nodes) if (node.kind === "model") modelIdx.set(node.id, modelsIn[node.cluster] = (modelsIn[node.cluster] ?? 0) + 1);
  for (const node of data.nodes) if (node.kind === "model") for (const b of node.books || []) if (!modelOf.has(b)) modelOf.set(b, node.id);
  const modelPos = new Map<string, { x: number; y: number }>();
  for (const node of data.nodes) if (node.kind === "model") {
    const c = node.cluster, k = modelIdx.get(node.id)! - 1, cnt = modelsIn[c] || 1;
    const sa = arc(c) + ((k + 0.5) / cnt - 0.5) * (Math.PI * 2 / K) * 0.7, R = ring * (0.45 + 0.25 * ((k % 2)));
    modelPos.set(node.id, { x: R * Math.cos(sa), y: R * Math.sin(sa) });
  }
  const around = new Map<string, number>();
  data.nodes.forEach(node => {
    const isModel = node.kind === "model", c = node.cluster;
    let x: number, y: number;
    if (isModel) ({ x, y } = modelPos.get(node.id)!);
    else {
      const mid = modelOf.get(node.id) ?? (node.bookId ? modelOf.get(node.bookId) : undefined);
      const base = (mid && modelPos.get(mid)) || { x: ring * 0.95 * Math.cos(arc(c)), y: ring * 0.95 * Math.sin(arc(c)) };
      const key = mid ?? `c${c}`, m = around.get(key) ?? 0; around.set(key, m + 1);
      const r = 0.55 + 0.5 * Math.sqrt(m + 0.5) * (ring / 14), th = m * GOLDEN + arc(c);
      x = base.x + r * Math.cos(th); y = base.y + r * Math.sin(th);
    }
    const baseModel = compact ? 3.4 : 4.0;
    const size = isModel ? Math.min(compact ? 6.2 : 8.0, baseModel + Math.sqrt((node.books || []).length) * 0.85) : Math.min(compact ? 4.6 : 5.8, Math.max(2.6, node.weight * 0.62));
    const modelColor = node.modelId ? clusterColor(c, dark) : (dark ? "#e8c47a" : "#9c6b1c");
    g.addNode(node.id, {
      x, y, size,
      color: isModel ? modelColor : clusterColor(c, dark),
      label: isModel ? node.label : shortLabel(node.label, compact ? 24 : 32),
      cluster: c,
      kind: node.kind,
      isRealModel: !!node.modelId,
      forceLabel: false,
    });
  });

  const baseEdge = dark ? "rgba(220,215,205,0.26)" : "rgba(50,45,40,0.22)";
  for (const e of data.edges) {
    if (!g.hasNode(e.from) || !g.hasNode(e.to) || e.from === e.to) continue;
    const color = e.relation ? REL_COLOR[e.relation][dark ? 0 : 1] : baseEdge;
    const size = e.relation ? (e.status === "accepted" ? 2.6 : 1.8) : 1.1;
    if (g.hasEdge(e.from, e.to)) {
      if (e.relation) { g.setEdgeAttribute(e.from, e.to, "color", color); g.setEdgeAttribute(e.from, e.to, "size", size); }
    } else {
      g.addEdge(e.from, e.to, { size, color });
    }
  }

  const settings = {
    ...forceAtlas2.inferSettings(g),
    barnesHutOptimize: n > 120,
    barnesHutTheta: n > 300 ? 1.0 : 0.5,
    adjustSizes: n < 200,
    scalingRatio: n < 30 ? 22 : n < 120 ? 14 : 6,
    gravity: n < 30 ? 0.15 : n < 120 ? 0.25 : 0.6,
    slowDown: 1.5 + Math.log(n + 1) * 0.6,
    linLogMode: true,
    outboundAttractionDistribution: true,
  };
  if (g.order > 1) {
    const total = n > 400 ? 64 : 160, slice = n > 400 ? 16 : 8;
    await new Promise<void>(done => {
      let it = 0;
      const step = () => {
        if (!el.isConnected) return done();
        forceAtlas2.assign(g, { iterations: slice, settings });
        it += slice;
        if (it >= total) done(); else setTimeout(step, 0);
      };
      step();
    });
  }

  // a few loose dots far out set the view's frame, so the dense core showed at a third of the box: pull every dot
  // within 2.2 times the typical distance from the centre (its direction kept), so the frame is the graph
  if (g.order > 8) {
    let cx = 0, cy = 0; g.forEachNode((_, a) => { cx += a.x; cy += a.y; }); cx /= g.order; cy /= g.order;
    const d: number[] = []; g.forEachNode((_, a) => d.push(Math.hypot(a.x - cx, a.y - cy)));
    d.sort((a, b) => a - b);
    const cap = 2.2 * (d[Math.floor(d.length / 2)] || 1);
    g.forEachNode((id, a) => {
      const r = Math.hypot(a.x - cx, a.y - cy);
      if (r > cap) { const k = (cap + Math.log1p(r - cap) * 0.15 * cap) / r; g.mergeNodeAttributes(id, { x: cx + (a.x - cx) * k, y: cy + (a.y - cy) * k }); }
    });
  }

  // a layout wider than tall drawn in a phone's tall box filled the width and left half the height empty: turn it a
  // quarter so its long side runs along the box's long side (a force layout has no meaningful up or right)
  const fitRatio = compact ? 1.0 : 1.05;
  if (g.order > 2) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    g.forEachNode((_, a) => { x0 = Math.min(x0, a.x); x1 = Math.max(x1, a.x); y0 = Math.min(y0, a.y); y1 = Math.max(y1, a.y); });
    const w = el.clientWidth, h = el.clientHeight, sx = x1 - x0, sy = y1 - y0;
    const tall = (a: number, b: number) => a > b * 1.15;
    const turn = w > 0 && h > 0 && Number.isFinite(sx + sy) && ((tall(h, w) && tall(sx, sy)) || (tall(w, h) && tall(sy, sx)));
    if (turn) g.forEachNode((id, a) => g.mergeNodeAttributes(id, { x: a.y, y: a.x }));
    // then stretch it along the box's long side (at most 1.8 times; a force layout's distances are only roughly meant):
    // a square graph in a phone's tall box filled the width and left the top and bottom empty
    const [gx, gy] = turn ? [sy, sx] : [sx, sy];
    if (w > 0 && h > 0 && gx > 0 && gy > 0) {
      const want = h / w, have = gy / gx;
      const ky = want > have * 1.1 ? Math.min(1.8, want / have) : 1, kx = have > want * 1.1 ? Math.min(1.8, have / want) : 1;
      if (ky > 1 || kx > 1) g.forEachNode((id, a) => g.mergeNodeAttributes(id, { x: a.x * kx, y: a.y * ky }));
    }
  }
  if (!el.isConnected) return deadHandle(performance.now() - t0, el);
  const sigma = new Sigma(g, el, {
    styles: {
      nodes: {
        color: { attribute: "color" },
        size: { attribute: "size" },
        label: { attribute: "label" },
        labelColor: dark ? "#e8e2d6" : "#1d1a16",
        labelSize: LABEL_PX,
        labelVisibility: (a: Record<string, unknown>) => a.forceLabel ? "visible" : a.crowded ? "hidden" : "auto",
        labelPosition: { attribute: "labelSide", defaultValue: "right" },
      },
    },
    settings: { labelDensity: compact ? 0.32 : 0.45, labelGridCellSize: compact ? 150 : 135, labelRenderedSizeThreshold: compact ? 5.2 : 5.5, hideEdgesOnMove: true, minCameraRatio: 0.12, maxCameraRatio: 4.5, enableEdgeEvents: false, enableCameraRotation: true, enableCameraMouseRotation: true, labelPixelSnapping: true },
  });
  guardTinyBBox(sigma, g);
  const cam = sigma.getCamera();
  cam.setState({ x: 0.5, y: 0.5, ratio: fitRatio, angle: 0 });
  cam.on("updated", st => {
    if (!Number.isFinite(st.x) || !Number.isFinite(st.y) || !Number.isFinite(st.ratio) || st.ratio < 0.08 || st.ratio > 6) {
      cam.setState({ x: 0.5, y: 0.5, ratio: fitRatio, angle: 0 });
    }
  });
  const layout = performance.now() - t0;

  // sigma picks names by a coarse grid, so names in neighbouring cells still overlapped (two titles near the top of a
  // phone's graph), and a name right of a dot near the edge ran off the canvas. After each camera move every shown name
  // goes on the side of its dot where it stays inside the box and clear of the names placed before it (chosen ones, then
  // bigger dots); a name with no room on either side waits until the reader zooms in.
  const pen = document.createElement("canvas").getContext("2d");
  if (pen) pen.font = `${LABEL_PX}px sans-serif`;
  let crowded = new Set<string>();
  const declutter = () => {
    if (!pen || !el.isConnected) return;
    const ids = new Set([...sigma.getNodeDisplayedLabels(), ...crowded]);
    g.forEachNode((id, a) => { if (a.forceLabel) ids.add(id); });
    const items = [...ids].filter(id => g.hasNode(id)).map(id => {
      const a = g.getNodeAttributes(id), at = sigma.graphToViewport({ x: a.x as number, y: a.y as number });
      return { id, x: at.x, y: at.y, r: sigma.scaleSize(a.size as number) + 4, w: pen.measureText(String(a.label ?? "")).width, rank: (a.forceLabel ? 1e6 : 0) + (a.size as number), forced: !!a.forceLabel };
    });
    const next = new Set<string>();
    const at0 = el.getBoundingClientRect(), dots: number[][] = [];
    g.forEachNode((_, a) => { const p = sigma.graphToViewport({ x: a.x as number, y: a.y as number }), r = sigma.scaleSize(a.size as number); if (p.x > -r && p.x < at0.width + r && p.y > -r && p.y < at0.height + r) dots.push([p.x - r, p.y - r, p.x + r, p.y + r]); });
    const buttons = [...(el.parentElement?.querySelectorAll(".gctl") ?? [])].map(b => { const q = b.getBoundingClientRect(); return [q.left - at0.left, q.top - at0.top, q.right - at0.left, q.bottom - at0.top]; });
    for (const [id, side] of placeLabels(items, el.clientWidth, LABEL_PX + 4, [...dots, ...buttons])) {
      if (!side) { next.add(id); continue; }
      if (g.getNodeAttribute(id, "labelSide") !== side) g.setNodeAttribute(id, "labelSide", side);
    }
    for (const id of crowded) if (!next.has(id) && g.hasNode(id)) g.setNodeAttribute(id, "crowded", false);
    for (const id of next) if (!crowded.has(id)) g.setNodeAttribute(id, "crowded", true);
    crowded = next;
  };
  let settle = 0;
  const declutterSoon = () => { clearTimeout(settle); settle = window.setTimeout(declutter, 120); };
  cam.on("updated", declutterSoon);
  requestAnimationFrame(declutter);

  let sel: string | null = null, shown: Set<string> | null = null;
  const paint = () => {
    const neigh = sel && g.hasNode(sel) ? new Set([sel, ...g.neighbors(sel)]) : null;
    g.forEachNode((id, a) => {
      const isModel = a.kind === "model";
      const dim = (shown && !shown.has(id)) || (neigh && !neigh.has(id)) || false;
      const baseColor = isModel && !a.isRealModel ? (dark ? "#e8c47a" : "#9c6b1c") : clusterColor(a.cluster as number, dark);
      g.setNodeAttribute(id, "color", dim ? (dark ? "#2e2e36" : "#dcdce2") : baseColor);
      g.setNodeAttribute(id, "zIndex", id === sel ? 4 : isModel ? 2 : dim ? 0 : 1);
      g.setNodeAttribute(id, "forceLabel", id === sel || (!!neigh && neigh.has(id)));
    });
    sigma.refresh();
    declutterSoon();
  };
  const stopDrag = attachNodeDrag(sigma, g, node => { sel = node; paint(); on.pick(node); });
  sigma.on("clickStage", () => { if (sel) { sel = null; paint(); on.pick(null); } });

  return {
    ms: { layout },
    destroy() { clearTimeout(settle); stopDrag(); sigma.kill(); el.remove(); },
    show(ids) { shown = ids; paint(); },
    select(id) { sel = id; paint(); },
    zoomTo(id) { const p = sigma.getNodeDisplayData(id); if (p) sigma.getCamera().animate({ x: p.x, y: p.y, ratio: 0.3, angle: 0 }, { duration: 300 }); },
    zoomIn() { const cam = sigma.getCamera(); cam.animate({ ratio: Math.max(0.05, cam.ratio * 0.65) }, { duration: 200 }); },
    zoomOut() { const cam = sigma.getCamera(); cam.animate({ ratio: Math.min(8, cam.ratio * 1.45) }, { duration: 200 }); },
    resetView() { sigma.getCamera().animate({ x: 0.5, y: 0.5, ratio: fitRatio, angle: 0 }, { duration: 250 }); },
    resize() { sigma.resize(); sigma.refresh(); declutterSoon(); },
  };
}
