import { describe, it, expect, beforeEach } from "vitest";
import { loadSkills, addSkill, updateSkill, deleteSkill, resetExampleSkills, saveSkills, parseDraftedSkill, extractInlineSkill, thinks, exampleSkills, promptFor } from "../src/ai/skills";

// Minimal localStorage mock for Node Vitest environment
const mem = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  get length() { return mem.size; },
  clear() { mem.clear(); },
  getItem(k: string) { return mem.has(k) ? mem.get(k)! : null; },
  key(i: number) { return [...mem.keys()][i] ?? null; },
  removeItem(k: string) { mem.delete(k); },
  setItem(k: string, v: string) { mem.set(k, v); },
};

describe("modular AI skills", () => {
  beforeEach(() => mem.clear());

  it("provides clean example skills in English and Spanish by default", () => {
    // four full starter prompts since 1.5 (were six one-line jargon prompts: audit K9)
    expect(loadSkills("en").length).toBe(4);
    expect(loadSkills("es").some(s => s.name === "Explícamelo simple")).toBe(true);
  });

  it("supports adding, editing, and deleting every skill without resurrecting defaults", () => {
    const added = addSkill("Counterexample", "Give one historical counterexample.", "en");
    const custom = added.find(s => s.name === "Counterexample")!;
    expect(custom).toBeTruthy();

    const edited = updateSkill(custom.id, { name: "Historical test" }, "en");
    expect(edited.find(s => s.id === custom.id)?.name).toBe("Historical test");

    saveSkills([]);
    expect(loadSkills("en")).toEqual([]);
    expect(deleteSkill("missing", "en")).toEqual([]);

    const restored = resetExampleSkills("en");
    expect(restored.length).toBe(4);
  });

  it("parses drafted skills and extracts inline skill blocks from chat replies", () => {
    const d = parseDraftedSkill('```json\n{"name":"Inversion lens","prompt":"Invert every claim here and show how to avoid failure."}\n```');
    expect(d?.name).toBe("Inversion lens");
    const inline = extractInlineSkill('Here is your skill:\n```skill\n{"name":"First principles","prompt":"Break this down to axioms."}\n```');
    expect(inline?.name).toBe("First principles");
    expect(extractInlineSkill("Just normal text")).toBeNull();
  });
});

describe("which quick prompts make the reader try first", () => {
  it("the argument, its weak point and its use start in Think it through; a plain explanation does not", () => {
    expect(exampleSkills("en").map(sk => [sk.id, thinks(sk)])).toEqual([["simple", false], ["argument", true], ["weak", true], ["use", true]]);
    expect(thinks({ id: "sk-1", name: "Mine", prompt: "x" })).toBe(false);
    expect(thinks({ id: "sk-2", name: "Mine", prompt: "x", think: true })).toBe(true);
  });
  it("in Think it through a quick prompt asks to be started off, not for the finished work", () => {
    const [simple, argument] = exampleSkills("en");
    expect(promptFor(argument, true)).toMatch(/^I want to rebuild the author's argument in this part myself/);
    expect(promptFor(argument, false)).toBe(argument.prompt);
    expect(promptFor(simple, true)).toBe(simple.prompt);
    expect(promptFor(exampleSkills("es")[1], true, "es-ES")).toMatch(/^Quiero reconstruir/);
  });
});
