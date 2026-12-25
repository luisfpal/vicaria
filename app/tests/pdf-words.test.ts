// The words of a paper as a person reads them. The text of a PDF is what the voice says, what search looks in and
// what Ask is given: in six papers of his field 1,421 words were cut in two ("represen- tation"), small capitals fell
// apart ("W ORTH"), and every label of a chart was read aloud in the middle of a sentence.
import { it, expect } from "vitest";
import { parsePdf, readPages } from "../src/core/pdf";
import { relocate, blockTexts } from "../src/core/reanchor";
import { findPlace } from "../src/core/keep-place";
import { pdfTextHtml } from "../src/ui/pdftext";
import { line, pdfOf, type Line } from "./pdf-of";

const lib = () => import("pdfjs-dist/legacy/build/pdf.mjs") as unknown as Promise<typeof import("pdfjs-dist")>;

const parse = async (pages: Line[][], outline?: [string, number][], name = "") => (await parsePdf(pdfOf(pages, outline), "ab".repeat(32), 1, name, await lib())).doc;
const para = (y: number, ...lines: string[]) => lines.map((t, i) => line(72, y - i * 12, [10, t]));
const filler = (y: number, who = "steward") => para(y, `The ${who} of the small estate kept a ledger of every account and read it`, "aloud to the household at the end of each week, so that nobody could say", "that a debt had been hidden from them or that a kindness had been forgotten.");

it("small capitals, a word in italics and the comma after it are read as they are printed", async () => {
  const d = await parse([[
    line(100, 700, [17, "A"], [13.8, "N "], [17, "I"], [13.8, "MAGE IS "], [17, "W"], [13.8, "ORTH "], [17, "16"], [13.8, "X"], [17, "16 W"], [13.8, "ORDS"]),
    ...filler(640),
    line(72, 560, [10, "We call it "], [10, "BERT", "F2"], [10, ", for "], [10, "B", "F2"], [10, "idirectional readers ("], [10, "e.g.", "F2"], [10, " this one)."]),
  ]]);
  expect(d.meta.title).toBe("AN IMAGE IS WORTH 16X16 WORDS");
  expect(d.sections[0].blocks.join("\n")).toContain("We call it BERT, for Bidirectional readers (e.g. this one).");
}, 30000);

it("a raised note number stays apart from the word before it", async () => {
  const d = await parse([[line(72, 700, [12, "Haotian Liu"], [8, "1", "F1", 5], [12, " and others"]), ...filler(640)]]);
  expect(d.sections[0].blocks[0]).toBe("Haotian Liu 1 and others");
}, 30000);

it("a word cut at the end of a line is whole again, and a hyphen of its own stays", async () => {
  const d = await parse([[
    ...para(700, "We introduce a language representa-", "tion for the vision-", "language task. A vision-language model is state-of-the-", "art when it is trained on data and is efficient, so it is data-", "efficient, and GPT-", "4 agrees with pre- and post-training, or with pre-", "and post-tests, from left-", "to-right."),
  ]]);
  expect(d.sections[0].blocks[0]).toBe("We introduce a language representation for the vision-language task. A vision-language model is state-of-the-art when it is trained on data and is efficient, so it is data-efficient, and GPT-4 agrees with pre- and post-training, or with pre- and post-tests, from left-to-right.");
}, 30000);

it("the page holds exactly the words of its text, so marks fall where they were made", async () => {
  const { pages } = await readPages(await lib(), pdfOf([[...para(700, "We introduce a language representa-", "tion & more."), line(72, 600, [10, "BERT", "F2"], [10, ", again."])]]));
  const { pageHtml } = await import("../src/core/pdf");
  const seen = blockTexts(0, pageHtml(pages[0], 0, 0)).map(b => b.text);
  expect(seen).toEqual(pages[0].blocks.map(b => b.text));
  expect(seen).toEqual(["We introduce a language representation & more.", "BERT, again."]);
}, 30000);

it("the title is found by the size of the text around it, however many authors stand below", async () => {
  const d = await parse([[
    line(90, 700, [14.3, "InternVL: Scaling up Vision Foundation Models"]),
    ...Array.from({ length: 12 }, (_, i) => line(80 + (i % 4) * 120, 660 - Math.floor(i / 4) * 40, [12, `Author ${"ABCDEFGHIJKL"[i]}`])),
    ...filler(480), ...filler(400),
  ]], [], "2312.14238.pdf");
  expect(d.meta.title).toBe("InternVL: Scaling up Vision Foundation Models");
}, 30000);

it("a chapter's name loses the point its number left behind", async () => {
  const d = await parse([filler(700), filler(700)], [[". Introduction", 0], [". Related Work", 1]]);
  expect(d.toc.map(t => t.title)).toEqual(["Introduction", "Related Work"]);
  expect(d.sections.map(s => s.title)).toEqual(["Introduction", "Related Work"]);
}, 30000);

it("the voice passes over what is on the page and is not its text", async () => {
  const page = (n: number, ...more: Line[]) => [line(72, 760, [9, "Published as a conference paper at ICLR 2021"]), ...filler(700, ["cook", "guard", "nurse"][n - 1]), ...more, ...filler(500, ["groom", "clerk", "maid"][n - 1]), line(300, 30, [10, String(n)])];
  const d = await parse([
    page(1, line(200, 600, [5, "VQAv2 GQA VizWiz"]), line(200, 580, [10, "85.3 1293.8"]), { x: 30, y: 200, runs: [[20, "arXiv:2310.03744v2 [cs.CV] 15 May 2024"]], up: true }),
    page(2), page(3),
  ]);
  const ps = [...d.sections[0].html.matchAll(/<p class="pl"[^>]*>/g)].map(m => m[0]);
  const aside = d.sections[0].blocks.filter((_, i) => ps[i].includes("data-aside"));
  expect(aside.sort()).toEqual(["1", "2", "3", "85.3 1293.8", "Published as a conference paper at ICLR 2021", "Published as a conference paper at ICLR 2021", "Published as a conference paper at ICLR 2021", "VQAv2 GQA VizWiz", "arXiv:2310.03744v2 [cs.CV] 15 May 2024"]);
  // the stamp up the side is a tall, narrow box in the margin: it lay across the page, over the words under it
  const stamp = ps[d.sections[0].blocks.findIndex(t => t.startsWith("arXiv"))];
  expect(+stamp.match(/width:([\d.]+)%/)![1]).toBeLessThan(5);
  expect(+stamp.match(/height:([\d.]+)%/)![1]).toBeGreaterThan(30);
  // the text view keeps them, marked the same way
  expect((pdfTextHtml(d.sections[0].html).match(/data-aside/g) || []).length).toBe(aside.length);
}, 30000);

it("a mark made by 1.3 is found in the mended text", () => {
  const html = (t: string) => `<p data-b="0">${t}</p>`;
  const old = "We introduce a new language representa- tion model called BERT , which stands for B idirectional E ncoder R epresentations. The model is power- ful, and the model is small.";
  const now = blockTexts(0, html("We introduce a new language representation model called BERT, which stands for Bidirectional Encoder Representations. The model is powerful, and the model is small."));
  const mark = (q: string) => { const i = old.indexOf(q); return relocate(now, { section: 0, block: 0, offset: i, endBlock: 0, endOffset: i + q.length, exact: q, prefix: old.slice(Math.max(0, i - 32), i), suffix: old.slice(i + q.length, i + q.length + 32) })?.exact; };
  expect(mark("representa- tion")).toBe("representation");
  expect(mark("BERT , which")).toBe("BERT, which");
  expect(mark("B idirectional E ncoder R epresentations")).toBe("Bidirectional Encoder Representations");
  expect(mark("power- ful")).toBe("powerful");
  expect(mark("the model is small")).toBe("the model is small");
});

it("a marked word is found again at its own place, past the hundred labels of a chart", () => {
  const labels = Array.from({ length: 300 }, (_, i) => `<p data-b="${i}">${i % 10}</p>`).join("");
  const text = "The accuracy is almost always in the single digits, and in the tables, and in the figures, and in the end.";
  const html = (t: string) => blockTexts(0, `${labels}<p data-b="300">${t}</p>`);
  const i = text.indexOf("in the single"), now = html("New " + text);
  const r = relocate(now, { section: 0, block: 300, offset: i, endBlock: 300, endOffset: i + 2, exact: "in", prefix: text.slice(0, i), suffix: text.slice(i + 2, i + 34) });
  expect([r?.exact, r?.offset]).toEqual(["in", i + 4]);
});

it("a place kept in a paper is found by its letters, not at a label that starts the same", () => {
  const place = { id: "", book: "", section: 0, block: 2, text: "1 University of represen- tation and readers" };
  expect(findPlace(place, [{ idx: 0, blocks: ["Title", "1", "1", "1", "1 University of representation and readers"] }])).toEqual({ section: 0, block: 4 });
  // the paragraph a note number had cut in two is one again
  expect(findPlace({ ...place, text: "and others who read the ledger aloud" }, [{ idx: 0, blocks: ["a", "Haotian Liu 1 and others who read the ledger aloud"] }])).toEqual({ section: 0, block: 1 });
});
