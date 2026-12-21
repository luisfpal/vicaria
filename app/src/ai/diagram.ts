// Publication-quality semantic SVG diagrams for chapter cards and Ask answers.
// Replaces generic flowcharts with geometry matched to the idea: layered causal DAGs, numbered processes,
// true circular feedback loops, spatial concept maps, editorial comparisons, timelines, and mathematical plots.
// Pure string output (zero runtime deps, safe escaping, theme-aware CSS variables).

export interface GraphNode { id: string; label: string; note?: string; role?: "input" | "process" | "outcome" | "key" }
export interface GraphEdge { from: string; to: string; label?: string; dashed?: boolean }
export interface CompareRow { aspect: string; a: string; b: string }
export interface TimelineStep { at: string; label: string; note?: string }
export interface PlotSeries { label: string; points?: [number, number][]; fn?: string }
export interface PlotPoint { x: number; y: number; label: string }

export interface GraphDiagram { type: "cause" | "process" | "cycle" | "map"; title?: string; nodes: GraphNode[]; edges?: GraphEdge[] }
export type SemanticDiagram =
  | GraphDiagram
  | { type: "compare"; title?: string; sides: [string, string]; rows: CompareRow[] }
  | { type: "timeline"; title?: string; steps: TimelineStep[] }
  | { type: "plot"; title?: string; xLabel?: string; yLabel?: string; domain?: [number, number]; series: PlotSeries[]; points?: PlotPoint[] };

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

// Wrap text into lines without splitting words unnecessarily, respecting a max char width.
function wrap(text: string, maxChars: number, maxLines = 3): string[] {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= maxChars) cur += " " + w;
    else { lines.push(cur); cur = w; if (lines.length === maxLines - 1) break; }
  }
  if (cur) {
    const rest = words.slice(lines.join(" ").split(/\s+/).filter(Boolean).length);
    const tail = lines.length === maxLines - 1 && rest.length ? rest.join(" ") : cur;
    lines.push(tail.length > maxChars + 4 ? tail.slice(0, maxChars + 1) + "…" : tail);
  }
  return lines.slice(0, maxLines);
}

// Safe recursive-descent math expression evaluator for mathematical plots (no eval / Function).
// Bounded expression length and recursion depth prevent stack-overflow / DoS on untrusted input.
const MAX_MATH_EXPR_LEN = 120;
const MAX_MATH_DEPTH = 32;
export function evalMath(expr: string, x: number): number {
  const src = expr.replace(/\s+/g, "").replace(/π/g, "pi");
  if (!src || src.length > MAX_MATH_EXPR_LEN) return NaN;
  let pos = 0;
  let depth = 0;
  const enter = () => { if (++depth > MAX_MATH_DEPTH) throw new Error("depth"); };
  const leave = () => { depth--; };
  const eat = (c: string) => { if (src[pos] === c) { pos++; return true; } return false; };
  function parseExpr(): number {
    enter();
    try {
      let v = parseTerm();
      while (pos < src.length) {
        if (eat("+")) v += parseTerm();
        else if (eat("-")) v -= parseTerm();
        else break;
      }
      return v;
    } finally { leave(); }
  }
  function parseTerm(): number {
    let v = parsePow();
    while (pos < src.length) {
      if (eat("*")) v *= parsePow();
      else if (eat("/")) v /= parsePow();
      else break;
    }
    return v;
  }
  function parsePow(): number {
    enter();
    try {
      const base = parseUnary();
      if (eat("^")) return Math.pow(base, parsePow());
      return base;
    } finally { leave(); }
  }
  function parseUnary(): number {
    enter();
    try {
      if (eat("-")) return -parseUnary();
      if (eat("+")) return parseUnary();
      return parsePrimary();
    } finally { leave(); }
  }
  function parsePrimary(): number {
    if (eat("(")) { const v = parseExpr(); if (!eat(")")) return NaN; return v; }
    const num = src.slice(pos).match(/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/);
    if (num) { pos += num[0].length; return parseFloat(num[0]); }
    const id = src.slice(pos).match(/^[a-zA-Z]+/);
    if (id) {
      const name = id[0].toLowerCase(); pos += id[0].length;
      if (name === "x") return x;
      if (name === "pi") return Math.PI;
      if (name === "e") return Math.E;
      if (eat("(")) {
        const arg = parseExpr(); if (!eat(")")) return NaN;
        const fns: Record<string, (n: number) => number> = {
          sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
          sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10, log2: Math.log2,
          floor: Math.floor, ceil: Math.ceil, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
          sigmoid: n => 1 / (1 + Math.exp(-n)),
        };
        return fns[name] ? fns[name](arg) : NaN;
      }
    }
    return NaN;
  }
  try {
    const out = parseExpr();
    return pos === src.length && Number.isFinite(out) ? out : NaN;
  } catch { return NaN; }
}

const DEFS = `<defs>
  <marker id="vd-arr" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
    <path d="M1.5 1.8 L8.5 5 L1.5 8.2 z" class="vd-arr"/>
  </marker>
</defs>`;

function textBlock(cx: number, cy: number, lines: string[], cls: string, lineH = 18): string {
  const startY = cy - ((lines.length - 1) * lineH) / 2;
  return lines.map((l, i) => `<text x="${cx.toFixed(1)}" y="${(startY + i * lineH).toFixed(1)}" text-anchor="middle" dominant-baseline="central" class="${cls}">${esc(l)}</text>`).join("");
}

function pill(x: number, y: number, label: string): string {
  const txt = label.trim();
  if (!txt) return "";
  const w = Math.max(42, txt.length * 7.2 + 16);
  return `<g class="vd-pill"><rect x="${(x - w / 2).toFixed(1)}" y="${(y - 11).toFixed(1)}" width="${w.toFixed(1)}" height="22" rx="11"/><text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" dominant-baseline="central">${esc(txt)}</text></g>`;
}

function wrapFigure(title: string | undefined, inner: string, kind: string, narrow?: string): string {
  const cap = title ? `<figcaption class="vd-title">${esc(title)}</figcaption>` : "";
  const stages = narrow ? `<div class="vd-stage vd-wide">${inner}</div><div class="vd-stage vd-narrow">${narrow}</div>` : `<div class="vd-stage">${inner}</div>`;
  return `<figure class="vdiag vdiag-${esc(kind)}" data-vdiag="${esc(kind)}">${cap}${stages}</figure>`;
}

// The phone layout of a cycle or a branching map: one column of full-width boxes, each arrow labelled beside it, a
// cycle's way back drawn down the left margin, and any link that skips a step written under its source box
// ("→ label: target"). Drawn at 340 wide it is shown at its own size on a phone, so nothing shrinks or overlaps (a
// 540-wide ring squeezed to 330 px cut its labels and laid its pills over the boxes).
function renderStack(d: GraphDiagram, order: GraphNode[], loop: boolean): string {
  const nodes = order.slice(0, 8), edges = d.edges || [];
  const W = 340, padL = loop ? 30 : 14, padR = 14, padY = 14, gapY = 40, boxW = W - padL - padR;
  const idx = new Map(nodes.map((n, i) => [n.id, i]));
  const next = new Map<number, string>(), linked = new Set<number>();
  const extra = new Map<number, string[]>();
  for (const e of edges) {
    const a = idx.get(e.from), b = idx.get(e.to);
    if (a === undefined || b === undefined || a === b) continue;
    if (b === a + 1) { linked.add(a); if (e.label) next.set(a, e.label); }
    else if (!(loop && a === nodes.length - 1 && b === 0)) extra.set(a, [...(extra.get(a) || []), `→ ${e.label ? `${e.label}: ` : ""}${nodes[b].label}`]);
  }
  const backLabel = loop ? edges.find(e => idx.get(e.from) === nodes.length - 1 && idx.get(e.to) === 0)?.label : undefined;
  const boxes = nodes.map((nd, i) => {
    const l1 = wrap(nd.label, 36, 3), l2 = nd.note ? wrap(nd.note, 44, 3) : [], l3 = (extra.get(i) || []).flatMap(x => wrap(x, 44, 2));
    return { nd, l1, l2, l3, h: 20 + l1.length * 19 + (l2.length ? 4 + l2.length * 16 : 0) + (l3.length ? 6 + l3.length * 16 : 0) };
  });
  let y = padY, body = "";
  const tops: number[] = [];
  boxes.forEach((b, i) => {
    tops.push(y);
    const role = b.nd.role || (i === 0 ? "input" : i === nodes.length - 1 && !loop ? "outcome" : "process");
    body += `<g class="vd-node vd-role-${role}"><rect x="${padL}" y="${y}" width="${boxW}" height="${b.h}" rx="12"/>`;
    let ty = y + 10 + 19 / 2;
    for (const line of b.l1) { body += `<text x="${padL + 14}" y="${ty.toFixed(1)}" dominant-baseline="central" class="vd-lbl vd-left">${esc(line)}</text>`; ty += 19; }
    if (b.l2.length) { ty += 4 - 19 / 2 + 16 / 2; for (const line of b.l2) { body += `<text x="${padL + 14}" y="${ty.toFixed(1)}" dominant-baseline="central" class="vd-note vd-left">${esc(line)}</text>`; ty += 16; } ty -= 16 / 2 - 19 / 2; }
    if (b.l3.length) { ty += 6 - 19 / 2 + 16 / 2; for (const line of b.l3) { body += `<text x="${padL + 14}" y="${ty.toFixed(1)}" dominant-baseline="central" class="vd-note vd-left">${esc(line)}</text>`; ty += 16; } }
    body += `</g>`;
    if (i < boxes.length - 1 && (loop || linked.has(i))) {
      const cx = padL + 28, y1 = y + b.h + 2, y2 = y + b.h + gapY - 4;
      body += `<line x1="${cx}" y1="${y1}" x2="${cx}" y2="${y2}" class="vd-edge" marker-end="url(#vd-arr)"/>`;
      const lbl = next.get(i);
      if (lbl) body += `<text x="${cx + 12}" y="${((y1 + y2) / 2).toFixed(1)}" dominant-baseline="central" class="vd-note vd-left">${esc(wrap(lbl, 38, 1)[0])}</text>`;
    }
    y += b.h + (loop || linked.has(i) ? gapY : 14);
  });
  const H = y - (loop || linked.has(boxes.length - 1) ? gapY : 14) + padY + (loop ? 22 : 0);
  if (loop && boxes.length > 1) {
    const last = boxes.length - 1, yA = tops[last] + boxes[last].h / 2, yEnd = tops[last] + boxes[last].h + 14, x0 = 12;
    body += `<path d="M${padL + 40} ${tops[last] + boxes[last].h} L${padL + 40} ${yEnd} L${x0} ${yEnd} L${x0} ${tops[0] + 18} L${padL - 3} ${tops[0] + 18}" class="vd-edge" marker-end="url(#vd-arr)"/>`;
    if (backLabel) body += `<text x="${padL + 50}" y="${yEnd}" dominant-baseline="central" class="vd-note vd-left">${esc(wrap(backLabel, 34, 1)[0])}</text>`;
    void yA;
  }
  return svgBox(W, H, body, d.title, "vd-stack");
}

// each drawing gets its own arrowhead id: with one shared id, a second diagram (or the phone and wide copies of one)
// pointed at a marker inside a hidden copy, and Chrome drew every arrow without its head
let arrowSeq = 0;
function svgBox(w: number, h: number, body: string, title?: string, cls = ""): string {
  const id = `vd-arr-${(++arrowSeq).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.round(w)} ${Math.round(h)}" width="${Math.round(w)}" height="${Math.round(h)}" role="img"${cls ? ` class="${cls}"` : ""} aria-label="${esc(title || "Diagram")}">${DEFS.replace('id="vd-arr"', `id="${id}"`)}${body.replaceAll("url(#vd-arr)", `url(#${id})`)}</svg>`;
}

// ---- 1. Cycle: true circular orbital ring with curved tangent arcs ----
function renderCycle(d: GraphDiagram): string {
  const nodes = d.nodes.slice(0, 8), edges = d.edges || [];
  const n = nodes.length;
  // a ring holds four short boxes; five, or sentence-long labels, collided (labels cut with "...", pills on boxes)
  // at any width, so those loops are drawn as the stacked loop everywhere
  if (n >= 5 || nodes.some(x => x.label.length > 40) || edges.some(e => (e.label || "").length > 24)) return wrapFigure(d.title, renderStack(d, nodes, true), "cycle");
  const W = 540, H = n <= 4 ? 380 : 450;
  const cx = W / 2, cy = H / 2;
  const rx = n <= 3 ? 148 : 168, ry = n <= 4 ? 114 : 148;
  const nw = 138, nh = 56;
  const pos = new Map<string, { x: number; y: number; ang: number }>();
  nodes.forEach((nd, i) => {
    const ang = -Math.PI / 2 + (2 * Math.PI * i) / n;
    pos.set(nd.id, { x: cx + rx * Math.cos(ang), y: cy + ry * Math.sin(ang), ang });
  });

  // Subtle dashed orbital guide ring
  let body = `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" class="vd-orbit"/>`;

  // Draw edges: consecutive cycle edges follow outer curved arcs; chords curve gently through center
  const usedEdges: GraphEdge[] = edges.length ? edges : nodes.map((nd, i) => ({ from: nd.id, to: nodes[(i + 1) % n].id, label: "" }));
  const pills: string[] = [];
  for (const e of usedEdges) {
    const a = pos.get(e.from), b = pos.get(e.to);
    if (!a || !b || e.from === e.to) continue;
    const dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy) || 1;
    // Offset start/end outside rounded node box
    const padA = Math.min(nw * 0.52, Math.abs(dx) > Math.abs(dy) ? nw * 0.54 : nh * 0.62);
    const padB = Math.min(nw * 0.56, Math.abs(dx) > Math.abs(dy) ? nw * 0.58 : nh * 0.68);
    const ux = dx / dist, uy = dy / dist;
    const x1 = a.x + ux * padA, y1 = a.y + uy * padA;
    const x2 = b.x - ux * padB, y2 = b.y - uy * padB;
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    // Push control point slightly outward from center for organic circular flow
    const outX = mx - cx, outY = my - cy, outD = Math.hypot(outX, outY) || 1;
    const bulge = 26;
    const qx = mx + (outX / outD) * bulge, qy = my + (outY / outD) * bulge;
    body += `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)} Q${qx.toFixed(1)} ${qy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}" class="vd-edge${e.dashed ? " dashed" : ""}" marker-end="url(#vd-arr)"/>`;
    if (e.label) {
      const lx = 0.25 * x1 + 0.5 * qx + 0.25 * x2;
      const ly = 0.25 * y1 + 0.5 * qy + 0.25 * y2;
      pills.push(pill(lx, ly, e.label));
    }
  }
  body += pills.join("");

  nodes.forEach((nd, i) => {
    const p = pos.get(nd.id)!;
    const lines = wrap(nd.label, 15, 3);
    const h = Math.max(nh, lines.length * 18 + 20);
    const role = nd.role || (i === 0 ? "key" : "process");
    body += `<g class="vd-node vd-role-${role}"><rect x="${(p.x - nw / 2).toFixed(1)}" y="${(p.y - h / 2).toFixed(1)}" width="${nw}" height="${h}" rx="12"/>${textBlock(p.x, p.y, lines, "vd-lbl")}</g>`;
  });
  return wrapFigure(d.title, svgBox(W, H, body, d.title), "cycle", renderStack(d, nodes, true));
}

// ---- 2. Process: crisp numbered sequential progression ----
function renderProcess(d: GraphDiagram): string {
  const nodes = d.nodes.slice(0, 8), edges = d.edges || [];
  const edgeMap = new Map<string, string>();
  for (const e of edges) if (e.label) edgeMap.set(`${e.from}->${e.to}`, e.label);
  // Render as crisp responsive SVG stacked vertically when >4 nodes so labels never shrink on phone
  const vertical = nodes.length > 4 || nodes.some(n => n.note);
  if (vertical) {
    const W = 440, padX = 24, padY = 20, gapY = 34, boxW = W - padX * 2;
    const heights = nodes.map(nd => {
      const l1 = wrap(nd.label, 34, 2).length;
      const l2 = nd.note ? wrap(nd.note, 42, 2).length : 0;
      return 24 + l1 * 19 + (l2 ? l2 * 16 + 4 : 0);
    });
    const totalH = padY * 2 + heights.reduce((a, b) => a + b, 0) + gapY * Math.max(0, nodes.length - 1);
    let y = padY, body = "";
    nodes.forEach((nd, i) => {
      const h = heights[i], x = padX;
      const role = nd.role || (i === 0 ? "input" : i === nodes.length - 1 ? "outcome" : "process");
      body += `<g class="vd-node vd-role-${role}">`;
      body += `<rect x="${x}" y="${y}" width="${boxW}" height="${h}" rx="12"/>`;
      body += `<circle cx="${x + 24}" cy="${y + h / 2}" r="13" class="vd-step-badge"/>`;
      body += `<text x="${x + 24}" y="${y + h / 2}" text-anchor="middle" dominant-baseline="central" class="vd-step-num">${i + 1}</text>`;
      const l1 = wrap(nd.label, 34, 2);
      const l2 = nd.note ? wrap(nd.note, 42, 2) : [];
      const textStart = y + (h - (l1.length * 19 + (l2.length ? l2.length * 16 + 4 : 0))) / 2 + 10;
      l1.forEach((line, li) => {
        body += `<text x="${x + 48}" y="${(textStart + li * 19).toFixed(1)}" dominant-baseline="central" class="vd-lbl vd-left">${esc(line)}</text>`;
      });
      l2.forEach((line, li) => {
        body += `<text x="${x + 48}" y="${(textStart + l1.length * 19 + 4 + li * 16).toFixed(1)}" dominant-baseline="central" class="vd-note vd-left">${esc(line)}</text>`;
      });
      body += `</g>`;
      if (i < nodes.length - 1) {
        const y1 = y + h, y2 = y + h + gapY - 3;
        body += `<line x1="${W / 2}" y1="${y1}" x2="${W / 2}" y2="${y2}" class="vd-edge" marker-end="url(#vd-arr)"/>`;
        const lbl = edgeMap.get(`${nd.id}->${nodes[i + 1].id}`);
        if (lbl) body += pill(W / 2 + 74, (y1 + y2) / 2, lbl);
      }
      y += h + gapY;
    });
    return wrapFigure(d.title, svgBox(W, totalH, body, d.title), "process");
  }
  // Compact 3-4 step horizontal ribbon
  const padX = 20, padY = 22, nw = 132, gapX = 48;
  const W = padX * 2 + nodes.length * nw + (nodes.length - 1) * gapX;
  const maxLines = Math.max(...nodes.map(nd => wrap(nd.label, 14, 3).length));
  const nh = Math.max(76, 36 + maxLines * 18);
  const H = padY * 2 + nh + 18;
  let body = "";
  nodes.forEach((nd, i) => {
    const x = padX + i * (nw + gapX), y = padY + 8;
    const role = nd.role || (i === 0 ? "input" : i === nodes.length - 1 ? "outcome" : "process");
    const lines = wrap(nd.label, 14, 3);
    body += `<g class="vd-node vd-role-${role}"><rect x="${x}" y="${y}" width="${nw}" height="${nh}" rx="12"/>`;
    body += `<circle cx="${x + 18}" cy="${y + 18}" r="10" class="vd-step-badge"/><text x="${x + 18}" y="${y + 18}" text-anchor="middle" dominant-baseline="central" class="vd-step-num">${i + 1}</text>`;
    body += textBlock(x + nw / 2, y + nh / 2 + 8, lines, "vd-lbl") + `</g>`;
    if (i < nodes.length - 1) {
      const x1 = x + nw + 2, x2 = x + nw + gapX - 4, ym = y + nh / 2;
      body += `<line x1="${x1}" y1="${ym}" x2="${x2}" y2="${ym}" class="vd-edge" marker-end="url(#vd-arr)"/>`;
      const lbl = edgeMap.get(`${nd.id}->${nodes[i + 1].id}`);
      if (lbl) body += pill((x1 + x2) / 2, ym - 18, lbl);
    }
  });
  return wrapFigure(d.title, svgBox(W, H, body, d.title), "process");
}

// ---- 3. Cause & Map: layered topological DAG (top-to-bottom for readability on both phone and desktop) ----
function renderLayered(d: GraphDiagram): string {
  const nodes = d.nodes.slice(0, 8), edges = (d.edges || []).filter(e => nodes.some(n => n.id === e.from) && nodes.some(n => n.id === e.to));
  const ids = nodes.map(n => n.id);
  const indeg = new Map(ids.map(id => [id, 0]));
  const outdeg = new Map(ids.map(id => [id, 0]));
  for (const e of edges) {
    if (e.from !== e.to) {
      indeg.set(e.to, (indeg.get(e.to) || 0) + 1);
      outdeg.set(e.from, (outdeg.get(e.from) || 0) + 1);
    }
  }
  // Compute topological rank (longest path from roots, cycle-safe)
  const rank = new Map<string, number>();
  const visiting = new Set<string>();
  const parents = new Map<string, string[]>(ids.map(id => [id, []]));
  for (const e of edges) if (e.from !== e.to) parents.get(e.to)!.push(e.from);
  function getRank(id: string): number {
    if (rank.has(id)) return rank.get(id)!;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const ps = parents.get(id) || [];
    const r = ps.length ? 1 + Math.max(...ps.map(getRank)) : 0;
    visiting.delete(id);
    rank.set(id, r);
    return r;
  }
  ids.forEach(getRank);

  // Group into layers; cap any layer to at most 3 nodes per row for crisp width
  const layersMap = new Map<number, GraphNode[]>();
  for (const nd of nodes) {
    const r = rank.get(nd.id) || 0;
    if (!layersMap.has(r)) layersMap.set(r, []);
    layersMap.get(r)!.push(nd);
  }
  const layers = [...layersMap.entries()].sort((a, b) => a[0] - b[0]).map(([, ns]) => ns);
  const maxCols = Math.max(1, ...layers.map(l => l.length));
  const nw = maxCols >= 3 ? 156 : 186, gapX = 28, gapY = 74, padX = 22, padY = 24;
  const W = Math.max(420, padX * 2 + maxCols * nw + (maxCols - 1) * gapX);

  const pos = new Map<string, { x: number; y: number; w: number; h: number }>();
  let curY = padY;
  const layerHeights: number[] = [];
  for (const row of layers) {
    const hs = row.map(nd => {
      const l1 = wrap(nd.label, maxCols >= 3 ? 17 : 21, 3).length;
      const l2 = nd.note ? wrap(nd.note, 22, 2).length : 0;
      return Math.max(54, 24 + l1 * 18 + (l2 ? l2 * 15 + 4 : 0));
    });
    const rh = Math.max(...hs);
    layerHeights.push(rh);
    const rowW = row.length * nw + (row.length - 1) * gapX;
    const startX = (W - rowW) / 2;
    row.forEach((nd, ci) => {
      pos.set(nd.id, { x: startX + ci * (nw + gapX) + nw / 2, y: curY + rh / 2, w: nw, h: rh });
    });
    curY += rh + gapY;
  }
  const H = curY - gapY + padY;

  let body = "";
  const placedPills: { x: number; y: number; w: number; h: number }[] = [];
  const nodeBoxes = [...pos.values()].map(p => ({ x: p.x, y: p.y, w: p.w + 10, h: p.h + 10 }));
  const overlaps = (ax: number, ay: number, aw: number, ah: number, bx: number, by: number, bw: number, bh: number) =>
    Math.abs(ax - bx) < (aw + bw) / 2 + 6 && Math.abs(ay - by) < (ah + bh) / 2 + 4;
  const placePill = (x: number, y: number, label: string): string => {
    const txt = label.trim();
    if (!txt) return "";
    const pw = Math.max(42, txt.length * 7.2 + 16), ph = 22;
    let cx = Math.max(pw / 2 + 8, Math.min(W - pw / 2 - 8, x));
    let cy = y;
    const offsets = [[0, 0], [0, -16], [0, 16], [-32, -12], [32, -12], [-32, 14], [32, 14], [0, -30], [0, 30]];
    for (const [ox, oy] of offsets) {
      const tx = Math.max(pw / 2 + 8, Math.min(W - pw / 2 - 8, x + ox));
      const ty = Math.max(16, Math.min(H - 16, y + oy));
      const hitNode = nodeBoxes.some(nb => overlaps(tx, ty, pw, ph, nb.x, nb.y, nb.w, nb.h));
      const hitPill = placedPills.some(pp => overlaps(tx, ty, pw, ph, pp.x, pp.y, pp.w, pp.h));
      if (!hitNode && !hitPill) { cx = tx; cy = ty; break; }
    }
    placedPills.push({ x: cx, y: cy, w: pw, h: ph });
    return pill(cx, cy, txt);
  };

  const pills: string[] = [];
  for (const e of edges) {
    const a = pos.get(e.from), b = pos.get(e.to);
    if (!a || !b || e.from === e.to) continue;
    const sameRow = Math.abs(a.y - b.y) < 4;
    let dPath = "", lx = 0, ly = 0;
    if (sameRow) {
      const dir = b.x > a.x ? 1 : -1;
      const x1 = a.x + dir * (a.w / 2), x2 = b.x - dir * (b.w / 2 + 2);
      const y1 = a.y, cy = a.y - 26;
      dPath = `M${x1.toFixed(1)} ${y1.toFixed(1)} Q${((x1 + x2) / 2).toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y1.toFixed(1)}`;
      lx = (x1 + x2) / 2; ly = cy + 4;
    } else if (b.y > a.y) {
      const x1 = a.x, y1 = a.y + a.h / 2;
      const x2 = b.x, y2 = b.y - b.h / 2 - 2;
      const midY = (y1 + y2) / 2;
      const span = Math.abs((rank.get(e.to) || 0) - (rank.get(e.from) || 0));
      // Multi-row spanning edges curve cleanly outside intermediate nodes so labels never collide with middle layers.
      if (span > 1) {
        const goRight = x1 >= W / 2;
        const sideX = goRight ? Math.min(W - 18, Math.max(x1, x2) + nw * 0.48) : Math.max(18, Math.min(x1, x2) - nw * 0.48);
        dPath = `M${x1.toFixed(1)} ${y1.toFixed(1)} C${sideX.toFixed(1)} ${(y1 + 36).toFixed(1)}, ${sideX.toFixed(1)} ${(y2 - 36).toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
        lx = sideX + (goRight ? -18 : 18); ly = midY;
      } else {
        dPath = `M${x1.toFixed(1)} ${y1.toFixed(1)} C${x1.toFixed(1)} ${midY.toFixed(1)}, ${x2.toFixed(1)} ${midY.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
        lx = x1 * 0.58 + x2 * 0.42; ly = midY;
      }
    } else {
      // Back-edge (upward feedback): route cleanly around the right margin
      const x1 = a.x + a.w / 2, y1 = a.y;
      const x2 = b.x + b.w / 2 + 2, y2 = b.y;
      const bendX = Math.min(W - 12, Math.max(x1, x2) + 38);
      dPath = `M${x1.toFixed(1)} ${y1.toFixed(1)} C${bendX.toFixed(1)} ${y1.toFixed(1)}, ${bendX.toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      lx = bendX - 10; ly = (y1 + y2) / 2;
    }
    body += `<path d="${dPath}" class="vd-edge${e.dashed ? " dashed" : ""}" marker-end="url(#vd-arr)"/>`;
    if (e.label) pills.push(placePill(lx, ly, e.label));
  }

  for (const nd of nodes) {
    const p = pos.get(nd.id)!;
    const isRoot = (indeg.get(nd.id) || 0) === 0;
    const isLeaf = (outdeg.get(nd.id) || 0) === 0;
    const role = nd.role || (d.type === "cause" ? (isRoot ? "input" : isLeaf ? "outcome" : "process") : (isRoot ? "key" : "process"));
    const l1 = wrap(nd.label, maxCols >= 3 ? 17 : 21, 3);
    const l2 = nd.note ? wrap(nd.note, 22, 2) : [];
    const totalTextH = l1.length * 18 + (l2.length ? l2.length * 15 + 4 : 0);
    const topY = p.y - totalTextH / 2 + 9;
    let txt = l1.map((line, i) => `<text x="${p.x.toFixed(1)}" y="${(topY + i * 18).toFixed(1)}" text-anchor="middle" dominant-baseline="central" class="vd-lbl">${esc(line)}</text>`).join("");
    txt += l2.map((line, i) => `<text x="${p.x.toFixed(1)}" y="${(topY + l1.length * 18 + 4 + i * 15).toFixed(1)}" text-anchor="middle" dominant-baseline="central" class="vd-note">${esc(line)}</text>`).join("");
    body += `<g class="vd-node vd-role-${role}"><rect x="${(p.x - p.w / 2).toFixed(1)}" y="${(p.y - p.h / 2).toFixed(1)}" width="${p.w}" height="${p.h}" rx="12"/>${txt}</g>`;
  }
  body += pills.join("");
  return wrapFigure(d.title, svgBox(W, H, body, d.title), d.type, maxCols > 1 ? renderStack(d, layers.flat(), false) : undefined);
}

// ---- 4. Compare: crisp editorial two-column comparison card ----
function renderCompare(d: Extract<SemanticDiagram, { type: "compare" }>): string {
  const rows = d.rows.map(r => `<tr><th scope="row">${esc(r.aspect)}</th><td>${esc(r.a)}</td><td>${esc(r.b)}</td></tr>`).join("");
  const html = `<table class="vd-compare"><thead><tr><th></th><th>${esc(d.sides[0])}</th><th>${esc(d.sides[1])}</th></tr></thead><tbody>${rows}</tbody></table>`;
  return wrapFigure(d.title, html, "compare");
}

// ---- 5. Timeline: clean chronological editorial spine ----
function renderTimeline(d: Extract<SemanticDiagram, { type: "timeline" }>): string {
  const steps = d.steps.slice(0, 10);
  const items = steps.map(s => `<li class="vd-tl-item"><span class="vd-tl-at">${esc(s.at)}</span><div class="vd-tl-body"><b>${esc(s.label)}</b>${s.note ? `<span>${esc(s.note)}</span>` : ""}</div></li>`).join("");
  return wrapFigure(d.title, `<ol class="vd-timeline">${items}</ol>`, "timeline");
}

// ---- 6. Plot: real mathematical function & scientific data plotter ----
function renderPlot(d: Extract<SemanticDiagram, { type: "plot" }>): string {
  const W = 500, H = 310, ml = 54, mr = 22, mt = 24, mb = 44;
  const pw = W - ml - mr, ph = H - mt - mb;
  const [domMin, domMax] = d.domain && d.domain[1] > d.domain[0] ? d.domain : [-5, 5];
  const sampled = d.series.slice(0, 4).map(s => {
    let pts: [number, number][] = [];
    if (s.points?.length) pts = s.points.filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    else if (s.fn) {
      const N = 120;
      for (let i = 0; i <= N; i++) {
        const x = domMin + ((domMax - domMin) * i) / N;
        const y = evalMath(s.fn, x);
        if (Number.isFinite(y) && Math.abs(y) < 1e6) pts.push([x, y]);
      }
    }
    return { label: s.label, pts };
  }).filter(s => s.pts.length >= 2);
  if (!sampled.length) return "";

  const allX = [...sampled.flatMap(s => s.pts.map(p => p[0])), ...(d.points || []).map(p => p.x)];
  const allY = [...sampled.flatMap(s => s.pts.map(p => p[1])), ...(d.points || []).map(p => p.y)];
  let xMin = Math.min(...allX), xMax = Math.max(...allX);
  let yMin = Math.min(...allY), yMax = Math.max(...allY);
  if (xMax === xMin) { xMin -= 1; xMax += 1; }
  if (yMax === yMin) { yMin -= 1; yMax += 1; }
  const yPad = (yMax - yMin) * 0.1; yMin -= yPad; yMax += yPad;
  const sx = (x: number) => ml + ((x - xMin) / (xMax - xMin)) * pw;
  const sy = (y: number) => mt + ph - ((y - yMin) / (yMax - yMin)) * ph;
  const fmt = (n: number) => Math.abs(n) < 1e-9 ? "0" : Number(n.toPrecision(3)).toString();

  let body = "";
  // Grid lines and ticks
  for (let i = 0; i <= 4; i++) {
    const gx = xMin + ((xMax - xMin) * i) / 4, px = sx(gx);
    const gy = yMin + ((yMax - yMin) * i) / 4, py = sy(gy);
    body += `<line x1="${px.toFixed(1)}" y1="${mt}" x2="${px.toFixed(1)}" y2="${mt + ph}" class="vd-grid"/>`;
    body += `<line x1="${ml}" y1="${py.toFixed(1)}" x2="${ml + pw}" y2="${py.toFixed(1)}" class="vd-grid"/>`;
    body += `<text x="${px.toFixed(1)}" y="${mt + ph + 16}" text-anchor="middle" class="vd-tick">${esc(fmt(gx))}</text>`;
    body += `<text x="${ml - 8}" y="${py.toFixed(1)}" text-anchor="end" dominant-baseline="central" class="vd-tick">${esc(fmt(gy))}</text>`;
  }
  // Zero axes if inside range, else frame axes
  const axY = yMin <= 0 && yMax >= 0 ? sy(0) : mt + ph;
  const axX = xMin <= 0 && xMax >= 0 ? sx(0) : ml;
  body += `<line x1="${ml}" y1="${axY.toFixed(1)}" x2="${ml + pw}" y2="${axY.toFixed(1)}" class="vd-axis"/>`;
  body += `<line x1="${axX.toFixed(1)}" y1="${mt}" x2="${axX.toFixed(1)}" y2="${mt + ph}" class="vd-axis"/>`;
  if (d.xLabel) body += `<text x="${ml + pw / 2}" y="${H - 6}" text-anchor="middle" class="vd-axlbl">${esc(d.xLabel)}</text>`;
  if (d.yLabel) body += `<text x="14" y="${mt + ph / 2}" text-anchor="middle" transform="rotate(-90 14 ${mt + ph / 2})" class="vd-axlbl">${esc(d.yLabel)}</text>`;

  // Curves
  sampled.forEach((s, idx) => {
    const path = s.pts.map((p, i) => `${i === 0 ? "M" : "L"}${sx(p[0]).toFixed(1)} ${sy(p[1]).toFixed(1)}`).join(" ");
    body += `<path d="${path}" class="vd-curve vd-c${idx}"/>`;
  });
  // Highlighted points
  for (const pt of (d.points || []).slice(0, 6)) {
    const px = sx(pt.x), py = sy(pt.y);
    body += `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="4.5" class="vd-pt"/>`;
    body += `<text x="${(px + 8).toFixed(1)}" y="${(py - 8).toFixed(1)}" class="vd-ptlbl">${esc(pt.label)}</text>`;
  }
  // Legend
  const legend = sampled.length > 1 || sampled[0].label
    ? `<div class="vd-legend">${sampled.map((s, i) => `<span><i class="vd-swatch vd-c${i}"></i>${esc(s.label)}</span>`).join("")}</div>` : "";
  return wrapFigure(d.title, svgBox(W, H, body, d.title) + legend, "plot");
}

// Models sometimes write the object JavaScript-style ({type:"process",nodes:[...]}): quote bare keys and try again.
function looseJson(raw: string): unknown {
  const t = raw.trim();
  try { return JSON.parse(t); } catch { /* fall through */ }
  return JSON.parse(t.replace(/([{,]\s*)([A-Za-z_][\w]*)\s*:/g, '$1"$2":').replace(/,\s*([}\]])/g, "$1"));
}
// Models sometimes omit "type" or use "concept"/"source"/"target" in a diagram JSON block.
// Normalize those into a valid SemanticDiagram so readers always see a crisp SVG, never raw JSON.
function normalizeGraph(d: Record<string, unknown>): SemanticDiagram | null {
  if (!Array.isArray(d.nodes) || d.nodes.length < 2) return null;
  const nodes: GraphNode[] = [];
  for (const n of d.nodes) {
    if (!n || typeof n !== "object") continue;
    const o = n as Record<string, unknown>;
    const id = String(o.id ?? o.label ?? "").trim();
    const label = String(o.label ?? o.name ?? o.id ?? "").trim();
    if (!id || !label) continue;
    nodes.push({
      id,
      label,
      ...(typeof o.note === "string" && o.note.trim() ? { note: o.note.trim() } : {}),
      ...(o.role === "input" || o.role === "process" || o.role === "outcome" || o.role === "key" ? { role: o.role } : {}),
    });
  }
  if (nodes.length < 2) return null;
  const edges: GraphEdge[] = [];
  if (Array.isArray(d.edges)) {
    for (const e of d.edges) {
      if (!e || typeof e !== "object") continue;
      const o = e as Record<string, unknown>;
      const from = String(o.from ?? o.source ?? "").trim();
      const to = String(o.to ?? o.target ?? "").trim();
      if (!from || !to) continue;
      edges.push({
        from,
        to,
        ...(typeof o.label === "string" && o.label.trim() ? { label: o.label.trim() } : {}),
        ...(o.dashed ? { dashed: true } : {}),
      });
    }
  }
  const title = typeof d.title === "string" && d.title.trim()
    ? d.title.trim()
    : typeof d.concept === "string" && d.concept.trim()
      ? d.concept.trim()
      : typeof d.name === "string" && d.name.trim()
        ? d.name.trim()
        : undefined;
  const rawType = typeof d.type === "string" ? d.type.toLowerCase() : "";
  let type: GraphDiagram["type"];
  if (rawType === "cause" || rawType === "process" || rawType === "cycle" || rawType === "map") {
    type = rawType;
  } else {
    const idx = new Map(nodes.map((n, i) => [n.id, i]));
    const hasBackEdge = edges.some(e => (idx.get(e.from) ?? -1) >= (idx.get(e.to) ?? 999));
    type = hasBackEdge || /\b(loop|cycle|ciclo)\b/i.test(title || "") ? "cycle" : edges.length ? "process" : "map";
  }
  return { type, ...(title ? { title } : {}), nodes, ...(edges.length ? { edges } : {}) };
}

export function parseDiagram(raw: string): SemanticDiagram | null {
  try {
    const d = looseJson(raw) as Record<string, unknown>;
    if (!d || typeof d !== "object") return null;
    const t = d.type;
    if (t === "compare" && Array.isArray(d.sides) && d.sides.length === 2 && Array.isArray(d.rows) && d.rows.length) {
      return d as unknown as SemanticDiagram;
    }
    if (t === "timeline" && Array.isArray(d.steps) && d.steps.length >= 2) {
      return d as unknown as SemanticDiagram;
    }
    if (t === "plot" && Array.isArray(d.series) && d.series.length >= 1) {
      return d as unknown as SemanticDiagram;
    }
    if ((t === "cause" || t === "process" || t === "cycle" || t === "map") || (Array.isArray(d.nodes) && Array.isArray(d.edges))) {
      return normalizeGraph(d);
    }
    return null;
  } catch { return null; }
}

export function renderDiagram(raw: string): string | null {
  const d = parseDiagram(raw);
  if (!d) return null;
  if (d.type === "cycle") return renderCycle(d);
  if (d.type === "process") return renderProcess(d);
  if (d.type === "cause" || d.type === "map") return renderLayered(d);
  if (d.type === "compare") return renderCompare(d);
  if (d.type === "timeline") return renderTimeline(d);
  if (d.type === "plot") return renderPlot(d);
  return null;
}
