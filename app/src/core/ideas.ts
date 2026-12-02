// The Ideas page's data: books with what the reader left in them (marks, tags), a search that answers in a few
// milliseconds at 1,000 books, groups for the list, and the book graph (shared tags and authors, clusters).
// Everything here is pure; the worker folds the marks and the page draws.
import type { Mark } from "./marks";
import type { LibraryBook } from "./read";
import type { ContentKind } from "./types";

export interface BookStat { n: number; tags: string[] } // marks in the book; tags by how often they are used, most first
export interface IdeaBook { id: string; title: string; author: string; words: number; marks: number; tags: string[]; topic: string; key: string; kind: ContentKind; sourceUrl?: string }
export const NO_TOPIC = "No topic yet";
const TAGS_KEPT = 12;

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// per book: how many marks and which tags, most used first (ties alphabetical, so every device agrees)
export function bookStats(marks: Mark[]): Record<string, BookStat> {
  const count = new Map<string, number>(), tags = new Map<string, Map<string, number>>();
  for (const m of marks) {
    if (m.gone) continue;
    count.set(m.book, (count.get(m.book) ?? 0) + 1);
    if (!m.tags.length) continue;
    let t = tags.get(m.book); if (!t) tags.set(m.book, t = new Map());
    for (const x of m.tags) t.set(x, (t.get(x) ?? 0) + 1);
  }
  const out: Record<string, BookStat> = {};
  for (const [b, n] of count) out[b] = { n, tags: [...(tags.get(b) ?? [])].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).slice(0, TAGS_KEPT).map(x => x[0]) };
  return out;
}

// Lightweight, deterministic mental-model domain classifier so the Ideas lattice connects books from day 1
// (even before the reader has tagged highlights), while still scaling cleanly to 1,000+ books in < 10 ms.
const DOMAINS: [string, RegExp][] = [
  ["Philosophy", /\b(meditations|stoic|seneca|epictetus|plato|aristotle|nietzsche|ethics|wisdom|philosophy|tao|zen|virtue|mind|soul|meaning|existential)\b/],
  ["Strategy", /\b(war|strategy|power|prince|machiavelli|art of war|negotiation|influence|game theory|geopolit|leadership|diplomacy)\b/],
  ["Science", /\b(physics|quantum|cosmos|universe|relativity|evolution|biology|genetics|neuroscience|chemistry|science|asteroid|comet|planet|space|mars|starship|entropy|thermodynamics)\b/],
  ["Technology", /\b(ai|artificial intelligence|software|computer|code|algorithm|internet|startup|engineering|silicon|elon|musk|tesla|spacex|machine learning|crypto|digital|cyber)\b/],
  ["Business", /\b(business|startup|founder|company|market|scale|venture|capital|management|product|growth|monopoly|zero to one|innovation|entrepreneur)\b/],
  ["Economics", /\b(economics|money|wealth|finance|invest|investor|munger|buffett|inflation|trade|capitalism|macro|compound|risk|pricing)\b/],
  ["Psychology", /\b(psychology|habit|thinking|bias|cognitive|behavior|decision|emotion|memory|attention|focus|sleep|motivation|brain|mental model)\b/],
  ["History", /\b(history|empire|civilization|rome|roman|greece|greek|century|revolution|biography|memoir|world war|ancient|chronicle)\b/],
  ["Literature", /\b(novel|odyssey|iliad|pride|prejudice|frankenstein|siddhartha|gadsby|karenina|poetry|stories|fables|fiction|essay|essays)\b/],
];

export function inferredConcepts(title: string, author: string): string[] {
  const hay = fold(`${title} ${author}`);
  const out: string[] = [];
  for (const [name, re] of DOMAINS) if (re.test(hay)) out.push(name);
  return out.slice(0, 3);
}

export function ideaBooks(lib: LibraryBook[], stats: Record<string, BookStat>): IdeaBook[] {
  return lib.map(b => {
    const s = stats[b.id];
    const userTags = s?.tags ?? [];
    const auto = userTags.length ? [] : inferredConcepts(b.title, b.author);
    const allTags = userTags.length ? userTags : auto;
    const kind: ContentKind = b.kind ?? (b.format === "pdf" ? "pdf" : "book");
    return {
      id: b.id,
      title: b.title,
      author: b.author,
      words: b.words,
      marks: s?.n ?? 0,
      tags: allTags,
      topic: userTags[0] ?? auto[0] ?? NO_TOPIC,
      key: fold(`${b.title} ${b.author} ${allTags.join(" ")} ${kind}`),
      kind,
      ...(b.sourceUrl ? { sourceUrl: b.sourceUrl } : {}),
    };
  });
}

// Search: every word typed must appear in the title, the author or a tag. One pass over prefolded strings.
export function search(bs: IdeaBook[], q: string): IdeaBook[] {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return bs;
  return bs.filter(b => { for (const w of words) if (!b.key.includes(w)) return false; return true; });
}

export type GroupBy = "title" | "author" | "topic";
export type Row = { head: string; n: number } | { book: IdeaBook };
const lastName = (a: string) => fold(a.split(" ").pop() || "");
const sortTitle = (b: IdeaBook) => fold(b.title).replace(/^(the|a|an) /, "");
const cmp = (x: string, y: string) => x < y ? -1 : x > y ? 1 : 0;

// The list as rows: books sorted by title, or under headings by author or topic (headings alphabetical, "No topic
// yet" last, books by title inside each).
export function rows(bs: IdeaBook[], by: GroupBy): Row[] {
  const sorted = bs.slice().sort((a, b) => cmp(sortTitle(a), sortTitle(b)));
  if (by === "title") return sorted.map(book => ({ book }));
  const groups = new Map<string, IdeaBook[]>();
  for (const b of sorted) { const g = by === "author" ? b.author || "Unknown author" : b.topic; const l = groups.get(g); if (l) l.push(b); else groups.set(g, [b]); }
  const names = [...groups.keys()].sort((a, b) => a === NO_TOPIC ? 1 : b === NO_TOPIC ? -1 : by === "author" ? cmp(lastName(a), lastName(b)) || cmp(a, b) : cmp(fold(a), fold(b)));
  return names.flatMap(g => [{ head: g, n: groups.get(g)!.length } as Row, ...groups.get(g)!.map(book => ({ book }))]);
}

// Virtual list: the top offset of each row (heads are shorter than books) and the rows that cross the screen.
export const ROW_BOOK = 60, ROW_HEAD = 38;
export function offsets(rs: Row[]): { top: Float64Array; total: number } {
  const top = new Float64Array(rs.length + 1);
  for (let i = 0; i < rs.length; i++) top[i + 1] = top[i] + ("head" in rs[i] ? ROW_HEAD : ROW_BOOK);
  return { top, total: top[rs.length] };
}
export function visibleRange(top: Float64Array, from: number, to: number, spare = 6): [number, number] {
  const n = top.length - 1;
  const at = (y: number) => { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (top[m] <= y) lo = m; else hi = m - 1; } return lo; };
  return [Math.max(0, at(Math.max(0, from)) - spare), Math.min(n, at(Math.max(0, to)) + 1 + spare)];
}

// ---- graph ----
export interface GraphData { ids: string[]; edges: [number, number, number][]; cluster: number[]; clusters: { name: string; size: number }[] }
const RING = 2; // each book links to the next two that share a tag (or author): enough to hold a group together, never n squared
const BIG_GROUP = 400; // a tag or author shared by this many books says nothing about any pair of them

// Books are nodes. Two books are joined when they share a tag or an author; the weight is how many things they
// share. Books with a tag in common are ordered by id and each joins the next RING of them, so a tag on 500 books
// makes 1,000 edges, not 125,000.
// How many connections the Graph draws. Only the drawing is thinned: clusters and stored links keep every relationship.
// strong: pairs that share 2+ things, mental models on 3+ books, every typed link.
// core: pairs that share 3+ things, mental models on 5+ books from 3+ different authors or kinds, verified links only.
export type Density = "all" | "strong" | "core";
export const DENSITIES: Density[] = ["all", "strong", "core"];
const modelKept = (d: Density, ids: string[], byId: Map<string, IdeaBook>) => {
  if (d === "all") return true;
  if (ids.length < (d === "strong" ? 3 : 5)) return false;
  if (d === "strong") return true;
  const src = new Set<string>();
  for (const id of ids) { const b = byId.get(id); if (b) src.add(b.author ? fold(b.author) : b.kind); }
  return src.size >= 3;
};

export function graphOf(bs: IdeaBook[], density: Density = "all"): GraphData {
  const ids = bs.map(b => b.id);
  const byThing = new Map<string, number[]>();
  const add = (k: string, i: number) => { const l = byThing.get(k); if (l) l.push(i); else byThing.set(k, [i]); };
  bs.forEach((b, i) => { for (const t of b.tags) add("t:" + t, i); if (b.author) add("a:" + b.author, i); });
  const w = new Map<number, number>();
  const N = bs.length;
  for (const l of byThing.values()) {
    if (l.length < 2 || l.length > BIG_GROUP) continue;
    l.sort((x, y) => x - y);
    for (let i = 0; i < l.length; i++) for (let j = 1; j <= RING && i + j < l.length; j++) { const k = l[i] * N + l[i + j]; w.set(k, (w.get(k) ?? 0) + 1); }
  }
  const all: [number, number, number][] = [...w].sort((x, y) => x[0] - y[0]).map(([k, v]) => [Math.floor(k / N), k % N, v]);
  const cluster = communities(N, all);
  const min = density === "core" ? 3 : density === "strong" ? 2 : 1;
  const edges = min === 1 ? all : all.filter(e => e[2] >= min);
  // name each cluster by the tag most of its books carry
  const sizes = new Map<number, number>(), tagN = new Map<number, Map<string, number>>();
  cluster.forEach((c, i) => {
    sizes.set(c, (sizes.get(c) ?? 0) + 1);
    let m = tagN.get(c); if (!m) tagN.set(c, m = new Map());
    if (bs[i].tags[0]) m.set(bs[i].tags[0], (m.get(bs[i].tags[0]) ?? 0) + 1);
  });
  const order = [...sizes.keys()].sort((a, b) => sizes.get(b)! - sizes.get(a)! || a - b), renum = new Map(order.map((c, i) => [c, i]));
  const clusters = order.map(c => { const t = [...(tagN.get(c) ?? [])].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))[0]; return { name: t?.[0] ?? NO_TOPIC, size: sizes.get(c)! }; });
  return { ids, edges, cluster: cluster.map(c => renum.get(c)!), clusters };
}

// Label propagation: every node takes the label with the most edge weight around it. Fixed order and ties to the
// smallest label, so the same library always gives the same clusters.
export function communities(n: number, edges: [number, number, number][], rounds = 12): number[] {
  const nb: [number, number][][] = Array.from({ length: n }, () => []);
  for (const [a, b, w] of edges) { nb[a].push([b, w]); nb[b].push([a, w]); }
  const label = Array.from({ length: n }, (_, i) => i);
  for (let r = 0; r < rounds; r++) {
    let moved = 0;
    for (let i = 0; i < n; i++) {
      if (!nb[i].length) continue;
      const sum = new Map<number, number>();
      for (const [j, w] of nb[i]) sum.set(label[j], (sum.get(label[j]) ?? 0) + w);
      let best = label[i], bw = sum.get(label[i]) ?? 0;
      for (const [l, s] of sum) if (s > bw || (s === bw && l < best)) { best = l; bw = s; }
      if (best !== label[i]) { label[i] = best; moved++; }
    }
    if (!moved) break;
  }
  return label;
}

// ---- Mental Model Lattice ----
export type SemanticRelation = "supports" | "contrasts" | "applies" | "analogous" | "derived";

export interface SemanticLink {
  id: string;
  from: string; // book id
  to: string;   // book id
  relation: SemanticRelation;
  reason: string;
  source: "ai" | "user";
  status: "suggested" | "accepted";
}

export interface LatticeNode {
  id: string;
  kind: "book" | "model";
  label: string;
  subtitle: string;
  cluster: number;
  weight: number;
  bookId?: string;
  books?: string[];
}

export interface LatticeEdge {
  from: string;
  to: string;
  weight: number;
  relation?: SemanticRelation;
  reason?: string;
  source?: "ai" | "user" | "auto";
  status?: "suggested" | "accepted";
}

export interface LatticeData {
  nodes: LatticeNode[];
  edges: LatticeEdge[];
  clusters: { name: string; size: number }[];
}

const LINKS_KEY = "vic:lattice:links:v1";

export function loadSemanticLinks(): SemanticLink[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LINKS_KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((x: unknown): x is SemanticLink =>
      !!x && typeof x === "object" &&
      typeof (x as SemanticLink).id === "string" &&
      typeof (x as SemanticLink).from === "string" &&
      typeof (x as SemanticLink).to === "string" &&
      typeof (x as SemanticLink).relation === "string"
    );
  } catch {
    return [];
  }
}

export function saveSemanticLinks(links: SemanticLink[]): void {
  try { localStorage.setItem(LINKS_KEY, JSON.stringify(links.slice(0, 500))); } catch { /* ignore */ }
}

const MENTAL_MODELS: [string, string, RegExp][] = [
  ["First Principles", "Science", /\b(first principles|physics|elon|musk|newton|einstein|fundamental|axiom|reasoning|engineering|starship)\b/],
  ["Inversion", "Psychology", /\b(inversion|munger|buffett|stoic|seneca|epictetus|marcus|meditations|avoid|mistake|risk|failure)\b/],
  ["Compounding", "Economics", /\b(compound|wealth|invest|habit|atomic|capital|interest|naval|long term|leverage)\b/],
  ["Feedback Loops", "Science", /\b(system|feedback|cybernetic|ecology|evolution|complex|network|dynamics|delay|equilibrium)\b/],
  ["Incentives", "Economics", /\b(incentive|market|economics|adam smith|wealth of nations|game theory|pricing|trade|monopoly|capitalism)\b/],
  ["Leverage & Asymmetric Bets", "Business", /\b(leverage|startup|founder|scale|zero to one|venture|asymmetric|antifragile|taleb|optionality)\b/],
  ["Power & Strategy", "Strategy", /\b(power|prince|machiavelli|art of war|sun tzu|strategy|negotiation|influence|war|geopolit|empire)\b/],
  ["Cognitive Bias & Judgment", "Psychology", /\b(bias|thinking|kahneman|decision|judgment|rational|psychology|behavior|attention|memory)\b/],
  ["Stoic Resilience", "Philosophy", /\b(stoic|meditations|marcus aurelius|seneca|epictetus|enchiridion|virtue|tranquility|character)\b/],
  ["Moral & Civic Order", "Philosophy", /\b(republic|plato|aristotle|confucius|analects|ethics|justice|virtue|dhammapada|tao|bible|law)\b/],
];

export function extractBookModels(b: IdeaBook): string[] {
  const hay = fold(`${b.title} ${b.author} ${b.tags.join(" ")}`);
  const out: string[] = [];
  for (const [name, , re] of MENTAL_MODELS) if (re.test(hay)) out.push(name);
  for (const tag of b.tags.slice(0, 3)) {
    if (!out.some(x => fold(x) === fold(tag))) out.push(tag);
  }
  return out.slice(0, 4);
}

// Build a hybrid Mental Model Lattice: book nodes + mental-model concept nodes + typed semantic links.
export function latticeGraphOf(bs: IdeaBook[], links: SemanticLink[] = [], density: Density = "all"): LatticeData {
  const bookIds = new Set(bs.map(b => b.id));
  const modelToBooks = new Map<string, string[]>();
  const bookModels = new Map<string, string[]>();

  for (const b of bs) {
    const models = extractBookModels(b);
    bookModels.set(b.id, models);
    for (const m of models) {
      const list = modelToBooks.get(m);
      if (list) list.push(b.id); else modelToBooks.set(m, [b.id]);
    }
  }

  // Keep mental models that connect 2+ books, or top models if the library is small (<= 10 books)
  const minBooks = bs.length <= 10 ? 1 : 2;
  const activeModels = [...modelToBooks.entries()]
    .filter(([, ids]) => ids.length >= minBooks)
    .sort((a, b) => b[1].length - a[1].length || cmp(a[0], b[0]))
    .slice(0, 40);

  const clusterNames = activeModels.map(([m]) => m);
  const modelCluster = new Map(clusterNames.map((m, i) => [m, i]));
  const fallbackCluster = clusterNames.length;

  const nodes: LatticeNode[] = [];
  const edges: LatticeEdge[] = [];
  const byId = new Map(bs.map(b => [b.id, b]));
  const kept = new Set(activeModels.filter(([, ids]) => modelKept(density, ids, byId)).map(([m]) => m));

  for (const [m, ids] of activeModels) {
    const ci = modelCluster.get(m)!;
    nodes.push({
      id: `m:${m}`,
      kind: "model",
      label: m,
      subtitle: `${ids.length} ${ids.length === 1 ? "book" : "books"}`,
      cluster: ci,
      weight: Math.min(14, 5 + Math.sqrt(ids.length) * 2.2),
      books: ids,
    });
  }

  for (const b of bs) {
    const ms = (bookModels.get(b.id) ?? []).filter(m => modelCluster.has(m));
    const ci = ms.length ? modelCluster.get(ms[0])! : fallbackCluster;
    nodes.push({
      id: b.id,
      kind: "book",
      label: b.title,
      subtitle: b.author || b.topic,
      cluster: ci,
      weight: 3.5 + Math.min(6, Math.sqrt(b.marks) * 0.8),
      bookId: b.id,
    });
    for (const m of ms) {
      if (kept.has(m)) edges.push({ from: b.id, to: `m:${m}`, weight: 1, source: "auto" });
    }
  }

  // Add user-verified and AI-suggested typed semantic links between books
  const seen = new Set<string>();
  for (const l of links) {
    if (!bookIds.has(l.from) || !bookIds.has(l.to) || l.from === l.to) continue;
    const key = `${l.from}:${l.to}:${l.relation}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (density === "core" && l.status !== "accepted") continue;
    edges.push({
      from: l.from,
      to: l.to,
      weight: l.status === "accepted" ? 2.4 : 1.5,
      relation: l.relation,
      reason: l.reason,
      source: l.source,
      status: l.status,
    });
  }

  const clusters = activeModels.map(([name, ids]) => ({ name, size: ids.length }));
  return { nodes, edges, clusters };
}
