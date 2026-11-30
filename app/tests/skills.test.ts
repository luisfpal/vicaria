import { describe, it, expect, beforeEach } from "vitest";
import { loadSkills, addSkill, updateSkill, deleteSkill, resetExampleSkills, saveSkills, parseDraftedSkill, extractInlineSkill } from "../src/ai/skills";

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
    expect(loadSkills("en").length).toBeGreaterThanOrEqual(5);
    expect(loadSkills("es").some(s => s.name === "Diagrama visual")).toBe(true);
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
    expect(restored.length).toBeGreaterThanOrEqual(5);
  });

  it("parses drafted skills and extracts inline skill blocks from chat replies", () => {
    const d = parseDraftedSkill('```json\n{"name":"Inversion lens","prompt":"Invert every claim here and show how to avoid failure."}\n```');
    expect(d?.name).toBe("Inversion lens");
    const inline = extractInlineSkill('Here is your skill:\n```skill\n{"name":"First principles","prompt":"Break this down to axioms."}\n```');
    expect(inline?.name).toBe("First principles");
    expect(extractInlineSkill("Just normal text")).toBeNull();
  });
});
