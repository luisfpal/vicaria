import { describe, it, expect } from "vitest";
import { normTag, tagKey, buildVocab, canon, suggest, cleanTags, toggled, hasTag } from "../src/core/tags";
import { cleanThought } from "../src/wiser/data";

describe("tags", () => {
  it("normalises spelling", () => {
    expect(normTag("  #Deep   Work ")).toBe("Deep Work");
    expect(normTag("x".repeat(100)).length).toBe(64);
    expect(tagKey("Psicología")).toBe(tagKey("psicologia"));
    expect(tagKey("  ")).toBe("");
  });
  it("counts each item once and uses the most common spelling", () => {
    const v = buildVocab([["Wisdom", "wisdom"], ["wisdom"], ["Wisdom"], ["Business"], undefined], ["Health", "business"]);
    expect(v.map(x => x.tag)).toEqual(["Wisdom", "Business", "Health"]);
    expect(v.map(x => x.count)).toEqual([3, 1, 0]);
  });
  it("canon reuses an existing spelling", () => {
    const v = buildVocab([["Psychology"]]);
    expect(canon("  psychology", v)).toBe("Psychology");
    expect(canon("#New one", v)).toBe("New one");
  });
  it("suggests prefixes before substrings", () => {
    const v = buildVocab([["Business"], ["Busy"], ["Obus"], ["Zed"]]);
    expect(suggest(v, "bus").map(x => x.tag)).toEqual(["Business", "Busy", "Obus"]);
    expect(suggest(v, "").length).toBe(4);
  });
  it("caps and dedupes lists, toggles by key", () => {
    expect(cleanTags(["a", "A", " b ", 3, ""])).toEqual(["a", "b"]);
    expect(cleanTags(Array.from({ length: 12 }, (_, i) => "t" + i)).length).toBe(8);
    expect(toggled(["Wisdom"], "wisdom")).toEqual([]);
    expect(toggled(["Wisdom"], "Business")).toEqual(["Wisdom", "Business"]);
    expect(hasTag(["Wisdom"], "WISDOM")).toBe(true);
  });
  it("keeps domain as the first tag on a thought, and reads old thoughts", () => {
    const t = cleanThought({ id: "a", text: "x", tags: ["Wisdom", "wisdom", "Business"], domain: "old" });
    expect(t?.tags).toEqual(["Wisdom", "Business"]);
    expect(t?.domain).toBe("Wisdom");
    const old = cleanThought({ id: "b", text: "x", domain: "Health" });
    expect(old?.tags).toEqual(["Health"]);
    expect(old?.domain).toBe("Health");
    expect(cleanThought({ id: "c", text: "x" })?.tags).toBeUndefined();
  });
});
