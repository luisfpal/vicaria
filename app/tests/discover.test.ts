import { describe, expect, it, vi } from "vitest";

// discover.tsx imports UI state that touches localStorage and location at load; only the data is under test here.
vi.mock("../src/ui/state", () => ({ toast: () => {}, fold: (x: string) => x }));
vi.mock("../src/ui/importer", () => ({ importUrl: async () => {}, importNativeUrl: async () => {}, importFiles: async () => {} }));
vi.mock("../src/ui/covers", () => ({ Cover: () => null }));

describe("Discover essay picks", () => {
  it("has only unique, valid HTTPS URLs with titles", async () => {
    const { ESSAY_PICKS } = await import("../src/ui/discover");
    expect(ESSAY_PICKS.length).toBeGreaterThanOrEqual(16);
    const seen = new Set<string>();
    for (const [href, title] of ESSAY_PICKS) {
      expect(new URL(href).protocol).toBe("https:");
      expect(title.trim().length).toBeGreaterThan(0);
      expect(seen.has(href)).toBe(false);
      seen.add(href);
    }
  });
});
