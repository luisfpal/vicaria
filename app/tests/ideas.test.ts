import { TIME_SCALE } from "./time-scale";
import { describe, it, expect } from "vitest";
import { bookStats, ideaBooks, search, rows, offsets, visibleRange, graphOf, latticeGraphOf, communities, NO_TOPIC, ROW_BOOK, ROW_HEAD, type IdeaBook, type SemanticLink } from "../src/core/ideas";
import type { Mark } from "../src/core/marks";
import type { LibraryBook } from "../src/core/read";

const mk = (book: string, tags: string[] = [], gone = false): Mark => ({ id: Math.random().toString(36), book, conflicts: [], tags, tagOps: {}, made: 0, edited: 0, gone });
const lb = (id: string, title: string, author: string): LibraryBook => ({ id, title, author, words: 1000 } as LibraryBook);

function synth(n: number): IdeaBook[] {
  const lib: LibraryBook[] = [], marks: Mark[] = [];
  for (let i = 0; i < n; i++) {
    const id = String(i).padStart(16, "0");
    lib.push(lb(id, `The ${["river", "stone", "glass"][i % 3]} of ${i}`, `Author${i % 150} Name${i % 150}`));
    marks.push(mk(id, [`topic${i % 12}`, `topic${i % 12}-b`]), mk(id, [`topic${i % 12}`]));
  }
  return ideaBooks(lib, bookStats(marks));
}

describe("book stats", () => {
  it("counts live marks and orders tags by use, ties alphabetical", () => {
    const s = bookStats([mk("a", ["x", "y"]), mk("a", ["y"]), mk("a", ["z"], true), mk("b")]);
    expect(s.a).toEqual({ n: 2, tags: ["y", "x"] });
    expect(s.b).toEqual({ n: 1, tags: [] });
  });
  it("a book with no marks has no topic", () => {
    const [b] = ideaBooks([lb("a", "T", "A")], {});
    expect(b.topic).toBe(NO_TOPIC); expect(b.marks).toBe(0);
  });
});

describe("search", () => {
  const bs = synth(1000);
  it("needs every word, ignores accents and case, looks at tags", () => {
    expect(search(ideaBooks([lb("a", "El Árbol", "José Pérez")], {}), "arbol jose")).toHaveLength(1);
    expect(search(bs, "river topic0").every(b => b.title.includes("river") && b.tags.includes("topic0"))).toBe(true);
    expect(search(bs, "  ")).toBe(bs);
    expect(search(bs, "zzzz")).toHaveLength(0);
  });
  it("answers in well under 100 ms at 1,000 books", () => {
    const t = performance.now(); for (let i = 0; i < 20; i++) search(bs, "glass topic5");
    expect((performance.now() - t) / 20).toBeLessThan(20 * TIME_SCALE);
  });
});

describe("rows", () => {
  const bs = ideaBooks([lb("1", "The Zebra", "Ann Zed"), lb("2", "A Apple", "Bo Abe"), lb("3", "Mid", "Cy Abe")], { "1": { n: 1, tags: ["b"] }, "2": { n: 1, tags: ["a"] } });
  it("by title ignores a leading article", () => expect(rows(bs, "title").map(r => "book" in r && r.book.id)).toEqual(["2", "3", "1"]));
  it("by author sorts headings by last name; by topic puts books with no topic last", () => {
    expect(rows(bs, "author").filter(r => "head" in r).map(r => "head" in r && r.head)).toEqual(["Bo Abe", "Cy Abe", "Ann Zed"]);
    expect(rows(bs, "topic").filter(r => "head" in r).map(r => "head" in r && r.head)).toEqual(["a", "b", NO_TOPIC]);
  });
});

describe("virtual list", () => {
  const rs = rows(synth(1000), "topic"), { top, total } = offsets(rs);
  it("offsets add up", () => {
    const heads = rs.filter(r => "head" in r).length;
    expect(total).toBe(heads * ROW_HEAD + (rs.length - heads) * ROW_BOOK);
  });
  it("the window covers the screen and never the whole list", () => {
    for (const y of [0, 5000, 31000, total - 700]) {
      const [a, b] = visibleRange(top, y, y + 700);
      expect(top[a]).toBeLessThanOrEqual(y); expect(top[b]).toBeGreaterThanOrEqual(Math.min(total, y + 700));
      expect(b - a).toBeLessThan(40);
    }
    expect(visibleRange(top, 1e9, 1e9 + 700)[1]).toBe(rs.length);
  });
});

describe("graph", () => {
  it("joins books that share a tag or an author, never more than a few edges per book and shared thing", () => {
    const bs = synth(1000), g = graphOf(bs);
    expect(g.edges.length).toBeLessThan(1000 * 2 * 4);
    expect(g.edges.every(([a, b, w]) => a < b && w >= 1)).toBe(true);
  });
  it("clusters follow the topics and are named by their tag", () => {
    const g = graphOf(synth(240));
    expect(g.clusters.length).toBeLessThan(40);
    expect(g.clusters.reduce((s, c) => s + c.size, 0)).toBe(240);
    for (let t = 0; t < 12; t++) { const names = new Set(g.cluster.filter((_, i) => i % 12 === t)); expect(names.size).toBeLessThanOrEqual(2); }
  });
  it("is the same every time", () => {
    const bs = synth(300);
    expect(graphOf(bs)).toEqual(graphOf(bs));
  });
  it("two groups with no edge between them stay apart", () => {
    const c = communities(6, [[0, 1, 1], [1, 2, 1], [0, 2, 1], [3, 4, 1], [4, 5, 1], [3, 5, 1]]);
    expect(c[0]).toBe(c[1]); expect(c[3]).toBe(c[4]); expect(c[0]).not.toBe(c[3]);
  });
  it("a library with no tags and no authors is nodes with no edges", () => {
    const g = graphOf(ideaBooks([lb("a", "A", ""), lb("b", "B", "")], {}));
    expect(g.edges).toEqual([]); expect(g.cluster).toHaveLength(2);
  });
});

describe("the Ideas graph", () => {
  it("joins books through the tags they share and the typed links the reader keeps", () => {
    const bs = ideaBooks([lb("b1", "Meditations", "Marcus Aurelius"), lb("b2", "Letters from a Stoic", "Seneca"), lb("b3", "The Book of Elon", "Eric Jorgenson")],
      bookStats([mk("b1", ["stoicism"]), mk("b2", ["stoicism"]), mk("b3", ["engineering"])]));
    const links: SemanticLink[] = [
      { id: "b1:b3:applies", from: "b1", to: "b3", relation: "applies", reason: "Stoic calm under extreme engineering risk.", source: "ai", status: "accepted" },
    ];
    const lat = latticeGraphOf(bs, links);
    const hub = lat.nodes.find(n => n.kind === "model" && n.label === "stoicism");
    expect(hub?.books).toEqual(["b1", "b2"]);
    expect(lat.edges.some(e => e.from === "b1" && e.to === "b3" && e.relation === "applies" && e.status === "accepted")).toBe(true);
  });
  // C1 (2026-12-08): a regex once labelled 148 books of a 400-book library "Power & Strategy"; a hub is only ever a
  // tag a book carries
  it("never names a hub the reader's books do not carry", () => {
    const bs = ideaBooks([lb("p", "The Prince", "Niccolò Machiavelli"), lb("w", "The Art of War", "Sun Tzu")], bookStats([mk("p", ["politics"]), mk("w", ["politics"])]));
    const hubs = latticeGraphOf(bs).nodes.filter(n => n.kind === "model").map(n => n.label);
    expect(hubs).toEqual(["politics"]);
  });
  it("a single book still yields one node", () => {
    expect(latticeGraphOf(ideaBooks([lb("a", "A", "B")], {})).nodes.filter(n => n.kind === "book")).toHaveLength(1);
  });
  it("unifies Mental Models from the Ideas tree with Books and allows multiple distinct links between two books", () => {
    const bs = ideaBooks([lb("b1", "Meditations", "Marcus Aurelius"), lb("b2", "How to Do Great Work", "Paul Graham")], {});
    const links: SemanticLink[] = [
      { id: "b1:b2:supports:control", from: "b1", to: "b2", relation: "supports", modelId: "control", reason: "Both separate controllable craft from external noise.", source: "ai", status: "suggested" },
      { id: "b1:b2:supports:compounding", from: "b1", to: "b2", relation: "supports", modelId: "compounding", reason: "Daily discipline compounds into character and great work.", source: "ai", status: "accepted" },
    ];
    const lat = latticeGraphOf(bs, links, [
      { id: "compounding", label: "Compounding", discipline: "Mathematics", line: "Small gains on gains grow exponentially.", books: ["b1", "b2"] },
    ]);
    const mm = lat.nodes.find(n => n.id === "mm:compounding");
    expect(mm).toMatchObject({ kind: "model", modelId: "compounding", discipline: "Mathematics", books: ["b1", "b2"] });
    expect(lat.edges.filter(e => e.to === "mm:compounding")).toHaveLength(2);
    expect(lat.edges.filter(e => e.from === "b1" && e.to === "b2")).toHaveLength(2);
  });

  it("clusters mental models and books by discipline in disciplines lattice mode", () => {
    const bs = ideaBooks([
      lb("b1", "Meditations", "Marcus Aurelius"),
      lb("b2", "The Almanack of Naval Ravikant", "Eric Jorgenson"),
      lb("b3", "How to Do Great Work", "Paul Graham"),
    ], {});
    const lat = latticeGraphOf(bs, [], [
      { id: "compounding", label: "Compounding", discipline: "Mathematics", line: "Gains build on gains.", books: ["b2", "b3"] },
      { id: "control", label: "Dichotomy of control", discipline: "Philosophy", line: "Focus on what you control.", books: ["b1"] },
    ], "disciplines");
    const mathHub = lat.nodes.find(n => n.id === "disc:Mathematics");
    const philHub = lat.nodes.find(n => n.id === "disc:Philosophy");
    expect(mathHub).toMatchObject({ kind: "model", label: "Mathematics", discipline: "Mathematics" });
    expect(philHub).toMatchObject({ kind: "model", label: "Philosophy", discipline: "Philosophy" });
    expect(lat.edges.some(e => e.from === "disc:Mathematics" && e.to === "mm:compounding")).toBe(true);
    expect(lat.edges.some(e => e.from === "disc:Philosophy" && e.to === "mm:control")).toBe(true);
    expect(lat.nodes.find(n => n.id === "b2")?.cluster).toBe(mathHub?.cluster);
    expect(lat.nodes.find(n => n.id === "b1")?.cluster).toBe(philHub?.cluster);
  });

  it("never creates duplicate concept or discipline nodes regardless of tag casing, accents, or mode", () => {
    const bs = ideaBooks(
      [lb("b1", "Meditations", "Marcus Aurelius"), lb("b2", "Letters from a Stoic", "Seneca"), lb("b3", "Antifragile", "Nassim Taleb")],
      bookStats([mk("b1", ["Philosophy", "Compounding"]), mk("b2", ["philosophy", "Philosophý"]), mk("b3", ["compounding", "Economics"])]),
    );
    const models = [
      { id: "control", label: "Dichotomy of control", discipline: "Philosophy", line: "Focus on what you control.", books: ["b1"] },
      { id: "compounding", label: "Compounding", discipline: "Mathematics", line: "Gains build on gains.", books: ["b3"] },
    ];
    for (const mode of ["models", "disciplines"] as const) {
      const lat = latticeGraphOf(bs, [], models, mode);
      const conceptNodes = lat.nodes.filter(n => n.kind === "model");
      const folded = conceptNodes.map(n => n.label.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim());
      expect(new Set(folded).size).toBe(folded.length);
    }
    const discLat = latticeGraphOf(bs, [], models, "disciplines");
    const philNodes = discLat.nodes.filter(n => n.label.toLowerCase() === "philosophy");
    expect(philNodes).toHaveLength(1);
    expect(philNodes[0].id).toBe("disc:Philosophy");
    expect(philNodes[0].books).toContain("b2");
  });
});
