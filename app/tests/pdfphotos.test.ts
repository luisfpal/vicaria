// In the dark theme a page of a PDF is turned over. A face in a paper came out as its negative.
import { it, expect } from "vitest";
import { boxes, onPaper } from "../src/ui/pdfphotos";

const picture = (at: (i: number) => [number, number, number]) => Uint8ClampedArray.from(Array.from({ length: 1024 }, (_, i) => [...at(i), 255]).flat());

it("knows where a page has its pictures, also turned ones, and leaves out icons", () => {
  // three corners each: upright, a quarter turned, a bullet
  const [turned, upright, ...more] = boxes([0.1, 0.5, 0.1, 0.3, 0.5, 0.5, /**/ 0.2, 0.9, 0.8, 0.9, 0.2, 0.55, /**/ 0.1, 0.1, 0.11, 0.1, 0.1, 0.11]);
  expect(more).toEqual([]);
  expect(turned.x).toBeCloseTo(0.2); expect(turned.y).toBeCloseTo(0.55); expect(turned.w).toBeCloseTo(0.6); expect(turned.h).toBeCloseTo(0.35);
  expect(upright.x).toBeCloseTo(0.1); expect(upright.y).toBeCloseTo(0.3); expect(upright.w).toBeCloseTo(0.4); expect(upright.h).toBeCloseTo(0.2);
});

it("tells a photograph from a chart and from a scanned page, white or yellow", () => {
  const print = (i: number) => i % 9 === 0;
  expect(onPaper(picture(i => [i % 256, (i * 7) % 256, (i * 3) % 200]))).toBe(false); // many colours
  expect(onPaper(picture(i => [20 + i % 40, 18 + i % 40, 30 + i % 40]))).toBe(false); // the night sky
  expect(onPaper(picture(i => print(i) ? [30, 90, 200] : [255, 255, 255]))).toBe(true); // a chart
  expect(onPaper(picture(i => print(i) ? [60, 45, 30] : [222 + i % 9, 203 + i % 9, 160 + i % 9]))).toBe(true); // an old book
});
