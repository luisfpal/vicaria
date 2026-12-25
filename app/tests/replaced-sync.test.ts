// A copy that gives way to a fuller one, seen from a paired device. Up to 1.3.1 the removal of the old copy counted for the
// fresh one: the other device threw it away, and an episode was gone from the shelf after its transcript was written.
import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
import { buildArticleEpub } from "../src/core/article";
import { importBytes, listBooks } from "../src/core/library";
import { supersede } from "../src/core/same-source";
import { recordAdded, shelfPlan, shelfStates, trashBook } from "../src/core/shelf";
import { allOps } from "../src/core/ops";
import { idbStore } from "../src/sync/idb-store";
import type { Op } from "../src/core/types";

let n = 0;
const page = (body: string) => buildArticleEpub({ title: "On stars", author: "Ada", lang: "en", kind: "article", sourceUrl: `https://site.example/${n}`, bodyHtml: `<p>${body}</p>`, wordCount: 100 });

it("the fresh copy stays wanted everywhere, and the old one is not fetched back", async () => {
  n++; const oldFile = page("one two three"), old = await importBytes(oldFile), fresh = await importBytes(page("one two three four"));
  await recordAdded(old, false); await recordAdded(fresh, false); await supersede(old, fresh);
  const ops = await allOps();
  expect(shelfStates(ops).get(fresh.id)?.state).toBe("shelf");
  expect(shelfPlan(shelfStates(ops), new Set([fresh.id]), new Set([old.id]))).toEqual({ remove: [], restore: [] });
  // a device of 1.3.1 reads the old id as the fresh copy: the last word about it must be "shelf"
  expect(ops.filter(o => o.k === "shelf").at(-1)!.v).toEqual({ book: fresh.id, state: "shelf" });
  const { put } = await import("../src/core/idb"); await put("kv", [], "trash"); // a third device never had the old copy
  const store = await idbStore("lib", async () => {});
  expect(await store.wants([{ sha: old.sha256, size: oldFile.length }])).toEqual([]);
  await trashBook(fresh); expect(shelfStates(await allOps()).get(fresh.id)?.state).toBe("trash"); // removed by hand, it is removed
  expect((await listBooks()).map(b => b.id)).toEqual([]);
});

it("a copy whose fuller one was removed is not fetched back, and joining the two a second time says nothing", async () => {
  n++; const oldFile = page("five six seven"), old = await importBytes(oldFile), fresh = await importBytes(page("five six seven eight"));
  await recordAdded(old, false); await recordAdded(fresh, false); await supersede(old, fresh); await trashBook(fresh);
  const { put } = await import("../src/core/idb"); await put("kv", [], "trash"); // a third device never had either
  const store = await idbStore("lib", async () => {});
  expect(await store.wants([{ sha: old.sha256, size: oldFile.length }])).toEqual([]);
  // that device receives the old file all the same, from one of 1.3.1: the removal stands
  const said = (await allOps()).filter(o => o.k === "shelf").length;
  await supersede(await importBytes(oldFile), fresh);
  expect((await allOps()).filter(o => o.k === "shelf").length).toBe(said); expect(shelfStates(await allOps()).get(fresh.id)?.state).toBe("trash");
});

it("what a device of 1.3.1 wrote no longer throws the fresh copy away, and brings it back from the trash", () => {
  const op = (i: number, t: number, k: Op["k"], v: Op["v"]): Op => ({ id: `dab.${i}`, dev: "dab", t, k, v }), old = "a".repeat(16), fresh = "b".repeat(16);
  const log = [op(1, 1000, "shelf", { book: fresh, state: "shelf" }), op(2, 2000, "alias", { old, book: fresh }), op(3, 2400, "shelf", { book: old, state: "trash" })];
  expect(shelfPlan(shelfStates(log), new Set(), new Set([fresh]))).toEqual({ remove: [], restore: [fresh] });
  // the fresh copy was removed elsewhere before this device, which has the old one, ever saw it
  const after = shelfStates([...log, op(5, 9e6, "shelf", { book: fresh, state: "trash" })]), now = (id: string) => id === old ? fresh : id;
  expect(shelfPlan(after, new Set([old]), new Set(), now)).toEqual({ remove: [old], restore: [] });
  expect(shelfPlan(shelfStates(log), new Set([old]), new Set(), now)).toEqual({ remove: [], restore: [] }); // only waiting for it: the old one stays
  // removed by hand later: 1.3.1 names the item by its old id
  expect(shelfStates([...log, op(4, 9e6, "shelf", { book: old, state: "trash" })]).get(fresh)?.state).toBe("trash");
});
