import { describe, expect, it } from "vitest";
import { claimSound } from "../src/core/one-sound";

describe("claimSound", () => {
  it("pauses every other sound, never the one that starts", () => {
    const paused: string[] = [];
    claimSound("listen", () => paused.push("listen"));
    claimSound("video", () => paused.push("video"));
    expect(paused).toEqual(["listen"]);
    claimSound("listen", () => paused.push("listen"));
    expect(paused).toEqual(["listen", "video"]);
  });
});
