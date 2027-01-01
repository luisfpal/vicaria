import { describe, it, expect, vi, beforeAll } from "vitest";

// A tiny stand-in for the DOM: just what utterances() touches, so the test runs in plain Node.
class FText { nodeType = 3; parentElement: FEl | null = null; constructor(public data: string) {} }
class FEl {
  nodeType = 1; dataset: Record<string, string> = {}; attrs: Record<string, string> = {}; style: Record<string, string> = {}; parentElement: FEl | null = null; kids: (FEl | FText)[] = [];
  constructor(public tagName: string, public cls = "", b?: number) { if (b !== undefined) this.dataset.b = String(b); }
  add(...k: (FEl | FText)[]) { for (const x of k) { x.parentElement = this; this.kids.push(x); } return this; }
  get textContent(): string { return this.kids.map(k => (k instanceof FText ? k.data : k.textContent)).join(""); }
  closest(sel: string): FEl | null {
    const ok = (e: FEl) => sel.split(",").some(raw => {
      const p = raw.trim();
      if (p === "[data-b]") return e.dataset.b !== undefined;
      if (p === "[hidden]") return (e as unknown as { hidden?: boolean }).hidden === true;
      if (p.includes('role="doc-pagebreak"')) return e.attrs.role === "doc-pagebreak";
      if (p.includes('pagebreak')) return (e.attrs["epub:type"] ?? "").split(/\s+/).includes("pagebreak");
      const [tag, cls] = p.split(".");
      return (tag ? e.tagName.toLowerCase() === tag : true) && (cls ? e.cls.split(" ").includes(cls) : true);
    });
    for (let e: FEl | null = this; e; e = e.parentElement) if (ok(e)) return e;
    return null;
  }
  all(): (FEl | FText)[] { return this.kids.flatMap(k => (k instanceof FEl ? [k, ...k.all()] : [k])); }
  getAttribute(name: string) { return name === "data-say" ? this.dataset.say ?? null : this.attrs[name] ?? null; }
  querySelectorAll(sel: string) {
    if (sel === "[data-b]") return this.all().filter((k): k is FEl => k instanceof FEl && k.dataset.b !== undefined);
    if (sel === ".pdfpage") return this.all().filter((k): k is FEl => k instanceof FEl && k.cls.split(" ").includes("pdfpage"));
    return [];
  }
  querySelector(sel: string) {
    for (const part of sel.split(",")) {
      const hit = this.querySelectorAll(part.trim())[0];
      if (hit) return hit;
    }
    return null;
  }
}
const p = (b: number, ...k: (FEl | FText)[]) => new FEl("P", "", b).add(...k);
const root = (...k: FEl[]) => new FEl("ARTICLE").add(...k);

let player: typeof import("../src/ui/player");
beforeAll(async () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  vi.stubGlobal("NodeFilter", { SHOW_TEXT: 4, SHOW_ELEMENT: 1 });
  vi.stubGlobal("document", {
    documentElement: {},
    addEventListener() {},
    createTreeWalker(r: FEl, what: number) { const xs = r.all().filter(k => k instanceof FText || (what & 1) === 1); let n = 0; return { nextNode: () => xs[n++] ?? null }; },
  });
  player = await import("../src/ui/player");
});
vi.mock("../src/workers/rpc", () => ({ client: () => ({ call: async () => ({}) }) }));
vi.mock("../src/models/client", () => ({ progressOf: () => undefined, startModel: async () => {}, isWanted: () => false, onProgress: () => () => {}, checkModels: async () => {} }));
vi.mock("../src/models/native-tts", () => ({
  isNativeTts: () => false, initNativeTts: async () => {}, nativeTtsProgress: () => ({ status: "none" }), onNativeTts: () => () => {},
  startNativeTts: async () => {}, warmNativeTts: async () => {}, speakNativeTts: async () => ({ pcm: new Float32Array(), sampleRate: 1 }),
  getStudioVoice: () => "x", setStudioVoice: () => {},
}));
vi.mock("../src/ui/state", () => ({ toast: () => {} }));

describe("speechText", () => {
  it("drops note numbers and tidies spaces for the voice", () => {
    expect(player.speechText("It works well [1] in practice [20], really.")).toBe("It works well in practice, really.");
    expect(player.speechText("See [3, 4] and [5-7].")).toBe("See and.");
    expect(player.speechText("  Plain   prose \n here. ")).toBe("Plain prose here.");
    expect(player.speechText("An [aside] stays.")).toBe("An [aside] stays.");
    expect(player.speechText("▪ ▪ ▪  Gumirov Brothers · The Deslop System")).toBe("Gumirov Brothers · The Deslop System");
  });
});

describe("utterances", () => {
  it("says a formula in its words, and marks it on the screen as it is drawn", () => {
    const math = new FEl("math").add(new FText("p"), new FText("(x."), new FText(" Y)")); math.dataset.say = "p of x given Y";
    const u = player.utterances(root(p(0, new FText("Here "), math, new FText(" is small. The rest follows from it."))) as unknown as HTMLElement, 0, "en");
    expect(u.map(x => x.speech)).toEqual(["Here p of x given Y is small.", "The rest follows from it."]); expect(u[0].text.trim()).toBe("Here p(x. Y) is small.");
  });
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

  it("never reads a saved post's video link aloud", () => {
    const a = new FEl("A", "").add(new FText("▶ Video · 2:30"));
    const el = root(p(0, new FText("Slow motion views of the liftoff from the pad.")), p(1, a), p(2, new FText("And the tower, from the ground.")));
    const u = player.utterances(el as unknown as HTMLElement, 0, "en");
    expect(u.map(x => x.speech).join(" ")).not.toMatch(/Video|2:30/);
    expect(u.map(x => x.block)).toEqual([0, 2]);
  });

  it("breaks the line at a <br> and around a nested block, so words and sentences are not glued together", () => {
    const sub = new FEl("H4", "").add(new FText("Discipline"));
    const el = root(p(0, new FText("about what they really like."), new FEl("BR"), new FText("The test is simple."), sub, new FText("With success comes a new problem.")));
    const u = player.utterances(el as unknown as HTMLElement, 0, "en");
    expect(u.map(x => x.speech)).toEqual(["about what they really like.", "The test is simple.", "Discipline", "With success comes a new problem."]);
    // the on-screen ranges still point at the right text nodes
    for (const x of u) { const node = x.nodes.filter(k => k.at <= x.start).pop()!; expect(node.node.data.slice(x.start - node.at, x.end - node.at).trim()).toBe(x.text.trim()); }
  });

  it("keeps a sentence whole across a hard line break, and gives a glued sentence its space", () => {
    const el = root(p(0, new FText("Difficult decisions are common in creating compensation arrangements"), new FEl("BR"), new FText("in the sales function. They balance it without pandering.The audience judges.")));
    expect(player.utterances(el as unknown as HTMLElement, 0, "en").map(x => x.speech)).toEqual([
      "Difficult decisions are common in creating compensation arrangements in the sales function.",
      "They balance it without pandering. The audience judges.",
    ]);
    expect(player.speechText("Use e.g.The test and the U.S.Army.")).toBe("Use e.g.The test and the U.S.Army.");
  });

  it("opens an essay like an audiobook: the title, then By and the author", () => {
    const el = root(new FEl("H1", "", 0).add(new FText("Politics and the English Language")), p(1, new FEl("EM").add(new FText("George Orwell"))), p(2, new FText("Most people who bother with the matter at all would admit it.")));
    const u = player.utterances(el as unknown as HTMLElement, 0, "en", "George Orwell");
    expect(u.map(x => x.speech)).toEqual(["Politics and the English Language", "By George Orwell.", "Most people who bother with the matter at all would admit it."]);
    expect(u[1].heading).toBe(true);
    expect(player.utterances(el as unknown as HTMLElement, 0, "es", "George Orwell")[1].speech).toBe("Por George Orwell.");
    // a line that only happens to be the name, later in the text, is read as it is
    const later = root(p(0, new FText("A first paragraph that opens the essay and runs on.")), p(1, new FText("George Orwell")));
    expect(player.utterances(later as unknown as HTMLElement, 0, "en", "George Orwell").map(x => x.speech)).toEqual(["A first paragraph that opens the essay and runs on.", "George Orwell"]);
  });

  it("reads a paper's text, not the labels of its charts, and goes on where a page cut the sentence", () => {
    const label = p(2, new FText("85.3")); label.dataset.aside = "";
    const el = Object.assign(root(p(1, new FText("It is trained on images. To this")), label, p(3, new FText("end, we present a study. It is")), p(4, new FText("Large.")), p(5, new FText("apples"))), { querySelector: () => ({}) });
    const u = player.utterances(el as unknown as HTMLElement, 0, "en");
    expect(u.map(x => x.speech)).toEqual(["It is trained on images.", "To this", "end, we present a study.", "It is", "Large.", "apples"]);
    expect(u.map(x => !!x.runs)).toEqual([false, true, false, false, false, false]);
    // a list in a book has lines like these too, and keeps its pauses
    expect(player.utterances(root(p(1, new FText("pears")), p(2, new FText("apples"))) as unknown as HTMLElement, 0, "en").some(x => x.runs)).toBe(false);
  });
  it("skips a footnote's hidden text, which the screen does not show", () => {
    const note = new FEl("ASIDE", "").add(p(1, new FText("For instance, tutoring systems tried this.")));
    (note as unknown as { hidden: boolean }).hidden = true;
    const u = player.utterances(root(p(0, new FText("Learning systems could offer feedback.")), note) as unknown as HTMLElement, 0, "en");
    expect(u.map(x => x.speech)).toEqual(["Learning systems could offer feedback."]);
  });

  it("does not cut a sentence at a note number glued to its period", () => {
    const t = "Nobody calls you about it.[2] Faced with the idea, executives wonder.";
    const u = player.utterances(root(p(0, new FText(t))) as unknown as HTMLElement, 0, "en");
    expect(u.map(x => x.speech)).toEqual(["Nobody calls you about it.", "Faced with the idea, executives wonder."]);
    expect(u.map(x => t.slice(x.start, x.end).trim())).toEqual(["Nobody calls you about it.[2]", "Faced with the idea, executives wonder."]);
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

  it("skips runtime PDF running headers, footers, and page counters even without data-aside", () => {
    const box = (b: number, top: string, text: string) => {
      const el = new FEl("SPAN", "pdfline", b).add(new FText(text));
      el.style = { top, height: "2%" };
      return el;
    };
    const pg1 = new FEl("DIV", "pdfpage").add(
      box(0, "3%", "Gumirov Brothers   Research Report"),
      box(1, "24%", "First page body sentence about building crisp systems."),
      box(2, "95%", "▪ ▪ ▪  Gumirov Brothers · The Deslop System   01 / 15"),
    );
    const pg2 = new FEl("DIV", "pdfpage").add(
      box(3, "3.2%", "Gumirov Brothers   Research Report"),
      box(4, "24%", "Second page body sentence continuing the argument."),
      box(5, "95.1%", "▪ ▪ ▪  Gumirov Brothers · The Deslop System   02 / 15"),
    );
    const el = root(pg1, pg2);
    const u = player.utterances(el as unknown as HTMLElement, 0, "en");
    expect(u.map(x => x.speech)).toEqual([
      "First page body sentence about building crisp systems.",
      "Second page body sentence continuing the argument.",
    ]);
  });

  it("skips EPUB header/footer chrome, page breaks, and standalone page numbers", () => {
    const hdr = new FEl("HEADER").add(p(0, new FText("Running Chapter Title")));
    const pb = new FEl("SPAN", "", 2).add(new FText("42"));
    pb.attrs.role = "doc-pagebreak";
    const ftr = new FEl("FOOTER").add(p(4, new FText("Copyright 2026")));
    const el = root(
      hdr,
      p(1, new FText("Real prose starts here cleanly.")),
      pb,
      p(3, new FText("Page 2 of 15")),
      p(5, new FText("▪ ▪ ▪")),
      p(6, new FText("Real prose continues without interruption.")),
      ftr,
    );
    const u = player.utterances(el as unknown as HTMLElement, 0, "en");
    expect(u.map(x => x.speech)).toEqual([
      "Real prose starts here cleanly.",
      "Real prose continues without interruption.",
    ]);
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

describe("resolveResumeIndex", () => {
  const mk = (n: number) => Array.from({ length: n }, (_, k) => ({ block: k, text: "A short sentence of prose here." }));
  const at = (block: number, sentence = block) => ({ bookId: "b1", section: 0, block, sentence, snippet: "", updatedAt: 1 });
  it("goes on from the very sentence where it was left, also from the top of the page", () => {
    expect(player.resolveResumeIndex(mk(40), 0, 0, at(22), 0)).toBe(22);
    expect(player.resolveResumeIndex(mk(40), 20, 900, at(22), 0)).toBe(22);
  });
  it("falls back to saved block when sentence indexing shifted (e.g. after translation)", () => {
    const full = [0, 0, 1, 2, 5, 5, 10, 10, 15].map(block => ({ block, text: "Oración traducida de prueba con varias palabras." }));
    expect(player.resolveResumeIndex(full, 0, 0, at(10, 3), 0)).toBe(6);
  });
  it("honors scrolling far away to start somewhere else", () => expect(player.resolveResumeIndex(mk(40), 30, 1200, at(5), 0)).toBe(30));
  it("starts where the reader looks once the saved sentence is scrolled out of view, however close", () => {
    expect(player.resolveResumeIndex(mk(40), 18, 5600, at(11), 0, [17, 18])).toBe(18);
    expect(player.resolveResumeIndex(mk(40), 10, 2000, at(11), 0, [10, 13])).toBe(11);
  });
});
