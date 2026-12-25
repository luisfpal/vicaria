// Ten videos shared in a minute from the browser, the app closed after each one: every one of them must be in the
// library. What was handed over is on disk first, goes on at the next opening, and leaves only when it is saved.
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const say = vi.fn(), go = vi.fn(), offered: (string | undefined)[] = [], lib: { id: string; sourceUrl: string; kind?: string }[] = [], front: string[] = [];
let fetching: (url: string) => Promise<File>, now = 0, most = 0;
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} }); vi.stubGlobal("location", { search: "", pathname: "/" }); vi.stubGlobal("addEventListener", () => {});
vi.mock("../src/ui/state", async real => {
  const state = await real<typeof import("../src/ui/state")>();
  return {
    ...state, toast: (x: string, o?: Parameters<typeof state.toast>[1]) => { say(x); offered.push(o?.action?.label); return state.toast(x, o); }, go, setLibrary: () => {}, library: { get: () => lib },
    books: { call: async (what: string, [id, name]: [ArrayBuffer | string, string]) => { if (what === "toFront") { front.push(id as string); return; } const book = { id: name, sourceUrl: name }; lib.push(book); return { book, twin: false }; } },
  };
});
vi.mock("../src/core/read", () => ({ listBooks: async () => lib }));
vi.mock("../src/ui/importer", () => ({ persist: async () => {} }));
vi.mock("../src/ui/native-incoming", () => ({ fetchShared: async (u: string) => { most = Math.max(most, ++now); try { return await fetching(u); } finally { now--; } } }));
const listeners = new Set<() => void>();
const doc = { visibilityState: "visible", documentElement: { lang: "" }, addEventListener: (_: string, f: () => void) => listeners.add(f), removeEventListener: (_: string, f: () => void) => listeners.delete(f) };
vi.stubGlobal("document", doc); vi.stubGlobal("window", globalThis);

const open = async () => { vi.resetModules(); return import("../src/ui/inbox"); }; // the app opened anew: nothing but the disk is left
const onDisk = async () => (await (await import("../src/core/idb")).get<{ url: string }[]>("kv", "inbox"))?.map(w => w.url) ?? [];
const shown = async () => (await import("../src/ui/state")).toasts.get().map(x => x.text);
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise(ok => setTimeout(ok, 1)); };
// the pauses before a retry, ended by hand
const pauses = () => {
  const real = setTimeout, waits: (() => void)[] = [], spy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((f: () => void, ms?: number) => ms === 15_000 ? (waits.push(f), 0) : real(f, ms)) as never);
  return { over: async () => { while (waits.length) { waits.pop()!(); await settle(); } }, end: () => spy.mockRestore() };
};
const video = (i: number) => `https://youtu.be/aaaaaaaaa${String(i).padStart(2, "0")}`;
const file = async (u: string) => new File(["x"], u);
beforeEach(async () => { lib.length = offered.length = front.length = 0; vi.clearAllMocks(); vi.restoreAllMocks(); now = most = 0; doc.visibilityState = "visible"; fetching = file; { const { route, toasts } = await import("../src/ui/state"); toasts.set([]); route.set("/"); } const { put } = await import("../src/core/idb"); await put("kv", [], "inbox"); });

describe("links shared to Vicaria", () => {
  it("are all saved when the app is closed a moment after each share", async () => {
    fetching = () => new Promise(() => {}); // a slow line: nothing is finished before the app is closed
    for (let i = 0; i < 10; i++) await (await open()).receive([video(i)]);
    await vi.waitFor(() => expect(now).toBe(1 + 2 + 8 * 3), 10_000); // each of those openings hangs on its fetches, as a closed app does
    expect(await onDisk()).toHaveLength(10);
    fetching = file;
    (await open()).again(); await settle();
    expect(lib.map(b => b.sourceUrl).sort()).toEqual(Array.from({ length: 10 }, (_, i) => video(i)));
    expect(await onDisk()).toEqual([]);
  });
  it("go three at a time, with one line of progress, and never move the screen", async () => {
    fetching = async u => { await new Promise(ok => setTimeout(ok, 2)); return file(u); };
    await (await open()).receive(Array.from({ length: 10 }, (_, i) => video(i))); await settle();
    expect(most).toBe(3);
    expect(lib).toHaveLength(10);
    expect(go).not.toHaveBeenCalled();
    expect(say).toHaveBeenLastCalledWith("10 links saved.");
  });
  it("opens a single one, and not when the reader has gone back to the browser", async () => {
    await (await open()).receive([video(1)]); await settle();
    expect(go).toHaveBeenCalledWith(`/book/${video(1)}`);
    go.mockClear(); doc.visibilityState = "hidden";
    await (await open()).receive([video(2)]); await settle();
    expect(lib).toHaveLength(2); expect(go).not.toHaveBeenCalled();
  });
  it("opens one we already have, though it is found before the app is in front", async () => {
    lib.push({ id: "old", sourceUrl: video(1) }); doc.visibilityState = "hidden";
    await (await open()).receive([video(1)]); await settle(); expect(go).not.toHaveBeenCalled();
    doc.visibilityState = "visible"; [...listeners].forEach(f => f()); await settle();
    expect(go).toHaveBeenCalledWith("/book/old");
  });
  it("refused in a burst is tried again by itself, and only the end is said", async () => {
    const wait = pauses(); let refused = 0;
    fetching = async u => { if (u === video(2) && refused++ < 2) throw new Error("HTTP 403"); return file(u); };
    await (await open()).receive([video(1), video(2), video(3)], { quiet: true }); await settle();
    expect(lib).toHaveLength(2); expect(say.mock.calls.flat().join(" ")).not.toMatch(/saved|waits/);
    await wait.over(); wait.end();
    expect(lib).toHaveLength(3); expect(await onDisk()).toEqual([]);
    expect(say.mock.calls.at(-1)![0]).toBe("3 links saved.");
  });
  it("end in one message, a line for each reason, and a button only where asking again can help", async () => {
    const wait = pauses(), inbox = await open(), { ArticleError } = await import("../src/core/article");
    const no: Record<string, unknown> = { "nytimes.com": "HTTP 403", "tiktok.com": new ArticleError("closed"), "amazon.com": new ArticleError("book"), "goodreads.com": new ArticleError("book"), "example.org": "HTTP 404", "nature.com": "HTTP 503", "archive.org": "File is too large." };
    let asked = 0;
    fetching = async u => { const e = no[new URL(u).hostname]; if (u.includes("nytimes")) asked++; if (e) throw e; return file(u); };
    await inbox.receive([video(1), ...Object.keys(no).map(h => `https://${h}/x`), video(2)], { quiet: true }); await settle();
    await wait.over(); wait.end();
    expect(say.mock.calls.flat().filter(x => /Could not|Not reached/.test(x))).toEqual([[
      "2 links saved.",
      "Not reached yet: nature.com. Vicaria tries again when you open it.",
      "Could not add tiktok.com, nytimes.com: Only a browser can open these pages.",
      "Could not add amazon.com, goodreads.com: The book itself is not on this page. Add its file (EPUB or PDF).",
      "Could not add example.org: There is no page at this address.",
      "Could not add archive.org: This is too large to save.",
    ].join("\n")]);
    expect(offered.at(-1)).toBeUndefined();
    expect(asked).toBe(3); expect(await onDisk()).toEqual(["https://nature.com/x"]); // refused is told; not answered waits
  });
  it("that do not answer again a moment later leave that message as it is, and the one that does, takes back its line", async () => {
    const wait = pauses(), inbox = await open(); doc.visibilityState = "hidden"; // shared from the browser
    fetching = async u => { if (u.includes("nytimes")) throw "HTTP 403"; if (u.includes("nature")) throw "HTTP 503"; return file(u); };
    await inbox.receive([video(1), "https://nytimes.com/x", "https://nature.com/x", video(2)], { quiet: true }); await settle(); await wait.over();
    expect(await onDisk()).toHaveLength(2); expect(await shown()).toEqual([]);
    doc.visibilityState = "visible"; for (const f of [...listeners]) f(); await settle();
    const no = "Could not add nytimes.com: Only a browser can open these pages.", all = `2 links saved.\nNot reached yet: nature.com. Vicaria tries again when you open it.\n${no}`;
    expect(await shown()).toEqual([all]);
    inbox.again(); await settle(); await wait.over(); expect(await shown()).toEqual([all]); // what opening the app does
    fetching = file; inbox.again(); await settle(); wait.end();
    expect(await shown()).toEqual([`3 links saved.\n${no}`]); expect(await onDisk()).toEqual([]);
  });
  it("say nothing over the page of a book: how far they are and what is lost is there on coming back", async () => {
    const inbox = await open(), { route } = await import("../src/ui/state"), arrive: (() => void)[] = [], wait = pauses();
    fetching = u => u.includes("nytimes") ? Promise.reject("HTTP 403") : new Promise(ok => arrive.push(() => ok(new File(["x"], u))));
    await inbox.receive([video(1), "https://nytimes.com/x", video(2)], { quiet: true }); await settle();
    expect(await shown()).toEqual(["Saving link 1 of 3…"]);
    route.set("/book/a"); await settle(); expect(await shown()).toEqual([]);
    arrive[0](); await settle(); expect(await shown()).toEqual([]);
    route.set("/"); await settle(); expect(await shown()).toEqual(["Saving link 2 of 3…"]);
    route.set("/book/a"); arrive[1](); await settle(); await wait.over(); wait.end(); expect(await shown()).toEqual([]); expect(await onDisk()).toEqual(["https://nytimes.com/x"]);
    route.set("/"); await settle(); expect(await shown()).toEqual(["2 links saved.\nCould not add nytimes.com: Only a browser can open these pages."]); expect(await onDisk()).toEqual([]);
  });
  it("show how far they are until the reader closes that line", async () => {
    const inbox = await open(), { dismiss, toasts } = await import("../src/ui/state"), arrive: (() => void)[] = [];
    fetching = u => new Promise(ok => arrive.push(() => ok(new File(["x"], u))));
    await inbox.receive([video(1), video(2), video(3)], { quiet: true }); await settle(); expect(await shown()).toHaveLength(1);
    dismiss(toasts.get()[0].id); arrive[0](); await settle(); expect(await shown()).toEqual([]);
    arrive[1](); arrive[2](); await settle(); expect(await shown()).toEqual(["3 links saved."]);
  });
  it("not reached three times over are said to be lost, with a way to ask again", async () => {
    fetching = async () => { throw "download failed: operation timed out"; };
    for (let i = 0; i < 3; i++) {
      const wait = pauses(), inbox = await open(); if (i) inbox.again(); else await inbox.receive([video(1)]);
      await settle(); await wait.over(); wait.end();
      expect(await onDisk()).toHaveLength(i < 2 ? 1 : 0);
    }
    expect(say.mock.calls.at(-1)![0]).toBe("Could not add youtu.be: The link could not be saved."); expect(offered.at(-1)).toBe("Try again");
  });
  it("wait for a better connection, and say why when there is nothing to read, once somebody is there to see it", async () => {
    fetching = async () => { throw new Error("error sending request"); };
    const inbox = await open();
    await inbox.receive([video(1)]); await settle();
    expect(await onDisk()).toEqual([video(1)]);
    fetching = file; inbox.again(); await settle();
    expect(lib).toHaveLength(1); expect(await onDisk()).toEqual([]);

    say.mockClear(); doc.visibilityState = "hidden";
    const again = await open(), { ArticleError } = await import("../src/core/article");
    fetching = async () => { throw new ArticleError("noText"); };
    await again.receive(["https://example.com/empty"]); await settle();
    expect(say.mock.calls.flat().join()).not.toContain("No readable text");
    expect(await onDisk()).toHaveLength(1);
    doc.visibilityState = "visible"; for (const f of [...listeners]) f(); await settle();
    expect(say.mock.calls.flat().join()).toContain("No readable text");
    expect(await onDisk()).toEqual([]);
  });
  it("shared from another app never move the screen, however few, unless Open was tapped on the card", async () => {
    const inbox = await open();
    await inbox.receive([video(1)], { quiet: true }); await settle();
    expect(lib).toHaveLength(1); expect(go).not.toHaveBeenCalled();
    await inbox.show(video(1)); expect(go).toHaveBeenCalledWith(`/book/${video(1)}`);
    go.mockClear();
    let arrive = () => {}; fetching = u => new Promise(ok => { arrive = () => ok(new File(["x"], u)); });
    await inbox.receive([video(2), video(3)], { quiet: true }); await inbox.show(video(3)); await settle();
    arrive(); await settle(); expect(go.mock.calls).toEqual([[`/book/${video(3)}`]]);
  });
  it("one line of progress names the site, never the raw address", async () => {
    fetching = () => new Promise(() => {});
    await (await open()).receive(["https://open.spotify.com/episode/0BGcaYvcDPkvBzFmkRI5uY?si=x"]); await settle();
    expect(say).toHaveBeenLastCalledWith("Saving from spotify.com…");
  });
  it("says how many of them were already here", async () => {
    lib.push({ id: "old", sourceUrl: video(1) });
    await (await open()).receive([video(1), video(2), video(3)]); await settle();
    expect(say).toHaveBeenLastCalledWith("2 saved. 1 you already had."); expect(lib).toHaveLength(3);
  });
  it("already here comes to the front, and an article or a post is read again; with no connection our copy stays", async () => {
    lib.push({ id: "a", sourceUrl: "https://site.example/a", kind: "article" }, { id: "v", sourceUrl: video(1), kind: "video" });
    const inbox = await open(), wait = pauses(), asked: string[] = []; fetching = async u => { asked.push(u); throw "HTTP 503"; };
    await inbox.receive(["https://site.example/a", video(1)], { quiet: true }); await settle(); wait.end();
    expect(front.sort()).toEqual(["a", "v"]); expect(asked).toEqual(["https://site.example/a"]);
    expect(await onDisk()).toEqual([]); expect((await shown()).join()).toBe("You already have these.");
  });
  it("shared twice is one", async () => {
    fetching = () => new Promise(() => {});
    const inbox = await open();
    await inbox.receive([video(1)]); await inbox.receive([video(1) + "?si=xyz"]);
    expect(await onDisk()).toEqual([video(1)]);
  });
});

it("Android writes a shared link down before anything else, forgets only what the page took, and stays out of the way", async () => {
  const { readFileSync } = await import("node:fs");
  const main = "../src-tauri/gen/android/app/src/main/", read = (f: string) => readFileSync(new URL(main + f, import.meta.url), "utf8");
  const kt = (f: string) => read(`java/io/github/luisfpal/vicaria/${f}.kt`);
  expect(kt("Incoming")).toMatch(/putString\(kind, waiting\(c, kind\)\.put\(text\)\.toString\(\)\)\.commit\(\)/);
  expect(kt("ShareActivity")).toMatch(/Incoming\.put\(this, "urls", link\)\s+MainActivity\.here\?\.work\(\)/);
  // what is shared goes to the card; the app itself only opens files
  const [app, card] = read("AndroidManifest.xml").split('android:name=".ShareActivity"');
  expect(app).not.toContain("action.SEND"); expect(card).toContain("action.SEND_MULTIPLE");
  // Tauri writes its file filters into the last activity of the file, the card, and Vicaria then stands twice in "Open with"
  expect(JSON.parse(readFileSync(new URL("../src-tauri/tauri.android.conf.json", import.meta.url), "utf8")).bundle.fileAssociations).toEqual([]);
});
