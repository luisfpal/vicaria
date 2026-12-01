// Position-based chapter & subchapter hierarchy resolver.
// Operates on exact (section, block) positions rather than section indices alone,
// so parent chapters with subchapters in separate sections, same-section subchapters,
// and 3-level Part -> Chapter -> Subchapter trees all resolve accurately.
import type { Passage, TocEntry } from "./types";

export interface Pos {
  section: number;
  block: number;
}

export interface ChapterScope {
  title: string;
  depth: number;
  tocIndex: number;
  start: Pos;
  endExclusive: Pos | null;
  passages: Passage[];
  text: string;
  /** Stable cache key distinguishing scopes that start in the same section at different blocks. */
  cacheKey: string;
}

export interface ResolvedChapter {
  /** The full enclosing chapter (including all its subchapters). Always present when TOC is non-empty. */
  chapter: ChapterScope | null;
  /** The individual subchapter when the reader is inside a child entry distinct from the enclosing chapter. */
  subchapter: ChapterScope | null;
}

export function cmpPos(a: Pos, b: Pos): number {
  return a.section !== b.section ? a.section - b.section : a.block - b.block;
}

/**
 * Canonical TOC entry index for a live reading position (section, block).
 * Returns the latest TOC entry whose (section, block) <= (section, block),
 * ensuring header subtitle, TOC active highlight, and Chapter Card stay in sync
 * even when multiple subchapters share one EPUB spine HTML section.
 */
export function activeTocIndex(
  toc: TocEntry[] | undefined,
  section: number,
  block = 0,
): number {
  if (!toc || !toc.length) return -1;
  const cur: Pos = { section, block };
  let best = -1;
  let bestPos: Pos | null = null;
  for (let i = 0; i < toc.length; i++) {
    const e = toc[i];
    if (cmpPos(e, cur) <= 0) {
      if (!bestPos || cmpPos(e, bestPos) >= 0) {
        best = i;
        bestPos = e;
      }
    }
  }
  return best >= 0 ? best : 0;
}

function passageInRange(p: Passage, start: Pos, endExclusive: Pos | null): boolean {
  const pStart: Pos = { section: p.section, block: p.b0 };
  const pEnd: Pos = { section: p.section, block: p.b1 };
  if (cmpPos(pEnd, start) < 0) return false;
  if (endExclusive && cmpPos(pStart, endExclusive) >= 0) return false;
  return true;
}

function buildScope(
  sorted: { entry: TocEntry; origIdx: number }[],
  idx: number,
  passages: Passage[],
): ChapterScope {
  const { entry, origIdx } = sorted[idx];
  const start: Pos = { section: entry.section, block: entry.block };
  // End is the first following TOC entry whose depth <= this entry's depth AND whose position is strictly after start.
  let endExclusive: Pos | null = null;
  for (let j = idx + 1; j < sorted.length; j++) {
    if (sorted[j].entry.depth <= entry.depth) {
      const cand: Pos = { section: sorted[j].entry.section, block: sorted[j].entry.block };
      if (cmpPos(cand, start) > 0) {
        endExclusive = cand;
        break;
      }
    }
  }
  const matched = passages.filter(p => passageInRange(p, start, endExclusive));
  return {
    title: entry.title,
    depth: entry.depth,
    tocIndex: origIdx,
    start,
    endExclusive,
    passages: matched,
    text: matched.map(p => p.text).join("\n\n"),
    cacheKey: `${entry.section}:${entry.block}:d${entry.depth}`,
  };
}

export function resolveChapterScope(
  toc: TocEntry[] | undefined,
  passages: Passage[],
  currentSection: number,
  currentBlock = 0,
): ResolvedChapter {
  if (!toc || !toc.length) return { chapter: null, subchapter: null };

  // Sort by (section, block), preserving original TOC order on exact ties.
  const sorted = toc
    .map((entry, origIdx) => ({ entry, origIdx }))
    .sort((a, b) => cmpPos(a.entry, b.entry) || a.origIdx - b.origIdx);

  const curPos: Pos = { section: currentSection, block: currentBlock };

  // Find the active TOC entry: last entry with pos <= curPos.
  // If multiple entries share the exact same (section, block), such as a Part/Chapter heading
  // and its first subchapter both anchored at (section, 0), prefer the parent (lowest depth)
  // when at the start, unless the reader has moved into a later subchapter.
  let activeIdx = -1;
  for (let i = 0; i < sorted.length; i++) {
    if (cmpPos(sorted[i].entry, curPos) <= 0) activeIdx = i;
    else break;
  }
  if (activeIdx < 0) activeIdx = 0;

  // Check if activeIdx has children (following entries with strictly greater depth before the next sibling).
  const hasChildren = (idx: number): boolean =>
    idx + 1 < sorted.length && sorted[idx + 1].entry.depth > sorted[idx].entry.depth;

  // Find immediate parent of idx (nearest preceding entry with depth < sorted[idx].entry.depth).
  const parentOf = (idx: number): number => {
    const d = sorted[idx].entry.depth;
    for (let i = idx - 1; i >= 0; i--) {
      if (sorted[i].entry.depth < d) return i;
    }
    return -1;
  };

  // Detect whether this book has 3+ levels (Part depth 0 -> Chapter depth 1 -> Subchapter depth 2).
  const maxDepth = sorted.reduce((m, x) => Math.max(m, x.entry.depth), 0);

  const active = sorted[activeIdx];
  const pIdx = parentOf(activeIdx);

  // Case 1: Active entry itself has child subchapters -> it IS the parent chapter!
  if (hasChildren(activeIdx)) {
    return { chapter: buildScope(sorted, activeIdx, passages), subchapter: null };
  }

  // Case 2: Active entry is a leaf child of a parent chapter.
  // In a 2-level book (maxDepth === 1), depth 1's immediate parent is depth 0 (the Chapter).
  // In a 3-level book (maxDepth >= 2):
  //   - If active is depth 2 (Subchapter), its immediate parent (depth 1) is the Chapter.
  //   - If active is depth 1 (a Chapter with no subchapters under a Part at depth 0), active IS the Chapter.
  if (pIdx >= 0) {
    const parentDepth = sorted[pIdx].entry.depth;
    const parentIsPartOnly = maxDepth >= 2 && parentDepth === 0 && active.entry.depth === 1;
    if (!parentIsPartOnly) {
      const parentScope = buildScope(sorted, pIdx, passages);
      const subScope = buildScope(sorted, activeIdx, passages);
      return { chapter: parentScope, subchapter: subScope };
    }
  }

  // Case 3: Leaf chapter with no children (and not a subchapter).
  return { chapter: buildScope(sorted, activeIdx, passages), subchapter: null };
}
