// The iPad and iPhone web app hands a link it cannot fetch to a paired phone or computer through the op log; the app
// that sees it saves it and clears it, once, even when two errands arrive together.
import "fake-indexeddb/auto";
import { describe, it, expect, beforeAll, vi } from "vitest";

const mem = new Map<string, string>();
beforeAll(() => {
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: k => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, String(v)), removeItem: k => void mem.delete(k),
    clear: () => mem.clear(), key: i => [...mem.keys()][i] ?? null, get length() { return mem.size; },
  } as Storage;
});
vi.mock("../src/ui/state", () => ({ toast: vi.fn() }));

describe("errands", () => {
  it("are not sent when no device is paired, so the web app can say what to do", async () => {
    const { sendErrand } = await import("../src/ui/errands");
    expect(await sendErrand("https://open.spotify.com/episode/abc")).toBe(false);
  });
  it("are written to the log when paired, saved by the app once each, and cleared", async () => {
    const { savePairing, newPairing } = await import("../src/sync/pairing");
    savePairing(newPairing());
    const { sendErrand, runErrands } = await import("../src/ui/errands");
    const docs = await import("../src/core/docs");
    expect(await sendErrand("https://open.spotify.com/episode/abc")).toBe(true);
    expect(await sendErrand("https://www.youtube.com/watch?v=UF8uR6Z6KLc")).toBe(true);
    expect(Object.keys(docs.readDoc("errands") as object)).toHaveLength(2);
    const { unfiledOps } = await import("../src/core/ops");
    expect((await unfiledOps()).filter(o => o.k === "doc" && o.v.key === "errands")).toHaveLength(2); // it syncs
    const saved: string[] = [];
    await Promise.all([runErrands(async u => { saved.push(u); return true; }), runErrands(async u => { saved.push(u); return true; })]);
    expect(saved.sort()).toEqual(["https://open.spotify.com/episode/abc", "https://www.youtube.com/watch?v=UF8uR6Z6KLc"]);
    expect(docs.readDoc("errands")).toEqual({});
  });
});
