import { describe, expect, it, vi } from "vitest";
vi.mock("../src/ui/picture.css", () => ({})); vi.mock("../src/ui/sheet", () => ({ useBackCloses: () => () => {} }));
import { within, zoomAt } from "../src/ui/picture";

describe("a picture made larger", () => {
  const start = { z: 1, x: 0, y: 0 };
  // the point of the picture that is at a point of the screen
  const under = (v: typeof start, p: { x: number; y: number }) => ({ x: (p.x - v.x) / v.z, y: (p.y - v.y) / v.z });
  it("keeps what is under the fingers under the fingers, also when they move", () => {
    const a = { x: 90, y: -40 }, b = { x: 30, y: 60 }, v = zoomAt(start, 3, a, b);
    expect(v.z).toBe(3); expect(under(v, b)).toEqual(under(start, a));
    const w = zoomAt(v, 1.5, b); expect(under(w, b).x).toBeCloseTo(under(v, b).x);
  });
  it("goes from its whole to six times that", () => {
    expect(zoomAt(start, 40, start).z).toBe(6); expect(zoomAt({ z: 2, x: 5, y: 5 }, 0.2, start).z).toBe(1);
  });
  it("never leaves the screen, and stays in the middle on a side with room", () => {
    const size = { w: 400, h: 200 }, room = { w: 400, h: 700 };
    expect(within({ z: 2, x: 999, y: 80 }, size, room)).toEqual({ z: 2, x: 200, y: 0 });
    expect(within({ z: 5, x: -10, y: -999 }, size, room)).toEqual({ z: 5, x: -10, y: -150 });
  });
});
