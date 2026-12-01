import "fake-indexeddb/auto";
import { describe, it, expect } from "vitest";
import { saveOriginal, readOriginal, deleteOriginal } from "../src/core/originals";

describe("originals lossless VGZ1 compression round-trip", () => {
  it("compresses compressible non-ZIP files (like PDFs) and restores exact original bytes", async () => {
    const sha = "a".repeat(64);
    const raw = new TextEncoder().encode("%PDF-1.7\n" + "Vicaria lossless compression test line.\n".repeat(400));
    await saveOriginal(sha, raw);
    const blob = await readOriginal(sha);
    expect(blob).not.toBeNull();
    const restored = new Uint8Array(await blob!.arrayBuffer());
    expect(restored.length).toBe(raw.length);
    expect(Buffer.from(restored).equals(Buffer.from(raw))).toBe(true);
    await deleteOriginal(sha);
  });
});
