import { describe, it, expect, vi, beforeAll } from "vitest";

// The phone app: its WebView has no speech engine, so Listen is silent until the Studio voice is on the device.
// A download cut off before it finished (the app killed, the connection lost) must carry on when Listen is pressed.
const tts = vi.hoisted(() => ({ status: "paused", starts: 0, metered: false }));
vi.mock("../src/workers/rpc", () => ({ client: () => ({ call: async () => ({}) }) }));
vi.mock("../src/models/client", () => ({ progressOf: () => undefined, startModel: async () => {}, isWanted: () => false, onProgress: () => () => {}, checkModels: async () => {}, metered: () => tts.metered, pauseModel: async () => {}, retrying: () => false }));
vi.mock("../src/models/native-tts", () => ({
  isNativeTts: () => true, initNativeTts: async () => {}, nativeTtsProgress: () => ({ status: tts.status, got: 40_000_000, total: 107_403_896 }), onNativeTts: () => () => {},
  startNativeTts: async () => { tts.starts++; }, warmNativeTts: async () => {}, speakNativeTts: async () => ({ pcm: new Float32Array(), sampleRate: 1 }),
  pauseNativeTts: async () => {}, getStudioVoice: () => "F5", setStudioVoice: () => {}, supportsNativeLang: () => true,
}));
vi.mock("../src/ui/state", () => ({ toast: () => {} }));

class FText { nodeType = 3; parentElement: FEl | null = null; constructor(public data: string) {} }
class FEl {
  nodeType = 1; dataset: Record<string, string> = {}; parentElement: FEl | null = null; kids: (FEl | FText)[] = [];
  constructor(public tagName: string, b?: number) { if (b !== undefined) this.dataset.b = String(b); }
  add(...k: (FEl | FText)[]) { for (const x of k) { x.parentElement = this; this.kids.push(x); } return this; }
  getBoundingClientRect() { return { top: 100, bottom: 120, left: 20, right: 300 }; }
  closest(sel: string): FEl | null {
    for (let e: FEl | null = this; e; e = e.parentElement) if (sel.split(",").some(s => s.trim() === "[data-b]" && e!.dataset.b !== undefined)) return e;
    return null;
  }
  all(): (FEl | FText)[] { return this.kids.flatMap(k => (k instanceof FEl ? [k, ...k.all()] : [k])); }
  querySelectorAll(sel: string) { return this.all().filter((k): k is FEl => k instanceof FEl && k.dataset.b !== undefined && sel === "[data-b]"); }
}

let player: typeof import("../src/ui/player");
beforeAll(async () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  vi.stubGlobal("NodeFilter", { SHOW_TEXT: 4, SHOW_ELEMENT: 1 });
  vi.stubGlobal("window", { setTimeout, clearTimeout, setInterval, clearInterval, scrollY: 0, addEventListener() {} });
  vi.stubGlobal("CSS", {});
  vi.stubGlobal("innerHeight", 800); vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("document", {
    documentElement: {},
    addEventListener() {},
    querySelector: () => null,
    createRange: () => ({ setStart() {}, setEnd() {}, getBoundingClientRect: () => ({ top: 100, bottom: 120, left: 20, right: 300 }) }),
    createTreeWalker(r: FEl, what: number) { const xs = r.all().filter(k => k instanceof FText || (what & 1) === 1); let n = 0; return { nextNode: () => xs[n++] ?? null }; },
  });
  player = await import("../src/ui/player");
});

const book = () => new FEl("ARTICLE").add(new FEl("P", 0).add(new FText("The first sentence of the book. And the second one.")));
const meta = { bookId: "b", section: 0, title: "T", author: "", chapter: "", lang: "en" };

describe("Listen on the phone", () => {
  it("carries on a Studio voice download that was cut off, since there is no other voice to read with", async () => {
    tts.status = "paused"; tts.starts = 0; tts.metered = false;
    await player.start(book() as unknown as HTMLElement, 0, meta, null);
    await new Promise(r => setTimeout(r, 0));
    expect(tts.starts).toBe(1);
    player.stop();
  });

  it("asks for the voice once per Listen, so a paused or failing download is not restarted at every sentence", async () => {
    // the desktop apps have a device voice, which reads while the Studio voice downloads
    vi.stubGlobal("SpeechSynthesisUtterance", class { onend?: () => void; constructor(public text: string) {} });
    let spoken = 0;
    vi.stubGlobal("speechSynthesis", { getVoices: () => [], cancel() {}, speak(u: { onend?: () => void }) { spoken++; setTimeout(() => u.onend?.(), 0); } });
    tts.status = "error"; tts.starts = 0; tts.metered = false;
    const el = new FEl("ARTICLE").add(...["The first line is here.", "The second line is here.", "The third line is here.", "The fourth line is here."].map((x, b) => new FEl("P", b).add(new FText(x))));
    await player.start(el as unknown as HTMLElement, 0, meta, null);
    await new Promise(r => setTimeout(r, 1500));
    expect(spoken).toBeGreaterThanOrEqual(3);
    expect(tts.starts).toBe(1);
    player.stop();
    vi.stubGlobal("speechSynthesis", undefined);
  });

  it("goes on to the next chapter when the reader left during the last sentence of this one", async () => {
    vi.stubGlobal("SpeechSynthesisUtterance", class { onend?: () => void; constructor(public text: string) {} });
    vi.stubGlobal("speechSynthesis", { getVoices: () => [], cancel() {}, speak(u: { onend?: () => void }) { setTimeout(() => u.onend?.(), 0); } });
    tts.status = "error"; let turned = 0;
    // the page that would turn is gone: its handler does nothing any more
    await player.start(new FEl("ARTICLE").add(new FEl("P", 0).add(new FText("The last line is here."))) as unknown as HTMLElement, 0, meta, () => { turned++; });
    await vi.waitFor(() => expect(turned).toBe(1), 3000);
    const next = vi.fn(); player.setSectionEnd(next);
    expect(next).toHaveBeenCalledTimes(1);
    player.stop(); vi.stubGlobal("speechSynthesis", undefined);
  });

  it("leaves it for the Download button on mobile data", async () => {
    tts.status = "paused"; tts.starts = 0; tts.metered = true;
    await player.start(book() as unknown as HTMLElement, 0, meta, null);
    await new Promise(r => setTimeout(r, 0));
    expect(tts.starts).toBe(0);
    player.stop();
  });
});
