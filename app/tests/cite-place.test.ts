import { describe, expect, test } from "vitest";
import { nearest } from "../src/ai/cite-place";

// three paragraphs of the article "Black hole", sent to the model as one passage, 0.38
const blocks = ["", "While Cygnus X-1, a stellar-mass black hole, was accepted by the end of 1973, supermassive black holes waited decades.",
  "In 1999, David Merritt proposed the M–sigma relation, which related the velocity of matter to the mass of the black hole.",
  "In late 2015, the LIGO Scientific Collaboration made the first direct detection of gravitational waves, named GW150914, the first observation of a black hole merger."];
describe("the paragraph a citation opens", () => {
  test("is the one the answer speaks of, not the first of its passage", () => {
    expect(nearest(blocks, 1, 3, "GW150914, the gravitational-wave signal first detected in late 2015, was the first time anyone had observed two black holes merging")).toBe(3);
    expect(nearest(blocks, 1, 3, "Merritt tied a black hole's mass to how fast matter moves")).toBe(2);
  });
  test("is found through names and numbers when the answer is in another language", () => expect(nearest(blocks, 1, 3, "La señal GW150914 la detectó LIGO en 2015")).toBe(3));
  test("is the first when nothing tells them apart", () => { expect(nearest(blocks, 1, 3, "black hole")).toBe(1); expect(nearest(blocks, 1, 3, "")).toBe(1); expect(nearest([], 1, 3, "LIGO")).toBe(1); });
});
