// A video saved by an older version with translated words is put right once, when it is opened.
import { beforeEach, expect, it, vi } from "vitest";
const w = vi.hoisted(() => ({ calls: [] as string[], fresh: { lang: "en", watchOnly: false } as { lang?: string; watchOnly?: boolean } | Error, marks: [] as unknown[], toasts: [] as { action?: { run(): void } }[], went: [] as string[] }));
vi.mock("../src/core/article", async real => ({ ...(await real<object>()), fetchArticleEpub: async () => { w.calls.push("fetch"); if (w.fresh instanceof Error) throw w.fresh; return { title: "T", bytes: new Uint8Array([1]), filename: "t.epub", ...w.fresh }; } }));
vi.mock("../src/ai/youtube", () => ({ canWatchYouTubeWithGemini: () => false }));
vi.mock("../src/ui/platform", () => ({ isNative: () => false }));
vi.mock("../src/ui/importer", () => ({ persist: async () => {} }));
vi.mock("../src/core/read", () => ({ listBooks: async () => [] }));
vi.mock("../src/core/ops", () => ({ bookOps: async () => [] }));
vi.mock("../src/core/marks", () => ({ foldMarks: () => w.marks }));
vi.mock("../src/ui/state", () => ({ books: { call: async (what: string) => { w.calls.push(what); return { id: "new" }; } }, go: (to: string) => w.went.push(to), setLibrary: () => {}, toast: (_: string, o: { action?: { run(): void } }) => w.toasts.push(o) }));
const store = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
vi.stubGlobal("navigator", { onLine: true, language: "en-US" }); vi.stubGlobal("location", { pathname: "/book/old" });
const { healLanguage } = await import("../src/ui/video-import");
const video = { id: "old", title: "How the brain learns and why it forgets", language: "ar", sourceUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" };
beforeEach(() => { store.clear(); w.calls = []; w.fresh = { lang: "en" }; w.marks = []; w.toasts = []; w.went = []; });

it("takes the words in the spoken language in place of the translated ones", async () => {
  await healLanguage(video); expect(w.calls).toEqual(["fetch", "importFile"]); expect(w.went).toEqual(["/book/new"]);
});
it("asks for nothing when the words are in the title's language", async () => { await healLanguage({ ...video, language: "en-GB" }); expect(w.calls).toEqual([]); });
it("keeps the saved words when they are the spoken ones, and does not ask twice", async () => {
  w.fresh = { lang: "ar" }; await healLanguage(video); await healLanguage(video); expect(w.calls).toEqual(["fetch"]); expect(w.went).toEqual([]);
});
it("keeps the saved words when YouTube sends none, and asks again after a failed network", async () => {
  w.fresh = { watchOnly: true }; await healLanguage(video); expect(w.calls).toEqual(["fetch"]);
  store.clear(); w.fresh = new Error("offline"); await healLanguage(video); await healLanguage(video); expect(w.calls).toEqual(["fetch", "fetch", "fetch"]);
});
it("never moves marks unasked", async () => {
  w.marks = [{}]; await healLanguage(video); expect(w.calls).toEqual(["fetch"]); expect(w.toasts).toHaveLength(1);
  w.toasts[0].action!.run(); await new Promise(r => setTimeout(r, 5)); expect(w.calls).toContain("importFile");
});
