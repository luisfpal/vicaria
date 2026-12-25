// A shelf holds any items, an item stands on any number of shelves, and a chat with one shelf knows nothing else.
import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { dropShelf, putShelf } from "../src/core/shelves";
import { LIBRARY_SCOPE, loadModelThreads, newModelThread, renameShelf, saveModelThread } from "../src/ai/model-chats";

const S = { names: ["Physics", "Luck"], map: { a: ["Physics", "Luck"], b: ["Physics"], c: [] as string[] } };
describe("making a shelf", () => {
  it("adds one beside the others: an item keeps the shelves it was on", () => {
    expect(putShelf(S, null, "Work", new Set(["a", "d"]))).toEqual({ names: ["Physics", "Luck", "Work"], map: { a: ["Physics", "Luck", "Work"], b: ["Physics"], c: [], d: ["Work"] } });
  });
  it("renames in place, with exactly the items that are checked", () => {
    expect(putShelf(S, "Physics", "Nature", new Set(["b", "c"]))).toEqual({ names: ["Nature", "Luck"], map: { a: ["Luck"], b: ["Nature"], c: ["Nature"] } });
  });
  it("takes a shelf away and nothing else", () => {
    expect(dropShelf(S, "Physics")).toEqual({ names: ["Luck"], map: { a: ["Luck"], b: [], c: [] } });
    expect(S.map.a).toEqual(["Physics", "Luck"]); // undo gives this back
  });
});
describe("talking with one shelf", () => {
  it("keeps its shelf in the saved conversation, and follows a new name", async () => {
    await saveModelThread(LIBRARY_SCOPE, newModelThread("On luck", "Luck")); await saveModelThread(LIBRARY_SCOPE, newModelThread("On all"));
    await renameShelf("Luck", "Fortune");
    expect((await loadModelThreads(LIBRARY_SCOPE)).map(t => [t.title, t.shelf]).sort()).toEqual([["On all", undefined], ["On luck", "Fortune"]]);
  });
  it("tells the AI that the rest of the library was not searched", async () => {
    vi.resetModules(); const sent: string[] = [];
    vi.doMock("../src/ai/providers", async o => ({ ...await o<object>(), stream: async (_r: unknown, _k: unknown, m: { content: string }[]) => { sent.push(m[0].content); return { text: '{"kind":"find","queries":["luck"],"items":[]}' }; } }));
    const { askLibrary } = await import("../src/ai/ties");
    const ask = (shelf?: string) => askLibrary({} as never, "k", { books: [{ id: "a", title: "On Labour", author: "" }], passages: [], models: [], shelf, search: async () => [] }, [], "Is it luck?", "en");
    await ask("Luck"); expect(sent.at(-1)).toContain('one shelf of their library, "Luck"'); expect(sent.at(-1)).toContain("no passage for this question on this shelf"); expect(sent.at(-1)).not.toContain("everything they have saved");
    await ask(); expect(sent.at(-1)).toContain("everything they have saved"); expect(sent.at(-1)).not.toContain("shelf");
  });
});
