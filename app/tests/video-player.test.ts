import { describe, expect, it, vi } from "vitest";
vi.mock("../src/ui/state", () => ({ toast: vi.fn() }));
vi.mock("../src/ai/speak", () => ({ updateBackgroundMedia: vi.fn() }));
import { buildYouTubeEmbedUrl } from "../src/ui/video-player";

describe("YouTube embed URL stability", () => {
  it("keeps the embed URL identical when startSec is 0..2 and omits invalid local origins", () => {
    const u0 = buildYouTubeEmbedUrl({ videoId: "LEnkTD3XeCE", startSec: 0, cc: false, uiLang: "es" });
    const u2 = buildYouTubeEmbedUrl({ videoId: "LEnkTD3XeCE", startSec: 2, cc: false, uiLang: "es" });
    expect(u0).toBe(u2);
    expect(u0).not.toContain("start=");
    expect(u0).not.toContain("origin=");
    expect(u0).toContain("https://www.youtube.com/embed/LEnkTD3XeCE?enablejsapi=1");
  });

  it("includes start= only for a saved resume point > 2s and cc_load_policy when CC is enabled", () => {
    const u = buildYouTubeEmbedUrl({ videoId: "LEnkTD3XeCE", startSec: 47.9, cc: true, uiLang: "es", origin: "https://example.com" });
    expect(u).toContain("&start=47");
    expect(u).toContain("&cc_load_policy=1&cc_lang_pref=es");
    expect(u).toContain("&origin=https%3A%2F%2Fexample.com");
  });
});
