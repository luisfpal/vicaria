# YouTube Video Understanding Feasibility and Design

This document summarizes documented technical, legal, and platform constraints for adding YouTube video understanding to Vicaria (evaluated against public talks such as `https://www.youtube.com/watch?v=EsNvJrkgAr4`).

## Documented Facts

- **Captions and speaker labels:** YouTube supports creator-uploaded captions and automatic speech recognition (ASR). ASR tracks can be missing when processing is incomplete, audio is poor, or videos are very long. Creator files may mark speakers with `>>`, but automatic captions do not reliably identify speakers.
- **Official YouTube Data API:** `captions.list` requires OAuth and returns metadata only. `captions.download` requires OAuth and edit permission on the video, so it cannot fetch captions for arbitrary third-party videos.
- **Scraping and downloaders:** Unofficial timed-text scraping (`youtube-transcript-api`) and downloaders (`yt-dlp`) are not official YouTube APIs. YouTube Terms restrict automated scraping and downloading without permission, making them fragile and unsuitable as a default path in a distributed app.
- **Gemini API video understanding:** Google documents passing public YouTube URLs directly to the Gemini API (preview; public videos only; private/unlisted unsupported). Gemini processes both audio and sampled video frames (1 fps static or selective agentic inspection). Outside the free preview, Gemini Flash-Lite video input is roughly $0.09 per hour of video at low resolution.
- **In-app embedding:** The official IFrame Player API (`youtube-nocookie.com`) supports fullscreen playback, though `rel=0` still shows same-channel recommendations. In Tauri/Android WebViews, custom URL schemes can trigger YouTube Error 153 if no valid HTTP `Referer` header is sent, requiring production build verification per platform.

## Recommendation for Vicaria

1. **Keep general content ingestion text-first.** Do not bundle fragile YouTube scrapers or `yt-dlp` in general article import.
2. **Future opt-in Gemini YouTube import:** When implemented as a dedicated feature, send the pasted public YouTube URL directly to the user's Gemini API key, clearly noting that the URL is sent to Google and requires internet access.
3. **Honest eligibility handling:** Because neither the Data API nor Gemini provides a pre-check endpoint, attempt processing on user action and surface a clear message when a video is private, unlisted, restricted, or unsupported, offering manual transcript paste as a lawful fallback.
4. **Video playback:** Provide an optional `youtube-nocookie.com` embed only after verifying production Android and desktop WebView referrer behavior, always keeping a direct "Watch on YouTube" link.
