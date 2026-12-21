import { describe, expect, it } from "vitest";
import { youtubeIdFromUrl } from "../src/core/yt-id";
import { detectPlatform, xStatusFromUrl } from "../src/core/article";

describe("links people paste", () => {
  it("finds the video in every YouTube link form", () => {
    for (const u of ["https://www.youtube.com/watch?v=L-s_3b5fRd8&si=abc&t=42s", "https://youtu.be/L-s_3b5fRd8?si=XYZ", "https://m.youtube.com/watch?v=L-s_3b5fRd8",
      "https://www.youtube.com/shorts/L-s_3b5fRd8?feature=share", "https://www.youtube.com/live/L-s_3b5fRd8", "https://music.youtube.com/watch?v=L-s_3b5fRd8&list=RD",
      "https://www.youtube-nocookie.com/embed/L-s_3b5fRd8", "https://youtube.com/v/L-s_3b5fRd8", "youtube.com/watch?v=L-s_3b5fRd8", " https://youtu.be/L-s_3b5fRd8 "])
      expect(youtubeIdFromUrl(u), u).toBe("L-s_3b5fRd8");
    for (const u of ["https://www.youtube.com/playlist?list=PL123", "https://www.youtube.com/watch?v=short", "https://example.com/watch?v=L-s_3b5fRd8", "not a link"])
      expect(youtubeIdFromUrl(u), u).toBeNull();
  });
  it("reads X posts from the share fixers and the /i/ forms", () => {
    for (const u of ["https://fxtwitter.com/GeniusGTX/status/2134435577785385292", "https://vxtwitter.com/a/status/2134435577785385292", "https://fixupx.com/a/status/2134435577785385292", "https://x.com/i/web/status/2134435577785385292", "https://mobile.x.com/a/status/2134435577785385292?s=46"])
      expect(xStatusFromUrl(u)?.id, u).toBe("2134435577785385292");
    expect(detectPlatform("https://fxtwitter.com/a/status/1").kind).toBe("post");
    expect(detectPlatform("https://music.youtube.com/watch?v=L-s_3b5fRd8").kind).toBe("video");
  });
});
