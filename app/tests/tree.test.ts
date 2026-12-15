// The Ideas tree (C2): the catalog is whole in both languages, the fold shows only what the reader tied, and the AI's
// answer is held to the passages and models that exist.
import { describe, it, expect } from "vitest";
import { DISCIPLINES, MODELS, modelInfo, treeOf, tiesOf, tieKey, type Passage, type Ties } from "../src/core/tree";
import { parseTies, tiesPrompt, untied, parseSlideNotes } from "../src/ai/ties";
import { DOCS, changed } from "../src/core/docs";

const P = (id: string, book = "b1", text = `A passage ${id} long enough to be worth asking about here`): Passage => ({ id, book, title: `Book ${book}`, text, note: "" });

describe("the catalog", () => {
  it("has about 80 models in 10 disciplines, each named and explained in English and Spanish", () => {
    expect(DISCIPLINES).toHaveLength(10);
    expect(MODELS.length).toBeGreaterThanOrEqual(80);
    expect(new Set(MODELS.map(m => m[0])).size).toBe(MODELS.length);
    for (const [d] of DISCIPLINES) expect(MODELS.filter(m => m[1] === d).length).toBeGreaterThanOrEqual(7);
    for (const [id, d, en, es] of MODELS) {
      expect(DISCIPLINES.some(x => x[0] === d), id).toBe(true);
      for (const [name, line] of [en, es]) { expect(name.length).toBeGreaterThan(2); expect(line.length).toBeGreaterThan(15); expect(line.length).toBeLessThan(100); expect(line.includes(String.fromCharCode(0x2014))).toBe(false); }
    }
  });
});

describe("the tree", () => {
  const ps = [P("m1"), P("m2", "b2"), P("m3"), P("gone-from-library")];
  const ties: Ties = {
    [tieKey("m1", "incentives")]: { s: "kept", by: "reader" },
    [tieKey("m2", "incentives")]: { s: "kept", by: "reader" },
    [tieKey("m3", "inversion")]: { s: "suggested", by: "ai", why: "asks what would fail" },
    [tieKey("m3", "entropy")]: { s: "rejected", by: "ai" },
    [tieKey("removed-mark", "habit")]: { s: "kept", by: "reader" },
    [tieKey("m1", "no-such-model")]: { s: "kept", by: "reader" },
  };
  it("shows disciplines by how much the reader has there, models with their passages from every book", () => {
    const tree = treeOf(ties, ps, "en");
    expect(tree.map(d => d.id)).toEqual(["economics", "math"]);
    const inc = tree[0].models[0];
    expect(inc.name).toBe("Incentives");
    expect(inc.kept.map(p => p.book)).toEqual(["b1", "b2"]);
    expect(tree[1].models[0].suggested[0].why).toBe("asks what would fail");
    expect(tree[1].count).toBe(0); // a suggestion is not counted until it is kept
  });
  it("leaves out rejected ties, ties whose passage is gone, and models that do not exist", () => {
    const flat = treeOf(ties, ps, "en").flatMap(d => d.models.map(m => m.id));
    expect(flat).not.toContain("entropy"); expect(flat).not.toContain("habit"); expect(flat).not.toContain("no-such-model");
  });
  it("names everything in the reader's language", () => {
    expect(treeOf(ties, ps, "es")[0].name).toBe("Economía");
    expect(modelInfo("incentives", "es")!.name).toBe("Incentivos");
  });
  it("lists one passage's ties", () => {
    expect(tiesOf(ties, "m3")).toEqual({ kept: [], suggested: ["inversion"] });
  });
  it("is a document of the op log, merged entry by entry", () => {
    expect(DOCS.ties.mirror).toBe("vic:ties:v1");
    // two devices tie different passages: each saves only its own entry, so neither undoes the other
    const base = { [tieKey("m1", "incentives")]: { s: "kept", by: "reader" } };
    expect(Object.keys(changed("ties", base, { ...base, [tieKey("m2", "habit")]: { s: "kept", by: "reader" } }))).toEqual([tieKey("m2", "habit")]);
  });
});

describe("AI suggestions", () => {
  it("asks from the passages themselves, never a title", () => {
    const { user, system } = tiesPrompt([P("m1")], "en");
    expect(JSON.parse(user)).toEqual([{ id: "m1", text: "A passage m1 long enough to be worth asking about here" }]);
    expect(system).toContain("incentives: Incentives (economics): People do what they are rewarded for, not what they are told.");
  });
  it("keeps only passages and models that exist, two at most a passage", () => {
    const text = JSON.stringify({ ties: [
      { passage: "m1", model: "incentives", why: "pay drives the clerk" }, { passage: "m1", model: "habit", why: "x" },
      { passage: "m1", model: "entropy", why: "third one" }, { passage: "m1", model: "incentives", why: "again" },
      { passage: "zz", model: "habit", why: "unknown passage" }, { passage: "m2", model: "made-up", why: "unknown model" },
    ] });
    expect(parseTies("Here: " + text, new Set(["m1", "m2"])).map(x => `${x.passage}~${x.model}`)).toEqual(["m1~incentives", "m1~habit"]);
    expect(parseTies("no json", new Set(["m1"]))).toEqual([]);
  });
  it("never asks again about a passage the reader tied or answered, nor about a few words", () => {
    const ties: Ties = { [tieKey("m1", "habit")]: { s: "rejected", by: "ai" } };
    expect(untied([P("m1"), P("m2"), P("m3", "b1", "too short")], ties).map(p => p.id)).toEqual(["m2"]);
  });
});

import { setOwnModels, setOwnDisciplines, ownId, ownDisciplineId, allDisciplines, allModels, YOURS } from "../src/core/tree";
describe("the reader's own models", () => {
  it("sit in a branch of their own, in the reader's words, and are tied like any other", () => {
    const id = ownId("Antifragilidad");
    expect(id).toMatch(/^u-antifragilidad-[a-z0-9]{1,4}$/);
    setOwnModels({ [id]: { name: "Antifragilidad" } });
    const ties: Ties = { [tieKey("m1", id)]: { s: "kept", by: "reader" }, [tieKey("m2", "incentives")]: { s: "kept", by: "reader" } };
    const tree = treeOf(ties, [P("m1"), P("m2")], "es");
    const yours = tree.find(d => d.id === YOURS)!;
    expect(yours.name).toBe("Tus modelos");
    expect(yours.models[0]).toMatchObject({ name: "Antifragilidad", kept: [expect.objectContaining({ id: "m1" })] });
    expect(tiesOf(ties, "m1")).toEqual({ kept: [id], suggested: [] });
    expect(DOCS.mymodels.mirror).toBe("vic:mymodels:v1");
    setOwnModels({}); // a model deleted on another device: its ties drop out of the tree
    expect(treeOf(ties, [P("m1"), P("m2")], "es").some(d => d.id === YOURS)).toBe(false);
  });
  it("supports custom disciplines, custom models under any discipline, and includes them in AI prompts", () => {
    const did = ownDisciplineId("Strategy");
    const mid = ownId("Asymmetric bets");
    setOwnDisciplines({ [did]: { name: "Strategy" } });
    setOwnModels({ [mid]: { name: "Asymmetric bets", line: "Risk small downside for large upside.", d: did } });
    expect(allDisciplines("en").some(d => d.id === did && d.name === "Strategy")).toBe(true);
    expect(allModels("en").some(m => m.id === mid && m.d === did)).toBe(true);
    const ties: Ties = { [tieKey("m1", mid)]: { s: "kept", by: "reader" } };
    const tree = treeOf(ties, [P("m1")], "en");
    expect(tree[0]).toMatchObject({ id: did, name: "Strategy", count: 1 });
    expect(tree[0].models[0].name).toBe("Asymmetric bets");
    const { system } = tiesPrompt([P("m1")], "en");
    expect(system).toContain(`${mid}: Asymmetric bets (${did}): Risk small downside for large upside.`);
    expect(DOCS.mydisciplines.mirror).toBe("vic:mydisciplines:v1");
    setOwnModels({});
    setOwnDisciplines({});
  });
});

import { tensionsPrompt, parseTensions, proposeModelsPrompt, parseProposedModels } from "../src/ai/ties";
describe("where the reader's passages disagree", () => {
  const a = P("ma", "meditations", "Our perturbations come only from the opinion which is within us, not from the things themselves.");
  const b = P("mb", "self-reliance", "Nothing can bring you peace but yourself; trust thyself, and the world will arrange itself around you.");
  const c = P("mc", "meditations", "Do not waste the remainder of thy life in thoughts about others, unless it serves the common good.");
  it("asks from the passages and their sources, in the reader's language", () => {
    const { system, user } = tensionsPrompt({ name: "What is in our control", line: "Separate what you can change from what you cannot." }, [a, b], "es");
    expect(system).toContain('"What is in our control"');
    expect(system).toContain("in Spanish");
    expect(JSON.parse(user)).toEqual([{ id: "ma", source: "Book meditations", text: a.text }, { id: "mb", source: "Book self-reliance", text: b.text }]);
  });
  it("keeps only pairs of real passages from two different sources, once each, at most three", () => {
    const text = JSON.stringify({ pairs: [
      { a: "ma", b: "mb", why: "Marcus locates peace in judgment; Emerson in trusting oneself." },
      { a: "mb", b: "ma", why: "the same pair again" },
      { a: "ma", b: "mc", why: "same book" },
      { a: "ma", b: "zz", why: "unknown passage" },
      { a: "mb", b: "mc", why: "" },
    ] });
    expect(parseTensions("Sure: " + text, [a, b, c])).toEqual([{ a: "ma", b: "mb", why: "Marcus locates peace in judgment; Emerson in trusting oneself." }]);
    expect(parseTensions('{"pairs":[]}', [a, b])).toEqual([]);
    expect(parseTensions("not json", [a, b])).toEqual([]);
  });
});

describe("AI discovery of new mental models and disciplines", () => {
  it("proposes genuinely new models and new disciplines while filtering out catalog duplicates", () => {
    const p1 = P("m1", "b1", "Take small reversible risks with large upside and capped downside.");
    const { system } = proposeModelsPrompt([p1], [{ title: "Antifragile", author: "Nassim Taleb" }], "en");
    expect(system).toContain("Existing disciplines:");
    expect(system).toContain("Compounding");
    const raw = JSON.stringify({
      models: [
        { name: "Compounding", line: "Duplicate of existing model.", disciplineId: "math", why: "Already exists.", passages: ["m1"] },
        { name: "Barbell strategy", line: "Combine extreme safety with small high-upside bets.", newDiscipline: "Strategy", why: "Captures asymmetric risk in the passage.", passages: ["m1", "ghost"] },
        { name: "Skin in the game", line: "Decision makers should bear the consequences of their choices.", disciplineId: "economics", why: "Aligns incentives with outcomes.", passages: [] },
      ],
    });
    const out = parseProposedModels(raw, new Set(["m1"]), "en");
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ name: "Barbell strategy", newDiscipline: "Strategy", passages: ["m1"] });
    expect(out[1]).toMatchObject({ name: "Skin in the game", disciplineId: "economics", passages: [] });
  });

  it("parses Vision slide transcription JSON cleanly and handles malformed output", () => {
    const valid = parseSlideNotes(JSON.stringify({ slides: ["  First principles: break problems down. ", "Inversion: avoid failure modes."] }), 2);
    expect(valid).toEqual(["First principles: break problems down.", "Inversion: avoid failure modes."]);
    expect(parseSlideNotes("not json at all", 3)).toEqual([]);
    expect(parseSlideNotes(JSON.stringify({ slides: ["Only one"] }), 3)).toEqual(["Only one"]);
  });
});
