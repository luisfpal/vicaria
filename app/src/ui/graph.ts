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
  ms: { layout: number };
}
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
// graph never pans under the finger or the mouse. Mouse and touch share one path.
function attachNodeDrag(sigma: Sigma, g: Graph, onClick: (node: string) => void) {
  let dragged: string | null = null;
  let didDrag = false;
  const cam = sigma.getCamera();
  const start = (node: string) => {
    dragged = node;
    didDrag = false;
    cam.enabled = false;
    g.setNodeAttribute(node, "highlighted", true);
  };
  const move = (p: { x: number; y: number }, e: { preventSigmaDefault(): void; original: Event }) => {
    if (!dragged) return;
    didDrag = true;
    const pos = sigma.viewportToGraph(p);
    g.setNodeAttribute(dragged, "x", pos.x);
    g.setNodeAttribute(dragged, "y", pos.y);
    e.preventSigmaDefault();
    if (e.original.cancelable) e.original.preventDefault();
    e.original.stopPropagation();
  };
  const end = () => {
    cam.enabled = true;
    if (dragged) {
      if (g.hasNode(dragged)) g.removeNodeAttribute(dragged, "highlighted");
      dragged = null;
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
}

export async function drawGraph(parent: HTMLElement, books: IdeaBook[], data: GraphData, on: { pick(id: string | null): void }, dark: boolean): Promise<GraphHandle> {
  const t0 = performance.now();
  // its own element: a draw that is cancelled while it lays out can never clear the next one's canvases
  const el = document.createElement("div"); el.style.cssText = "position:absolute;inset:0"; parent.appendChild(el);
  const g = new Graph({ type: "undirected" });
  const n = books.length, ring = Math.max(1, Math.sqrt(n)) * 2.2;
  // start each book near its cluster's place on a spiral, in a fixed pseudo-random jitter: the same library settles the same way
  data.ids.forEach((id, i) => {
    const c = data.cluster[i], a = c * 2.399963, r = ring * Math.sqrt((c + 0.5) / Math.max(1, data.clusters.length));
    const j = ((i * 2654435761) >>> 0) / 4294967296, k = ((i * 40503) % 65521) / 65521;
    g.addNode(id, { x: r * Math.cos(a) + (j - 0.5) * ring * 0.25, y: r * Math.sin(a) + (k - 0.5) * ring * 0.25, size: (n > 300 ? 3.5 : 2.5) + Math.min(7, Math.sqrt(books[i].marks) * 0.8), color: clusterColor(c, dark), label: books[i].title, cluster: c });
  });
  const a = n > 300 ? 0.07 : 0.15, edgeColor = dark ? `rgba(200,200,215,${a})` : `rgba(60,60,80,${a + 0.02})`;
  for (const [a, b, w] of data.edges) g.addEdge(data.ids[a], data.ids[b], { size: Math.min(2, 0.3 + w * 0.3), color: edgeColor });

  // Lay out in slices before creating Sigma so scrolling and taps stay live and WebGL paints once on the settled positions.
  const settings = {
    ...forceAtlas2.inferSettings(g),
    barnesHutOptimize: n > 150,
    barnesHutTheta: n > 300 ? 1.0 : 0.5,
    slowDown: 1.5 + Math.log(n + 1) * 0.6,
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
  if (!el.isConnected) return { ms: { layout: performance.now() - t0 }, destroy() { el.remove(); }, show() {}, select() {}, zoomTo() {}, zoomIn() {}, zoomOut() {}, resetView() {}, resize() {} };
  const compact = parent.clientWidth > 0 && parent.clientWidth < 520;
  const sigma = new Sigma(g, el, { styles: { nodes: { color: { attribute: "color" }, size: { attribute: "size" }, label: { attribute: "label" }, labelColor: dark ? "#e8e2d6" : "#1d1a16", labelVisibility: { attribute: "forceLabel", then: "visible", else: "auto" } } }, settings: { labelDensity: compact ? 0.5 : 0.7, labelGridCellSize: compact ? 120 : 90, labelRenderedSizeThreshold: compact ? 5 : 6, hideEdgesOnMove: true, minCameraRatio: 0.03, maxCameraRatio: 8, enableEdgeEvents: false } });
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
  attachNodeDrag(sigma, g, node => { sel = node; paint(); on.pick(node); });
  sigma.on("clickStage", () => { if (sel) { sel = null; paint(); on.pick(null); } });
  return {
    ms: { layout },
    destroy() { sigma.kill(); el.remove(); },
    show(ids) { shown = ids; paint(); },
    select(id) { sel = id; paint(); },
    zoomTo(id) { const p = sigma.getNodeDisplayData(id); if (p) sigma.getCamera().animate({ x: p.x, y: p.y, ratio: 0.25 }, { duration: 300 }); },
    zoomIn() { const cam = sigma.getCamera(); cam.animate({ ratio: Math.max(0.05, cam.ratio * 0.65) }, { duration: 200 }); },
    zoomOut() { const cam = sigma.getCamera(); cam.animate({ ratio: Math.min(8, cam.ratio * 1.45) }, { duration: 200 }); },
    resetView() { sigma.getCamera().animate({ x: 0.5, y: 0.5, ratio: 1 }, { duration: 250 }); },
    resize() { sigma.resize(); sigma.refresh(); },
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

  data.nodes.forEach((node, i) => {
    const c = node.cluster, a = c * 2.399963, r = ring * Math.sqrt((c + 0.5) / Math.max(1, data.clusters.length + 1));
    const j = ((i * 2654435761) >>> 0) / 4294967296, k = ((i * 40503) % 65521) / 65521;
    const isModel = node.kind === "model";
    const jitter = isModel ? 0.16 : 0.45;
    const baseModel = compact ? 3.8 : 4.5;
    const size = isModel ? Math.min(compact ? 7.5 : 10, baseModel + Math.sqrt((node.books || []).length) * 1.2) : Math.min(compact ? 6.5 : 8, Math.max(3.2, node.weight * 0.8));
    g.addNode(node.id, {
      x: r * Math.cos(a) + (j - 0.5) * ring * jitter,
      y: r * Math.sin(a) + (k - 0.5) * ring * jitter,
      size,
      color: isModel ? (dark ? "#e8c47a" : "#9c6b1c") : clusterColor(c, dark),
      label: node.label,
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

  if (!el.isConnected) return { ms: { layout: performance.now() - t0 }, destroy() { el.remove(); }, show() {}, select() {}, zoomTo() {}, zoomIn() {}, zoomOut() {}, resetView() {}, resize() {} };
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
    settings: { labelDensity: compact ? 0.5 : 0.75, labelGridCellSize: compact ? 130 : 100, labelRenderedSizeThreshold: compact ? 4 : 5, hideEdgesOnMove: true, minCameraRatio: 0.03, maxCameraRatio: 8, enableEdgeEvents: false },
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
  attachNodeDrag(sigma, g, node => { sel = node; paint(); on.pick(node); });
  sigma.on("clickStage", () => { if (sel) { sel = null; paint(); on.pick(null); } });

  return {
    ms: { layout },
    destroy() { sigma.kill(); el.remove(); },
    show(ids) { shown = ids; paint(); },
    select(id) { sel = id; paint(); },
    zoomTo(id) { const p = sigma.getNodeDisplayData(id); if (p) sigma.getCamera().animate({ x: p.x, y: p.y, ratio: 0.3 }, { duration: 300 }); },
    zoomIn() { const cam = sigma.getCamera(); cam.animate({ ratio: Math.max(0.05, cam.ratio * 0.65) }, { duration: 200 }); },
    zoomOut() { const cam = sigma.getCamera(); cam.animate({ ratio: Math.min(8, cam.ratio * 1.45) }, { duration: 200 }); },
    resetView() { sigma.getCamera().animate({ x: 0.5, y: 0.5, ratio: 1 }, { duration: 250 }); },
    resize() { sigma.resize(); sigma.refresh(); },
  };
}
