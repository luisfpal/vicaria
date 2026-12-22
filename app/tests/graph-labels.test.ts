// Two titles near the top of a phone's Ideas graph overlapped and names right of a dot near the edge ran off the
// canvas (2026-12-21). placeLabels must keep every shown name inside the box and clear of every other name.
import { describe, expect, it } from "vitest";
import { placeLabels, type LabelSpot } from "../src/ui/graph-labels";

const box = (it: LabelSpot, side: "left" | "right", h: number) => side === "right" ? [it.x + it.r, it.y - h / 2, it.x + it.r + it.w, it.y + h / 2] : [it.x - it.r - it.w, it.y - h / 2, it.x - it.r, it.y + h / 2];
const overlap = (a: number[], b: number[]) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

describe("graph name placement", () => {
  it("the phone case: two names a few pixels apart near the right side no longer overlap", () => {
    // from the emulator capture: dots at 305 and 222 CSS px across a 360 px box, 10 px apart vertically
    const items: LabelSpot[] = [
      { id: "who", x: 305, y: 352, r: 9, w: 150, rank: 5, forced: false },
      { id: "elon", x: 222, y: 362, r: 9, w: 140, rank: 4, forced: false },
    ];
    const out = placeLabels(items, 360, 16);
    const placed = items.filter(i => out.get(i.id)).map(i => box(i, out.get(i.id)!, 16));
    for (const b of placed) expect(b[0] >= 0 && b[2] <= 360).toBe(true);
    expect(placed.length < 2 || !overlap(placed[0], placed[1])).toBe(true);
    expect(out.get("who")).not.toBeNull();
  });
  it("a thousand random dots: every placed name is inside the box and clear of the others", () => {
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const items: LabelSpot[] = Array.from({ length: 1000 }, (_, i) => ({ id: String(i), x: rnd() * 390, y: rnd() * 620, r: 4 + rnd() * 6, w: 40 + rnd() * 160, rank: rnd() * 10, forced: false }));
    const out = placeLabels(items, 390, 16);
    const placed = items.filter(i => out.get(i.id)).map(i => box(i, out.get(i.id)!, 16));
    expect(placed.length).toBeGreaterThan(20);
    for (let a = 0; a < placed.length; a++) {
      expect(placed[a][0] >= 0 && placed[a][2] <= 390).toBe(true);
      for (let b = a + 1; b < placed.length; b++) expect(overlap(placed[a], placed[b])).toBe(false);
    }
  });
  it("a chosen name always shows, even with no room", () => {
    const out = placeLabels([{ id: "a", x: 100, y: 10, r: 5, w: 300, rank: 1e6, forced: true }], 200, 16);
    expect(out.get("a")).toBe("right");
  });
});

describe("graph name placement around obstacles", () => {
  it("a name never covers another dot or the zoom buttons", () => {
    const items: LabelSpot[] = [{ id: "a", x: 200, y: 100, r: 8, w: 120, rank: 1, forced: false }];
    const dotOnRight = [250, 92, 266, 108], buttons = [60, 90, 110, 110];
    const out = placeLabels(items, 400, 16, [dotOnRight, buttons]);
    expect(out.get("a")).toBeNull();
    expect(placeLabels(items, 400, 16, [dotOnRight]).get("a")).toBe("left");
  });
});
