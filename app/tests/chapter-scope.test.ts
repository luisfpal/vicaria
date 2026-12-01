import { describe, it, expect } from "vitest";
import { activeTocIndex, resolveChapterScope } from "../src/core/chapter-scope";
import type { Passage, TocEntry } from "../src/core/types";

const p = (section: number, b0: number, b1: number, text: string, chapter = ""): Passage => ({
  id: `${section}:${b0}`, section, b0, b1, chapter, text, notes: [],
});

describe("resolveChapterScope: multi-level chapter and subchapter hierarchy", () => {
  it("2-level separate sections (Book of Elon layout): parent chapter includes all subchapters whether on parent or last subchapter", () => {
    const toc: TocEntry[] = [
      { title: "Our Existential Risks", section: 5, block: 0, depth: 0 },
      { title: "This Is the Best Time to Be Alive", section: 6, block: 0, depth: 1 },
      { title: "Population Collapse", section: 7, block: 0, depth: 1 },
      { title: "Asteroids and Comets", section: 8, block: 0, depth: 1 },
      { title: "Becoming Multiplanetary", section: 9, block: 0, depth: 0 },
    ];
    const passages: Passage[] = [
      p(5, 0, 2, "Risks intro"),
      p(6, 0, 4, "Best time content"),
      p(7, 0, 4, "Population collapse content"),
      p(8, 0, 3, "Asteroids and comets short text"),
      p(9, 0, 5, "Mars multiplanetary content"),
    ];

    // Standing ON the parent chapter "Our Existential Risks" itself (section 5)
    const onParent = resolveChapterScope(toc, passages, 5, 0);
    expect(onParent.chapter?.title).toBe("Our Existential Risks");
    expect(onParent.subchapter).toBeNull();
    expect(onParent.chapter?.passages.map(x => x.section)).toEqual([5, 6, 7, 8]);
    expect(onParent.chapter?.text).toContain("Risks intro");
    expect(onParent.chapter?.text).toContain("Population collapse content");
    expect(onParent.chapter?.text).toContain("Asteroids and comets short text");
    expect(onParent.chapter?.text).not.toContain("Mars multiplanetary");

    // Standing ON the last subchapter "Asteroids and Comets" (section 8)
    const onSub = resolveChapterScope(toc, passages, 8, 1);
    expect(onSub.chapter?.title).toBe("Our Existential Risks");
    expect(onSub.chapter?.passages.map(x => x.section)).toEqual([5, 6, 7, 8]);
    expect(onSub.subchapter?.title).toBe("Asteroids and Comets");
    expect(onSub.subchapter?.passages.map(x => x.section)).toEqual([8]);
  });

  it("2-level same spine section (different block offsets): resolves parent and subchapter accurately by block", () => {
    const toc: TocEntry[] = [
      { title: "Our Existential Risks", section: 3, block: 0, depth: 0 },
      { title: "Population Collapse", section: 3, block: 5, depth: 1 },
      { title: "Asteroids and Comets", section: 3, block: 12, depth: 1 },
      { title: "Becoming Multiplanetary", section: 3, block: 20, depth: 0 },
    ];
    const passages: Passage[] = [
      p(3, 0, 4, "Risks intro"),
      p(3, 5, 11, "Population collapse"),
      p(3, 12, 19, "Asteroids and comets"),
      p(3, 20, 28, "Becoming multiplanetary"),
    ];

    // On parent intro (section 3, block 1)
    const onIntro = resolveChapterScope(toc, passages, 3, 1);
    expect(onIntro.chapter?.title).toBe("Our Existential Risks");
    expect(onIntro.chapter?.passages.map(x => x.b0)).toEqual([0, 5, 12]);
    expect(onIntro.chapter?.text).not.toContain("Becoming multiplanetary");

    // On subchapter "Asteroids and Comets" (section 3, block 14)
    const onSub = resolveChapterScope(toc, passages, 3, 14);
    expect(onSub.chapter?.title).toBe("Our Existential Risks");
    expect(onSub.chapter?.passages.map(x => x.b0)).toEqual([0, 5, 12]);
    expect(onSub.subchapter?.title).toBe("Asteroids and Comets");
    expect(onSub.subchapter?.passages.map(x => x.b0)).toEqual([12]);
  });

  it("3-level TOC (Part -> Chapter -> Subchapter): subchapter resolves to immediate Chapter, not Part", () => {
    const toc: TocEntry[] = [
      { title: "Part I: Foundations", section: 0, block: 0, depth: 0 },
      { title: "Chapter 1: First Principles", section: 1, block: 0, depth: 1 },
      { title: "1.1 Physics Thinking", section: 1, block: 6, depth: 2 },
      { title: "1.2 Cost Trees", section: 2, block: 0, depth: 2 },
      { title: "Chapter 2: Iteration", section: 3, block: 0, depth: 1 },
    ];
    const passages: Passage[] = [
      p(0, 0, 2, "Part I intro"),
      p(1, 0, 5, "Ch 1 intro"),
      p(1, 6, 10, "1.1 physics"),
      p(2, 0, 5, "1.2 cost trees"),
      p(3, 0, 5, "Ch 2 iteration"),
    ];

    // Inside 1.2 Cost Trees -> parent is Chapter 1, NOT Part I
    const onSub2 = resolveChapterScope(toc, passages, 2, 2);
    expect(onSub2.chapter?.title).toBe("Chapter 1: First Principles");
    expect(onSub2.chapter?.text).toContain("Ch 1 intro");
    expect(onSub2.chapter?.text).toContain("1.1 physics");
    expect(onSub2.chapter?.text).toContain("1.2 cost trees");
    expect(onSub2.chapter?.text).not.toContain("Part I intro");
    expect(onSub2.chapter?.text).not.toContain("Ch 2 iteration");
    expect(onSub2.subchapter?.title).toBe("1.2 Cost Trees");

    // On Chapter 2 (leaf chapter under Part I) -> Chapter 2 itself, NOT Part I
    const onCh2 = resolveChapterScope(toc, passages, 3, 1);
    expect(onCh2.chapter?.title).toBe("Chapter 2: Iteration");
    expect(onCh2.subchapter).toBeNull();
  });

  it("syncs activeTocIndex by (section, block) when multiple subchapters share one spine section", () => {
    const toc: TocEntry[] = [
      { title: "Building Wealth", section: 5, block: 0, depth: 0 },
      { title: "Find Work That Feels Like Play", section: 5, block: 40, depth: 1 },
      { title: "How to Get Lucky", section: 5, block: 80, depth: 1 },
      { title: "Be Patient", section: 5, block: 120, depth: 1 },
      { title: "Building Judgment", section: 6, block: 0, depth: 0 },
    ];
    expect(toc[activeTocIndex(toc, 5, 0)].title).toBe("Building Wealth");
    expect(toc[activeTocIndex(toc, 5, 45)].title).toBe("Find Work That Feels Like Play");
    expect(toc[activeTocIndex(toc, 5, 80)].title).toBe("How to Get Lucky");
    expect(toc[activeTocIndex(toc, 5, 105)].title).toBe("How to Get Lucky");
    expect(toc[activeTocIndex(toc, 5, 120)].title).toBe("Be Patient");
    expect(toc[activeTocIndex(toc, 5, 140)].title).toBe("Be Patient");
    expect(toc[activeTocIndex(toc, 6, 0)].title).toBe("Building Judgment");
  });
});
