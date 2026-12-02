// The book graph, drawn with sigma.js (WebGL). Loaded only when the Graph view opens, so it never counts toward the
// first paint. Books start around their cluster, ForceAtlas2 settles them in slices that give the page back to the
// browser between each, and labels follow sigma's zoom rule: a name shows once its dot is big enough on screen.
import Graph from "graphology";
import forceAtlas2 from "graphology-layout-forceatlas2";
import Sigma from "sigma";
import type { GraphData, IdeaBook, LatticeData, SemanticRelation } from "../core/ideas";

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
  /** turn the graph by deltaRad (animated, 250 ms) */
  rotate(deltaRad: number): void;
  resetAngle(): void;
  /** on: a one-finger or left-button drag on empty stage turns the graph around its center */
  setRotateMode(on: boolean): void;
  /** called with the camera angle whenever it changes; returns an unsubscribe */
  onAngle(cb: (rad: number) => void): () => void;
  ms: { layout: number };
}
const noop = () => {};
const deadHandle = (ms: number, el: HTMLElement): GraphHandle => ({ ms: { layout: ms }, destroy() { el.remove(); }, show: noop, select: noop, zoomTo: noop, zoomIn: noop, zoomOut: noop, resetView: noop, resize: noop, rotate: noop, resetAngle: noop, setRotateMode: noop, onAngle: () => noop });
const shortLabel = (t: string, max = 32) => t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
const GOLDEN = 2.399963;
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
  const span = Number.isFinite(minX) ? Math.max(maxX - minX, maxY - minY) : 0;
  const minSpan = maxSize * 20;
  if (g.order <= 3 || !Number.isFinite(minX) || span < minSpan) {
    const cx = Number.isFinite(minX) ? (minX + maxX) / 2 : 0;
    const cy = Number.isFinite(minY) ? (minY + maxY) / 2 : 0;
    const pad = Math.max(minSpan / 2, span * 0.8);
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
  sigma.getMouseCaptor().on("mousemovebody", e => move(e, e));
  sigma.getTouchCaptor().on("touchmove", e => { if (e.touches[0]) move(e.touches[0], e); });
  sigma.getMouseCaptor().on("mouseup", end);
  sigma.getTouchCaptor().on("touchup", end);
  sigma.getMouseCaptor().on("mouseleave", end);
  sigma.getMouseCaptor().on("mousedown", () => { if (!sigma.getCustomBBox()) sigma.setCustomBBox(sigma.getBBox()); });
  sigma.on("clickNode", ({ node }) => {
    if (didDrag) { didDrag = false; return; }
    onClick(node);
  });
  return () => { if (raf) cancelAnimationFrame(raf); raf = 0; followers = []; };
}

// Rotation: right-drag and two-finger twist are sigma's own; this adds animated steps, a reset, and a "rotate mode"
// where a plain drag on empty stage turns the graph around the canvas center (dragging a node still moves the node).
function attachRotation(sigma: Sigma) {
  const cam = sigma.getCamera();
  let mode = false, turning = false, a0 = 0, c0 = 0;
  const ang = (p: { x: number; y: number }) => { const el = sigma.getContainer(); return Math.atan2(p.y - el.offsetHeight / 2, p.x - el.offsetWidth / 2); };
  const begin = (p: { x: number; y: number }) => { if (!mode) return; turning = true; a0 = ang(p); c0 = cam.angle; cam.enabled = false; };
  const turn = (p: { x: number; y: number }) => { if (turning) cam.setState({ angle: c0 + ang(p) - a0 }); };
  const stop = () => { if (turning) { turning = false; cam.enabled = true; } };
  sigma.on("downStage", e => begin(e.event));
  sigma.getMouseCaptor().on("mousemovebody", e => turn(e));
  sigma.getTouchCaptor().on("touchmove", e => { if (e.touches.length === 1) turn(e.touches[0]); });
  sigma.getMouseCaptor().on("mouseup", stop);
  sigma.getMouseCaptor().on("mouseleave", stop);
  sigma.getTouchCaptor().on("touchup", stop);
  return {
    rotate(d: number) { cam.animate({ angle: cam.angle + d }, { duration: 250 }); },
    resetAngle() { cam.animate({ angle: 0 }, { duration: 250 }); },
    setRotateMode(on: boolean) { mode = on; if (!on) stop(); },
    onAngle(cb: (rad: number) => void) { const f = () => cb(cam.angle); cam.on("updated", f); return () => { cam.off("updated", f); }; },
  };
}

export async function drawGraph(parent: HTMLElement, books: IdeaBook[], data: GraphData, on: { pick(id: string | null): void }, dark: boolean): Promise<GraphHandle> {
  const t0 = performance.now();
  // its own element: a draw that is cancelled while it lays out can never clear the next one's canvases
  const el = document.createElement("div"); el.style.cssText = "position:absolute;inset:0"; parent.appendChild(el);
  const g = new Graph({ type: "undirected" });
  const n = books.length, ring = Math.max(1, Math.sqrt(n)) * 2.2;
  // Seed each cluster in its own radial sector, books in a phyllotaxis disc around the cluster's centre: clusters start
  // apart and tidy, so ForceAtlas2 only has to refine them. Same library, same layout.
  const K = Math.max(1, data.clusters.length), seen = new Array<number>(K).fill(0);
  const disc = ring * 0.3 / Math.sqrt(Math.max(1, n / K));
  data.ids.forEach((id, i) => {
    const c = data.cluster[i], sa = (c / K) * Math.PI * 2, R = ring * (K > 1 ? 0.75 : 0), m = seen[c]++;
    const r = disc * Math.sqrt(m + 0.5) * 2.2, th = m * GOLDEN;
    g.addNode(id, { x: R * Math.cos(sa) + r * Math.cos(th), y: R * Math.sin(sa) + r * Math.sin(th), size: (n > 300 ? 3.5 : 2.5) + Math.min(7, Math.sqrt(books[i].marks) * 0.8), color: clusterColor(c, dark), label: shortLabel(books[i].title), cluster: c });
  });
  const a = n > 300 ? 0.07 : 0.15, edgeColor = dark ? `rgba(200,200,215,${a})` : `rgba(60,60,80,${a + 0.02})`;
  for (const [a, b, w] of data.edges) g.addEdge(data.ids[a], data.ids[b], { size: Math.min(2, 0.3 + w * 0.3), color: edgeColor });

  // Lay out in slices before creating Sigma so scrolling and taps stay live and WebGL paints once on the settled positions.
  const settings = {
    ...forceAtlas2.inferSettings(g),
    barnesHutOptimize: n > 150,
    barnesHutTheta: n > 300 ? 1.0 : 0.5,
    slowDown: 1.5 + Math.log(n + 1) * 0.6,
    linLogMode: true,
    outboundAttractionDistribution: true,
  };
  if (g.order > 1) {
    const total = n > 400 ? 64 : 180, slice = n > 400 ? 16 : 8;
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
  if (!el.isConnected) return deadHandle(performance.now() - t0, el);
  const compact = parent.clientWidth > 0 && parent.clientWidth < 520;
  const sigma = new Sigma(g, el, { styles: { nodes: { color: { attribute: "color" }, size: { attribute: "size" }, label: { attribute: "label" }, labelColor: dark ? "#e8e2d6" : "#1d1a16", labelVisibility: { attribute: "forceLabel", then: "visible", else: "auto" } } }, settings: { labelDensity: compact ? 0.5 : 0.7, labelGridCellSize: compact ? 120 : 90, labelRenderedSizeThreshold: compact ? 5 : 6, hideEdgesOnMove: true, minCameraRatio: 0.03, maxCameraRatio: 8, enableEdgeEvents: false, enableCameraRotation: true, enableCameraMouseRotation: true, labelPixelSnapping: true } });
  guardTinyBBox(sigma, g);
  const layout = performance.now() - t0;

  let sel: string | null = null, shown: Set<string> | null = null;
  const paint = () => {
    g.forEachNode((id, a) => {
      const dim = (shown && !shown.has(id)) || false;
      g.setNodeAttribute(id, "color", dim ? (dark ? "#3a3a44" : "#dcdce2") : clusterColor(a.cluster as number, dark));
      g.setNodeAttribute(id, "zIndex", id === sel ? 3 : dim ? 0 : 1);
      g.setNodeAttribute(id, "forceLabel", id === sel);
    });
    sigma.refresh();
  };
  const stopDrag = attachNodeDrag(sigma, g, node => { sel = node; paint(); on.pick(node); });
  const rot = attachRotation(sigma);
  sigma.on("clickStage", () => { if (sel) { sel = null; paint(); on.pick(null); } });
  return {
    ms: { layout },
    destroy() { stopDrag(); sigma.kill(); el.remove(); },
    show(ids) { shown = ids; paint(); },
    select(id) { sel = id; paint(); },
    zoomTo(id) { const p = sigma.getNodeDisplayData(id); if (p) sigma.getCamera().animate({ x: p.x, y: p.y, ratio: 0.25, angle: 0 }, { duration: 300 }); },
    zoomIn() { const cam = sigma.getCamera(); cam.animate({ ratio: Math.max(0.05, cam.ratio * 0.65) }, { duration: 200 }); },
    zoomOut() { const cam = sigma.getCamera(); cam.animate({ ratio: Math.min(8, cam.ratio * 1.45) }, { duration: 200 }); },
    resetView() { sigma.getCamera().animate({ x: 0.5, y: 0.5, ratio: 1, angle: 0 }, { duration: 250 }); },
    resize() { sigma.resize(); sigma.refresh(); },
    rotate: rot.rotate, resetAngle: rot.resetAngle, setRotateMode: rot.setRotateMode, onAngle: rot.onAngle,
  };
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
    const baseModel = compact ? 3.8 : 4.5;
    const size = isModel ? Math.min(compact ? 7.5 : 10, baseModel + Math.sqrt((node.books || []).length) * 1.2) : Math.min(compact ? 6.5 : 8, Math.max(3.2, node.weight * 0.8));
    g.addNode(node.id, {
      x, y, size,
      color: isModel ? (dark ? "#e8c47a" : "#9c6b1c") : clusterColor(c, dark),
      label: isModel ? node.label : shortLabel(node.label),
      cluster: c,
      kind: node.kind,
      forceLabel: false,
    });
  });

  const baseEdge = dark ? "rgba(200,200,215,0.16)" : "rgba(60,60,80,0.16)";
  for (const e of data.edges) {
    if (!g.hasNode(e.from) || !g.hasNode(e.to) || e.from === e.to) continue;
    const color = e.relation ? REL_COLOR[e.relation][dark ? 0 : 1] : baseEdge;
    const size = e.relation ? (e.status === "accepted" ? 2.4 : 1.6) : 0.8;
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
    adjustSizes: n < 120,
    scalingRatio: n < 30 ? 14 : 3.5,
    gravity: n < 30 ? 0.3 : 1,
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

  if (!el.isConnected) return deadHandle(performance.now() - t0, el);
  const sigma = new Sigma(g, el, {
    styles: {
      nodes: {
        color: { attribute: "color" },
        size: { attribute: "size" },
        label: { attribute: "label" },
        labelColor: dark ? "#e8e2d6" : "#1d1a16",
        labelVisibility: { attribute: "forceLabel", then: "visible", else: "auto" },
      },
    },
    settings: { labelDensity: compact ? 0.5 : 0.75, labelGridCellSize: compact ? 130 : 100, labelRenderedSizeThreshold: compact ? 4 : 5, hideEdgesOnMove: true, minCameraRatio: 0.03, maxCameraRatio: 8, enableEdgeEvents: false, enableCameraRotation: true, enableCameraMouseRotation: true, labelPixelSnapping: true },
  });
  guardTinyBBox(sigma, g);
  const layout = performance.now() - t0;

  let sel: string | null = null, shown: Set<string> | null = null;
  const paint = () => {
    const neigh = sel && g.hasNode(sel) ? new Set([sel, ...g.neighbors(sel)]) : null;
    g.forEachNode((id, a) => {
      const isModel = a.kind === "model";
      const dim = (shown && !shown.has(id)) || (neigh && !neigh.has(id)) || false;
      g.setNodeAttribute(id, "color", dim ? (dark ? "#2e2e36" : "#dcdce2") : isModel ? (dark ? "#e8c47a" : "#9c6b1c") : clusterColor(a.cluster as number, dark));
      g.setNodeAttribute(id, "zIndex", id === sel ? 4 : isModel ? 2 : dim ? 0 : 1);
      g.setNodeAttribute(id, "forceLabel", id === sel || (!!neigh && neigh.has(id)));
    });
    sigma.refresh();
  };
  const stopDrag = attachNodeDrag(sigma, g, node => { sel = node; paint(); on.pick(node); });
  const rot = attachRotation(sigma);
  sigma.on("clickStage", () => { if (sel) { sel = null; paint(); on.pick(null); } });

  return {
    ms: { layout },
    destroy() { stopDrag(); sigma.kill(); el.remove(); },
    show(ids) { shown = ids; paint(); },
    select(id) { sel = id; paint(); },
    zoomTo(id) { const p = sigma.getNodeDisplayData(id); if (p) sigma.getCamera().animate({ x: p.x, y: p.y, ratio: 0.3, angle: 0 }, { duration: 300 }); },
    zoomIn() { const cam = sigma.getCamera(); cam.animate({ ratio: Math.max(0.05, cam.ratio * 0.65) }, { duration: 200 }); },
    zoomOut() { const cam = sigma.getCamera(); cam.animate({ ratio: Math.min(8, cam.ratio * 1.45) }, { duration: 200 }); },
    resetView() { sigma.getCamera().animate({ x: 0.5, y: 0.5, ratio: 1, angle: 0 }, { duration: 250 }); },
    resize() { sigma.resize(); sigma.refresh(); },
    rotate: rot.rotate, resetAngle: rot.resetAngle, setRotateMode: rot.setRotateMode, onAngle: rot.onAngle,
  };
}
