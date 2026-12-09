// What the reader makes outside books and marks (shelves, the review schedule, links, skills, topics, colour names)
// lives in the op log: it syncs, goes into the backup, merges entry by entry, and no screen holding an old copy can
// undo another device's change. Every localStorage key in src/ is either one of these documents or a listed device
// preference, so new reader data cannot slip past the log.
import "fake-indexeddb/auto";
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Op } from "../src/core/types";

const mem = new Map<string, string>();
beforeAll(() => {
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: k => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, String(v)), removeItem: k => void mem.delete(k),
    clear: () => mem.clear(), key: i => [...mem.keys()][i] ?? null, get length() { return mem.size; },
  } as Storage;
});
const docs = () => import("../src/core/docs");
const ops = () => import("../src/core/ops");
const op = (id: string, t: number, key: string, eid: string, val: unknown): Op => ({ id: `dother.${id}`, dev: "dother", t, k: "doc", v: { key, id: eid, val } });

describe("documents in the op log", () => {
  it("the newest op per entry wins and null removes the entry", async () => {
    const { foldDocs, docOf } = await docs();
    const f = foldDocs([op("1", 10, "review", "a", { due: 1 }), op("2", 20, "review", "a", { due: 2 }), op("3", 15, "review", "b", { due: 3 }), op("4", 30, "review", "b", null), op("5", 5, "nope", "x", 1)]);
    expect(docOf("review", f.get("review"))).toEqual({ a: { due: 2 } });
    expect(f.has("nope" as never)).toBe(false);
  });
  it("shelves split into names plus one entry per book, and join back", async () => {
    const { DOCS, changed } = await docs();
    const s = { names: ["Stoics", "Later"], map: { b1: ["Stoics"], b2: ["Later"] } };
    expect(DOCS.shelves.join(DOCS.shelves.split(s))).toEqual(s);
    expect(changed("shelves", s, { ...s, map: { ...s.map, b2: [] } })).toEqual({ b2: [] });
  });
  it("migrates a document that exists only as a local copy, then follows the log", async () => {
    const { startDocs, readDoc, onDoc } = await docs(), { allOps, mergeOps } = await ops();
    mem.set("vic:review:v1", JSON.stringify({ c1: { due: 1 }, c2: { due: 2 } }));
    mem.set("vic:domains:v1", JSON.stringify(["Wisdom", "Physics"]));
    await startDocs();
    const logged = (await allOps()).filter(o => o.k === "doc");
    expect(logged.map(o => `${o.v.key}/${o.v.id}`).sort()).toEqual(["domains/", "review/c1", "review/c2"]);
    // another device reviews c2 and adds c3; this one hears it and rewrites its copy
    const heard: string[] = []; const off = onDoc(k => heard.push(k));
    await mergeOps([op("9", Date.now() + 1000, "review", "c2", { due: 22 }), op("10", Date.now() + 1000, "review", "c3", { due: 3 })]);
    off();
    expect(readDoc("review")).toEqual({ c1: { due: 1 }, c2: { due: 22 }, c3: { due: 3 } });
    expect(heard).toContain("review");
  });
  it("a screen holding a copy from before a sync writes only its own change", async () => {
    const { saveDoc, readDoc } = await docs(), { mergeOps } = await ops();
    const stale = readDoc("review") as Record<string, { due: number }>; // what the Wiser page holds
    await mergeOps([op("11", Date.now() + 2000, "review", "c1", { due: 111 })]); // c1 reviewed elsewhere
    await saveDoc("review", { ...stale, c3: { due: 33 } }, stale); // this page reviews c3
    expect(readDoc("review")).toEqual({ c1: { due: 111 }, c2: { due: 22 }, c3: { due: 33 } });
  });
  it("start reads only what is filed under no book: documents stay loose when the log is packed", async () => {
    const { unfiledOps, mergeOps, compact, allOps } = await ops();
    const marks: Op[] = Array.from({ length: 600 }, (_, i) => ({ id: `dpack.${i}`, dev: "dpack", t: 1000 + i, k: "mark", v: { id: `m${i}`, book: "bookpack", set: { color: "yellow" } } }));
    await mergeOps([...marks, op("20", Date.now() + 3000, "review", "c9", { due: 9 })]);
    await compact(100);
    const loose = await unfiledOps();
    expect(loose.some(o => o.k === "mark")).toBe(false); // the 600 marks went into the book's segments
    expect(loose.some(o => o.k === "doc" && o.v.id === "c9")).toBe(true);
    expect((await allOps()).filter(o => o.k === "doc").length).toBe(loose.filter(o => o.k === "doc").length); // no document was packed away
  });
  it("what is saved is in the log, so it syncs and is in the backup", async () => {
    const { saveDoc } = await docs(), { allOps } = await ops();
    await saveDoc("shelves", { names: ["Stoics"], map: { b1: ["Stoics"] } }, { names: [], map: {} });
    const mine = (await allOps()).filter(o => o.k === "doc" && o.v.key === "shelves").map(o => [o.v.id, o.v.val]);
    expect(mine).toEqual(expect.arrayContaining([["~names", ["Stoics"]], ["b1", ["Stoics"]]]));
  });
});

describe("every stored key is classified", () => {
  it("each localStorage key in src/ is a document or a listed device preference", async () => {
    const { DOCS, DEVICE_KEYS } = await docs();
    const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : []; });
    const known = [...Object.values(DOCS).map(c => c.mirror), ...DEVICE_KEYS];
    const isKnown = (k: string) => known.some(p => k === p || (p.endsWith(":") && k.startsWith(p)) || k.startsWith(p + ":"));
    const found = new Set<string>();
    for (const f of walk(join(__dirname, "../src"))) for (const m of readFileSync(f, "utf8").matchAll(/["`](vic:[a-zA-Z0-9:._-]+)/g)) found.add(m[1]);
    const loose = [...found].filter(k => !isKnown(k));
    expect(loose).toEqual([]);
  });
});
