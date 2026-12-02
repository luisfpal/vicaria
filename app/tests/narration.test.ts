import { describe, it, expect, vi, beforeAll } from "vitest";

// A tiny stand-in for the DOM: just what utterances() touches, so the test runs in plain Node.
class FText { parentElement: FEl | null = null; constructor(public data: string) {} }
class FEl {
  dataset: Record<string, string> = {}; parentElement: FEl | null = null; kids: (FEl | FText)[] = [];
  constructor(public tagName: string, public cls = "", b?: number) { if (b !== undefined) this.dataset.b = String(b); }
  add(...k: (FEl | FText)[]) { for (const x of k) { x.parentElement = this; this.kids.push(x); } return this; }
  closest(sel: string): FEl | null {
    const ok = (e: FEl) => sel.split(",").some(raw => {
      const p = raw.trim();
      if (p === "[data-b]") return e.dataset.b !== undefined;
      const [tag, cls] = p.split(".");
      return (tag ? e.tagName.toLowerCase() === tag : true) && (cls ? e.cls.split(" ").includes(cls) : true);
    });
    for (let e: FEl | null = this; e; e = e.parentElement) if (ok(e)) return e;
    return null;
  }
  all(): (FEl | FText)[] { return this.kids.flatMap(k => (k instanceof FEl ? [k, ...k.all()] : [k])); }
  querySelectorAll(sel: string) { return this.all().filter((k): k is FEl => k instanceof FEl && k.dataset.b !== undefined && sel === "[data-b]"); }
}
const p = (b: number, ...k: (FEl | FText)[]) => new FEl("P", "", b).add(...k);
const root = (...k: FEl[]) => new FEl("ARTICLE").add(...k);

let player: typeof import("../src/ui/player");
beforeAll(async () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  vi.stubGlobal("NodeFilter", { SHOW_TEXT: 4 });
  vi.stubGlobal("document", {
    documentElement: {},
    addEventListener() {},
    createTreeWalker(r: FEl) { const texts = r.all().filter((k): k is FText => k instanceof FText); let n = 0; return { nextNode: () => texts[n++] ?? null }; },
  });
  player = await import("../src/ui/player");
});
vi.mock("../src/workers/rpc", () => ({ client: () => ({ call: async () => ({}) }) }));
vi.mock("../src/models/client", () => ({ progressOf: () => undefined, startModel: async () => {}, isWanted: () => false, onProgress: () => () => {}, checkModels: async () => {} }));
vi.mock("../src/models/native-tts", () => ({
  isNativeTts: () => false, initNativeTts: async () => {}, nativeTtsProgress: () => ({ status: "none" }), onNativeTts: () => () => {},
  startNativeTts: async () => {}, warmNativeTts: async () => {}, speakNativeTts: async () => ({ pcm: new Float32Array(), sampleRate: 1 }),
  getStudioVoice: () => "x", setStudioVoice: () => {}, isStudioWanted: () => false,
}));
vi.mock("../src/ui/state", () => ({ toast: () => {} }));

describe("speechText", () => {
  it("drops note numbers and tidies spaces for the voice", () => {
    expect(player.speechText("It works well [1] in practice [20], really.")).toBe("It works well in practice, really.");
    expect(player.speechText("See [3, 4] and [5-7].")).toBe("See and.");
    expect(player.speechText("  Plain   prose \n here. ")).toBe("Plain prose here.");
    expect(player.speechText("An [aside] stays.")).toBe("An [aside] stays.");
  });
});

describe("utterances", () => {
  it("reads every block from the top, keeping exact on-screen ranges while the voice text is clean", () => {
    const t1 = "Start with the question [1] that bothers you. It is a good one.";
    const el = root(
      new FEl("H1", "", 0).add(new FText("How to Do Great Work")),
      p(1, new FText(t1)),
      p(2, new FText("Second paragraph here, with enough words to count.")),
    );
    const u = player.utterances(el as unknown as HTMLElement, 0, "en");
    expect(u[0].block).toBe(0);
    expect(u[0].heading).toBe(true);
    expect(u.map(x => x.block)).toEqual([...u.map(x => x.block)].sort((a, b) => a - b));
    const first = u.find(x => x.block === 1)!;
    expect(first.text).toContain("[1]");
    expect(first.speech).not.toContain("[1]");
    expect(first.speech.startsWith("Start with the question that bothers you.")).toBe(true);
    for (const x of u) expect(x.nodes[0].node.data.slice(x.start, x.end)).toBe(x.text);
    expect(u.some(x => x.block === 2)).toBe(true);
  });

  it("skips note-number links but still reads text around them", () => {
    const a = new FEl("A", "nref").add(new FText("12"));
    const el = root(p(0, new FText("Sentence with a note"), a, new FText(" in the middle of it all.")));
    const u = player.utterances(el as unknown as HTMLElement, 0, "en");
    expect(u.map(x => x.text).join("")).toBe("Sentence with a note in the middle of it all.");
  });

  it("reads the text on screen, which is the translated text while a translation is shown", () => {
    // the reader swaps a block's text for its translation in place, and passes the target language to the voice
    const el = root(p(0, new FText("Cómo hacer un gran trabajo.")), p(1, new FText("Empieza por una pregunta que te inquiete. Es una buena.")));
    const u = player.utterances(el as unknown as HTMLElement, 0, "es");
    expect(u.map(x => x.speech)).toEqual(["Cómo hacer un gran trabajo.", "Empieza por una pregunta que te inquiete.", "Es una buena."]);
  });

  it("can start from a later block", () => {
    const el = root(p(0, new FText("First block of text here.")), p(1, new FText("Second block of text here.")));
    expect(player.utterances(el as unknown as HTMLElement, 1, "en").map(x => x.block)).toEqual([1]);
  });
});

describe("startIndex", () => {
  const mk = (blocks: number[]) => blocks.map(block => ({ block, text: "x", speech: "x", nodes: [], start: 0, end: 1 }));
  it("starts at the very beginning when at the top or asked for block 0", () => {
    const full = mk([0, 0, 1, 2, 2, 3]);
    expect(player.startIndex(full, 3, 0)).toBe(0);
    expect(player.startIndex(full, 3, 39)).toBe(0);
    expect(player.startIndex(full, 0, 900)).toBe(0);
  });
  it("starts at the block on screen when scrolled down, and never at a random place when the block is missing", () => {
    const full = mk([0, 0, 1, 2, 2, 3]);
    expect(player.startIndex(full, 2, 500)).toBe(3);
    expect(player.startIndex(full, 99, 500)).toBe(0);
  });
});
