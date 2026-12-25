// The Ideas page's data: books with what the reader left in them (marks, tags), a search that answers in a few
// milliseconds at 1,000 books, groups for the list, and the book graph (shared tags and authors, clusters).
// Everything here is pure; the worker folds the marks and the page draws.
import type { Mark } from "./marks";
import type { LibraryBook } from "./read";
import type { ContentKind } from "./types";
import { saveDoc } from "./docs";
import { analyzeSource } from "./subjects";


export interface BookStat { n: number; tags: string[] } // marks in the book; tags by how often they are used, most first
export interface IdeaBook { id: string; title: string; author: string; words: number; marks: number; tags: string[]; topic: string; key: string; kind: ContentKind; sourceUrl?: string; subjects?: string[]; language?: string }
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
  ["Philosophy", /\b(meditations|stoic|stoicism|seneca|epictetus|epicteto|plato|platon|aristotle|aristoteles|nietzsche|schopenhauer|spinoza|kant|ethics|wisdom|philosophy|filosofia|tao|zen|virtue|mind|soul|meaning|existential)\b/],
  ["Strategy", /\b(war|strategy|estrategia|power|poder|prince|machiavelli|art of war|negotiation|influence|game theory|geopolit|leadership|diplomacy)\b/],
  ["Science", /\b(physics|fisica|quantum|cosmos|universe|relativity|evolution|biology|genetics|neuroscience|chemistry|science|ciencia|asteroid|comet|planet|space|mars|starship|entropy|thermodynamics)\b/],
  ["Technology", /\b(ai|artificial intelligence|software|computer|code|algorithm|internet|startup|engineering|silicon|elon|musk|tesla|spacex|machine learning|crypto|digital|cyber|tecnologia)\b/],
  ["Business", /\b(business|negocios|startup|founder|company|market|scale|venture|capital|management|product|growth|monopoly|zero to one|innovation|entrepreneur|steve jobs|apple|amazon|walton)\b/],
  ["Economics", /\b(economics|economia|money|dinero|wealth|finance|invest|investor|munger|buffett|inflation|trade|capitalism|macro|compound|risk|pricing)\b/],
  ["Psychology", /\b(psychology|psicologia|habit|thinking|bias|cognitive|behavior|decision|emotion|memory|attention|focus|sleep|motivation|brain|mental model|mente|puercoespin|porcupine)\b/],
  ["History", /\b(history|historia|empire|civilization|rome|roman|greece|greek|century|revolution|biography|biografia|memoir|world war|ancient|chronicle)\b/],
  ["Literature", /\b(novel|odyssey|iliad|pride|prejudice|frankenstein|siddhartha|gadsby|karenina|poetry|stories|fables|fiction|essay|essays|literatura)\b/],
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
    const kind: ContentKind = b.kind ?? (b.format === "pdf" ? "pdf" : "book");
    const analysis = analyzeSource({ title: b.title, author: b.author, kind, sourceUrl: b.sourceUrl });
    const auto = userTags.length ? [] : inferredConcepts(b.title, `${b.author} ${analysis.subjects.join(" ")}`);
    const allTags = userTags.length ? userTags : auto;
    return {
      id: b.id,
      title: b.title,
      author: b.author,
      words: b.words,
      marks: s?.n ?? 0,
      tags: allTags,
      topic: userTags[0] ?? auto[0] ?? NO_TOPIC,
      key: fold(`${b.title} ${b.author} ${analysis.subjects.join(" ")} ${allTags.join(" ")} ${kind}`),
      kind,
      ...(b.sourceUrl ? { sourceUrl: b.sourceUrl } : {}),
      ...(b.language ? { language: b.language } : {}),
      ...(analysis.subjects.length ? { subjects: analysis.subjects } : {}),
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

// ---- clusters of books (Wiser draws its daily thought across them) ----
export interface GraphData { ids: string[]; edges: [number, number, number][]; cluster: number[]; clusters: { name: string; size: number }[] }
const RING = 2; // each book links to the next two that share a tag (or author): enough to hold a group together, never n squared
const BIG_GROUP = 400; // a tag or author shared by this many books says nothing about any pair of them

// Books are nodes. Two books are joined when they share a tag or an author; the weight is how many things they
// share. Books with a tag in common are ordered by id and each joins the next RING of them, so a tag on 500 books
// makes 1,000 edges, not 125,000.
export function graphOf(bs: IdeaBook[]): GraphData {
  const ids = bs.map(b => b.id);
  const byThing = new Map<string, number[]>();
  const add = (k: string, i: number) => { const l = byThing.get(k); if (l) l.push(i); else byThing.set(k, [i]); };
  bs.forEach((b, i) => {
    for (const t of b.tags) add("t:" + t, i);
    const analysis = analyzeSource({ title: b.title, author: b.author, kind: b.kind, sourceUrl: b.sourceUrl });
    for (const thinker of analysis.mentors) add("a:" + fold(thinker), i);
  });
  const w = new Map<number, number>();
  const N = bs.length;
  for (const l of byThing.values()) {
    if (l.length < 2 || l.length > BIG_GROUP) continue;
    l.sort((x, y) => x - y);
    for (let i = 0; i < l.length; i++) for (let j = 1; j <= RING && i + j < l.length; j++) { const k = l[i] * N + l[i + j]; w.set(k, (w.get(k) ?? 0) + 1); }
  }
  const all: [number, number, number][] = [...w].sort((x, y) => x[0] - y[0]).map(([k, v]) => [Math.floor(k / N), k % N, v]);
  const cluster = communities(N, all);
  const edges = all;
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
  modelId?: string; // optional mental model id from core/tree.ts connecting these two items
}

export interface ModelBookLink {
  id: string;
  label: string;
  discipline: string;
  line: string;
  books: string[];
}

export interface LatticeNode {
  id: string;
  kind: "book" | "model";
  label: string;
  cluster: number;
  weight: number;
  bookId?: string;
  books?: string[];
  modelId?: string;
  discipline?: string;
  line?: string;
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

// a document of the op log (core/docs.ts), one entry per link; prev is the list the caller changed
export const saveSemanticLinks = (links: SemanticLink[], prev?: SemanticLink[]) => saveDoc("links", links.slice(0, 500), prev?.slice(0, 500));

// The concepts a book is tied to: the reader's own tags (or, with none, the topics guessed from the title), never a
// pattern match dressed up as a mental model (a regex once labelled 148 books of a 400-book library "Power & Strategy").
const bookConcepts = (b: IdeaBook) => b.tags.slice(0, 3);

export type LatticeMode = "models" | "disciplines";

// The graph: book nodes, the mental models and tags they share, and the typed links the reader kept or was offered.
// In "disciplines" mode, mental models and their books cluster by Discipline (Charlie Munger's lattice of disciplines -> models -> books).
export function latticeGraphOf(
  bs: IdeaBook[],
  links: SemanticLink[] = [],
  modelLinks: ModelBookLink[] = [],
  mode: LatticeMode = "models",
): LatticeData {
  const foldLbl = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  const bookIds = new Set(bs.map(b => b.id));
  const conceptBooks = new Map<string, { nodeId: string; label: string; books: Set<string>; modelId?: string; discipline?: string; line?: string }>();
  const bookConceptsMap = new Map<string, string[]>();
  const labelToNodeId = new Map<string, string>();
  const addConceptBook = (nodeId: string, label: string, bid: string, meta?: { modelId?: string; discipline?: string; line?: string }) => {
    if (!bookIds.has(bid)) return;
    const lk = foldLbl(label);
    if (!lk) return;
    // Guarantee every concept label maps to at most ONE node (case & accent insensitive)
    const canonicalId = labelToNodeId.get(lk) ?? nodeId;
    if (!labelToNodeId.has(lk)) labelToNodeId.set(lk, canonicalId);
    let entry = conceptBooks.get(canonicalId);
    if (!entry) conceptBooks.set(canonicalId, entry = { nodeId: canonicalId, label: label.trim(), books: new Set(), ...meta });
    entry.books.add(bid);
    const list = bookConceptsMap.get(bid);
    if (list) { if (!list.includes(canonicalId)) list.push(canonicalId); } else bookConceptsMap.set(bid, [canonicalId]);
  };

  // 1. Mental models from the Ideas tree (and AI links carrying a modelId) come first so Tree and Graph stay unified.
  for (const ml of modelLinks) {
    const nodeId = `mm:${ml.id}`;
    for (const bid of ml.books) addConceptBook(nodeId, ml.label, bid, { modelId: ml.id, discipline: ml.discipline, line: ml.line });
  }

  // 2. Reader tags still connect books alongside mental models (skipping tags with the same folded label as a
  //    mental model or, in disciplines mode, a discipline hub so e.g. "Philosophy" never appears twice).
  const discNamesByFold = new Map<string, string>();
  const extraDiscBooks = new Map<string, Set<string>>();
  if (mode === "disciplines") {
    for (const c of conceptBooks.values()) {
      if (c.modelId && c.discipline) discNamesByFold.set(foldLbl(c.discipline), c.discipline);
    }
  }
  for (const b of bs) {
    for (const tag of bookConcepts(b)) {
      const low = foldLbl(tag);
      if (!low) continue;
      if (labelToNodeId.has(low)) {
        addConceptBook(labelToNodeId.get(low)!, tag, b.id);
        continue;
      }
      const matchedDisc = discNamesByFold.get(low);
      if (matchedDisc) {
        let s = extraDiscBooks.get(matchedDisc);
        if (!s) extraDiscBooks.set(matchedDisc, s = new Set());
        s.add(b.id);
        continue;
      }
      addConceptBook(`m:${low}`, tag.trim(), b.id);
    }
  }

  // Keep every real mental model connected to >= 1 book, plus tags connecting >= minBooks (1 for small libraries, 2 for larger).
  const minTagBooks = bs.length <= 10 ? 1 : 2;
  const activeConcepts = [...conceptBooks.values()]
    .filter(c => c.modelId ? c.books.size >= 1 : c.books.size >= minTagBooks)
    .sort((a, b) => (b.modelId ? 1 : 0) - (a.modelId ? 1 : 0) || b.books.size - a.books.size || cmp(a.label, b.label))
    .slice(0, 60);

  const nodes: LatticeNode[] = [];
  const edges: LatticeEdge[] = [];
  let conceptCluster: Map<string, number>;
  let fallbackCluster: number;
  let clusters: { name: string; size: number }[];

  const emittedLabelToId = new Map<string, string>();
  const emittedNodeIds = new Set<string>();
  if (mode === "disciplines") {
    const discBooks = new Map<string, Set<string>>();
    const discModels = new Map<string, string[]>();
    const canonicalDiscName = new Map<string, string>();
    const canonDisc = (raw: string) => {
      const k = foldLbl(raw);
      const cur = canonicalDiscName.get(k);
      if (cur) return cur;
      canonicalDiscName.set(k, raw.trim());
      return raw.trim();
    };
    for (const c of activeConcepts) {
      const dName = canonDisc(c.discipline || c.label);
      let sb = discBooks.get(dName); if (!sb) discBooks.set(dName, sb = new Set());
      for (const bid of c.books) sb.add(bid);
      if (c.modelId) {
        const ms = discModels.get(dName);
        if (ms) ms.push(c.nodeId); else discModels.set(dName, [c.nodeId]);
      }
    }
    for (const [rawDName, bids] of extraDiscBooks) {
      const dName = canonDisc(rawDName);
      let sb = discBooks.get(dName); if (!sb) discBooks.set(dName, sb = new Set());
      for (const bid of bids) sb.add(bid);
    }
    const orderedDiscs = [...discBooks.entries()].sort((a, b) => b[1].size - a[1].size || cmp(a[0], b[0]));
    const discIdx = new Map(orderedDiscs.map(([d], i) => [d, i]));
    conceptCluster = new Map(activeConcepts.map(c => [c.nodeId, discIdx.get(canonDisc(c.discipline || c.label))!]));
    fallbackCluster = orderedDiscs.length;
    clusters = orderedDiscs.map(([name, sb]) => ({ name, size: sb.size }));
    // Add discipline hub nodes whenever a discipline holds 1+ real mental models, linking Discipline -> Mental Models
    for (const [dName, mIds] of discModels) {
      const ci = discIdx.get(dName)!;
      const dNodeId = `disc:${dName}`;
      emittedLabelToId.set(foldLbl(dName), dNodeId);
      emittedNodeIds.add(dNodeId);
      nodes.push({
        id: dNodeId,
        kind: "model",
        label: dName,
        cluster: ci,
        weight: Math.min(16, 7 + Math.sqrt(discBooks.get(dName)!.size) * 2.2),
        books: [...discBooks.get(dName)!],
        discipline: dName,
      });
      for (const mid of mIds) edges.push({ from: dNodeId, to: mid, weight: 1.8, source: "auto" });
    }
  } else {
    conceptCluster = new Map(activeConcepts.map((c, i) => [c.nodeId, i]));
    fallbackCluster = activeConcepts.length;
    clusters = activeConcepts.map(c => ({ name: c.label, size: c.books.size }));
  }

  for (const c of activeConcepts) {
    const lk = foldLbl(c.label);
    if (emittedLabelToId.has(lk)) continue;
    emittedLabelToId.set(lk, c.nodeId);
    emittedNodeIds.add(c.nodeId);
    const ci = conceptCluster.get(c.nodeId)!;
    const ids = [...c.books];
    nodes.push({
      id: c.nodeId,
      kind: "model",
      label: c.label,
      cluster: ci,
      weight: Math.min(15, (c.modelId ? 6 : 5) + Math.sqrt(ids.length) * 2.2),
      books: ids,
      ...(c.modelId ? { modelId: c.modelId, discipline: c.discipline, line: c.line } : {}),
    });
  }

  for (const b of bs) {
    const cs = (bookConceptsMap.get(b.id) ?? []).filter(nid => conceptCluster.has(nid));
    const ci = cs.length ? conceptCluster.get(cs[0])! : fallbackCluster;
    nodes.push({
      id: b.id,
      kind: "book",
      label: b.title,
      cluster: ci,
      weight: 3.5 + Math.min(6, Math.sqrt(b.marks) * 0.8),
      bookId: b.id,
    });
    for (const nid of cs) {
      edges.push({ from: b.id, to: nid, weight: nid.startsWith("mm:") ? 1.4 : 1, source: "auto" });
    }
  }

  // Add user-verified and AI-suggested typed semantic links between books (allowing multiple distinct links per pair).
  const seen = new Set<string>();
  for (const l of links) {
    if (!bookIds.has(l.from) || !bookIds.has(l.to) || l.from === l.to) continue;
    const key = l.id || `${l.from}:${l.to}:${l.relation}:${l.reason.slice(0, 40)}`;
    if (seen.has(key)) continue;
    seen.add(key);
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

  return { nodes, edges, clusters };
}
