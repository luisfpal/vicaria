# Changelog

Notable changes for readers and contributors. Newest first. Versions follow `app/package.json`.

## 1.4.2 (2026-12-02)

- **Narration reads books, not characters.** A new text front end runs before the voice: numbers, years ("1984" as "nineteen eighty-four"), ordinals, money, percentages, ranges, times, Roman numerals in headings and names ("Book II", "Henry VIII", "Felipe II"), abbreviations ("Dr.", "e.g.", "p. 12", "Sr."), note markers and all-caps headings are turned into the words a person would say, in English and Spanish. Measured on hard sentences from real books with the Studio voice and an independent speech recognizer: word errors fell from 20.9% to 4.3% ("Henry VIII" had come out as "Henry Virou", "1,250" as "one Taeyun 250").
- **Smoother Studio voice.** Every synthesized piece fades in and out over a few milliseconds, so sentences and clause splits join without clicks, and desktops use more refinement steps for more natural prosody (phones keep the faster setting).
- **Clearer, better-grounded AI everywhere.** Ask, chapter cards, translation, Define and Translate on a selection, lesson chats, distilled lessons, the skill creator and the Ideas links now get explicit instructions: what the model is given, the shape and length of a good answer, citations only from passages that were sent, no invented quotes or numbers, the author's view kept apart from the model's, and the reader's language. Checked live: an Ask answer cited 19 passages with no invalid id, and every card passed its checks.
- **Chapter cards read the whole chapter.** A chapter longer than about 60,000 characters used to be cut, so its card never saw the end. It is now read in parts, turned into ordered notes, and the card is written from the whole chapter. Quotes are still checked word for word against the full text.
- **Book podcasts cover the whole book.** The excerpts now take the opening of every chapter instead of stopping at the first long passage, so episodes follow the arc of the book.
- **Define works on books in any language.** The free dictionary only knows English; a word from a Spanish or French book now goes straight to the AI explanation instead of "not found". Explanations come in the app's language.
- **Diagrams always draw.** A diagram the model fences as JSON is drawn instead of shown as code.
- **Setup card fixed.** "Choose" opens the downloads page (voices and search by meaning) again; it pointed at a section that had moved.
- **Faster first screen.** The updaters load after the library is on screen: the first script is 38.5 KB instead of 40.5 KB.
- **Reliability.** The daily thought card always gets a turn shortly after opening; screens left mid-load no longer leave errors behind.
- **Tests.** The full suite passes again: the voice and first-run checks import a book (new installs start empty), the daily-card check no longer races its own reset, and the bundle-size budget is never loosened by the slower-machine scale used in CI.

## 1.4.1 (2026-12-02)

- **Separate Thoughts and Lessons navigation.** Routed Thoughts to `/wiser/thoughts` and Lessons to `/wiser/lessons` (with legacy hash redirect and clean Back navigation from individual lessons) so the Library quick buttons open their respective views directly.
- **Accurate multi-source Article vs Book categorization.** Upgraded `epub.ts` (`PARSER_VERSION = 5`) and `article.ts` to persist and infer `article` kind and `sourceUrl` across new and legacy (`urn:vicaria:article:`, `dc:type`, `dc:source`, web-domain authors, and `Open original` headers) imports so essays like Paul Graham's *How to Do Great Work* classify as Articles in both Library and Ideas.
- **Unified Tags across Reader, Marks, Places, and Wiser.** Built `core/tags.ts` and `ui/tagbar.tsx` on top of existing synced CRDT mark tags and additive `Thought.tags` (zero DB migration): pick or create tags (`Wisdom`, `Psychology`, `Business`, etc.) directly from the highlight `SelectionBar` and bookmark `MarkSheet`, filter by tag in Marks, Places (new `Tagged` tab), and Wiser, and automatically close `MarkSheet` when opening a reader side panel.
- **Expanded Influential Essays in Discover.** Added 10 verified, directly-fetchable HTTPS essays (Emerson, Paul Graham, Tim Urban, Charlie Munger, Kevin Kelly, Richard Feynman, Vannevar Bush, Edsger Dijkstra, George Orwell) to Discover (16 total).
- **Dynamic, structured, rotatable Knowledge Graph.** Added smooth camera rotation (`↺`, `↻`, compass angle reset, one-finger `Rotate` drag mode, `[`/`]`/`0` shortcuts, and native right-drag/two-finger twist), damped spring neighbor physics when dragging nodes, and cleaner radial sector layout with `linLogMode` and crisp label snapping.
- **Bulletproof narration & automatic voice-model language switching.** Split long sentences (>240 chars) at clause boundaries inside native Rust Supertonic TTS (`tts.rs`) with 55ms breaths and URL stripping; skipped `.src` URL lines in `player.ts`; gated Studio Voice on Supertonic's 31 supported languages (`supportsNativeLang`); auto-restarted narration in the target language when translating (and back to English when switching back); and added `detectTextLang` so Wiser lessons and summaries speak in the text's actual language.

## 1.4.0 (2026-12-02)

- **Unified reliable audio engine across Books, Lessons, Summaries, and Podcasts.** Automatically initializes on-device Studio Voices before playback, prefetches upcoming segments with WebAudio fallback and playback watchdogs to prevent mid-chapter or mid-lesson stalls, avoids permanent Studio Voice lockouts after a single transient error, cleans footnote numbers (`[1]`, `[20]`) for natural speech without altering highlight ranges, starts reliably from the top or visible block, reads translated chapters in the target language, connects Lessons and Podcasts to Android `MediaPlaybackService` and `MediaSession` for screen-lock playback, and harmonizes calm voices and natural pauses across the whole app.
- **Fixed highlighting, translation, and narration on `<br><br>` essays (such as Paul Graham essays).** Wrapped loose bare-text and `<br><br>`-delimited paragraphs into real `<p data-b>` blocks in both `article.ts` and `epub.ts` (bumping `PARSER_VERSION` to 4 so already-saved essays re-parse automatically on next launch), hardened Android touch-selection toolbar detection, and upgraded chapter translation with per-batch retries, missing-paragraph recovery, and line-anchored `[N]` markers so long essays translate completely instead of stopping after the title.
- **Persistent multi-episode Book Podcasts.** Persisted generated podcasts in IndexedDB with an app-level background generation job manager that survives closing the Ask panel or navigating away, added measured audio duration tracking, upper-bound duration targets (`Up to 3 min`, `Up to 6 min`, `Up to 12 min`), multi-episode history with explicit Delete, and removed the redundant Settings > Book podcasts sub-view.
- **Knowledge Graph fixes and scale controls.** Fixed the solid-color single-node canvas bug by removing Books/Articles splitting from Graph mode and guarding tiny bounding boxes, fixed Obsidian-style individual node dragging on mouse and touch without panning the whole graph, and added connection density controls (`All`, `Strong`, `Core`) that thin edges without losing underlying relationships.
- **Text-first ingestion, Library classification, and Discover form fix.** Focused general ingestion on text articles, essays, EPUBs, and PDFs; stacked the Paste Article form vertically so placeholders never clip on Android; and added clear resource badges (`Article`, `PDF`) and filter pills in Library.
- **Annotated EPUB & deduplicated collection export.** Added `exportAnnotatedEpub` (preserving original EPUB bytes plus a `Vicaria Notes & Highlights` chapter) and `exportCollectionZip` (deduplicating books across multiple shelves with `manifest.json` and `annotations.md`).
- **Saved Prompts terminology & collapsible Deleted Books.** Renamed reusable prompt templates from "AI Skills" to "Saved prompts" in English and Spanish, and moved Deleted books into a clean collapsible section in Settings that appears only when deleted books exist.
- **Architecture & distribution docs.** Documented the Library-Wide Persistent AI Chat architecture, YouTube video-understanding feasibility, and Flathub offline source-build submission guide.

## 1.3.0 (2026-12-01)

- **Fixed Android sharing from Brave, YouTube, and Spotify.** Prioritized shared URLs in `EXTRA_TEXT` over attached browser preview thumbnails in `EXTRA_STREAM`, fixing the `Unsupported file: ...png` error when sharing YouTube videos or articles from Brave.
- **Unified multi-type content ingestion & clean source attribution.** Added dedicated Spotify podcast parsing (oEmbed, sponsor/sidebar stripping, structured topic chapters, and best-effort RSS `<podcast:transcript>` speaker parsing), YouTube caption/description fallback, tracking-parameter stripping, clean platform attribution links, and explicit content types (`book`, `pdf`, `article`, `video`, `podcast`, `post`) across Library and Ideas.
- **Natural TTS cadence, Lesson audio controls & voice everywhere.** Added natural breathing pauses between headings, paragraphs, and sentences in both Book reading aloud and Lessons; added a visible Play/Pause/Resume/Speed/Progress bar to Lessons; and added voice dictation to Lesson follow-up chat and Book Podcast custom direction.
- **Audio-first Book Podcasts with duration customization & real Android playback.** Upgraded `playPodcast` to use on-device Studio TTS (`speakNativeTts` + pre-synthesized gapless WAV audio with distinct M1/F1 voices in two-host mode) instead of broken WebView `speechSynthesis`; redesigned the podcast player as an audio-first card with Play/Pause/Resume, segment skip, speed, collapsible transcript, `~3 min` / `~6 min` / `~12 min` duration presets, and default settings in Settings > Book podcasts.
- **Unified Discover Suggested Readings & Highlights to Thoughts.** Merged Discover into one **Suggested Readings** collection of 14 verified, directly importable EPUBs (removed Frankenstein and external-only redirects), and added one-tap **Save as thought** on any highlight with source links back to the book.
- **Settings audit.** Removed the non-functional browser-only "Ask to keep my library" button and browser-eviction notice in favor of clean local storage status and Book podcast defaults.

## 1.2.9 (2026-12-01)

- **EPUB image integrity & vector preservation.** Added magic-byte MIME sniffing, case-insensitive and percent-decoded relative path resolution, inline `data:image` support, and sanitized inline `<svg>` vector diagram preservation, backed by SHA-256 byte-for-byte image integrity tests.
- **Canonical chapter & Table of Contents synchronization.** Tracked live `(section, block)` reading positions via `activeTocIndex` so the reader header subtitle, TOC active highlight, and Chapter Card always agree even when multiple subchapters share one EPUB spine section.
- **Mobile chapter navigation & horizontal swipe gestures.** Separated chapter arrow icons from ellipsis-truncated titles with 44px touch targets (eliminating left-arrow clipping on narrow phones) and added horizontal touch swipe gestures between chapters (disabled during text selection or wide tables/math).
- **Predictable Back button & overlay history.** Flattened top-level tab history so Back returns cleanly to Library instead of old unrelated tabs, pushed history for Settings sub-views so Back returns to Settings overview, and intercepted Back to close open reader drawers and full-screen Graph before leaving the screen.
- **Interactive Knowledge Graph upgrades.** Fixed the full-screen button styling so it never looks active when collapsed, added Obsidian-style node dragging, tuned mobile label collision avoidance, locked background scroll on full-screen expand, and made related nodes clickable inside the inspector to focus and zoom directly.
- **Scalable Thoughts & Lessons (Wiser) and continuous voice dictation.** Eliminated duplicate cards between Today and Daily Review, organized Wiser into Today, Saved thoughts, and Lessons tabs with instant search and progressive pagination for 365+ entries, and enabled continuous speech recognition with gentler Whisper silence trimming and noise suppression.

## 1.2.8 (2026-12-01)

- **Ideas crash fix & AI link suggestions.** Fixed the `null is not an object (evaluating 'h.current.show')` crash when switching between Mental models and Books in the Ideas graph, improved small-library node spacing, surfaced real AI errors, and fixed the desktop Codex CLI bridge (`--skip-git-repo-check` + stderr capture).
- **Android native sharing for books and web links.** Added direct `VicariaIncoming` Android WebView bridge, broadened `ACTION_SEND` MIME types (`text/plain`, `*/*`), and unified URL ingestion so sharing EPUBs, PDFs, YouTube talks, X threads, or essays directly to Vicaria imports cleanly with clear error feedback.
- **Interactive diagram zoom & cleaner layouts.** Added zoom in/out, pan, pinch-to-zoom, and reset controls to the diagram lightbox; fixed overlapping edge labels and node z-order in causal diagrams.
- **Explicit book vs. chapter scope.** Removed the ambiguous "The book so far" tab and subchapter card toggle in favor of explicit **This chapter**, **Entire book**, **Chapter card** (full chapter), and **Book podcast**.
- **Simplified Settings & voice AI skill creation.** Refactored Settings into an overview with dedicated views (`AI Skills`, `Thoughts and Lessons`, `On-Device Models`, `Appearance & Background`), eliminated duplicated headings, and added voice input (`Speak skill`) to AI skill creation.
- **Curated Discover.** Removed author-centric framing, expanded influential essays across disciplines, added officially free modern book recommendations with verified links, and removed coverless placeholder classics.
- **macOS signing workflow.** Added optional Apple Developer ID signing support (`APPLE_CERTIFICATE`, `APPLE_SIGNING_IDENTITY`) in GitHub Actions to preserve macOS Keychain ACLs across updates.

## 1.2.7 (2026-12-01)

- **Expanded Full-Screen Knowledge Graph & Mental Model Lattice.** Full-screen graph view with zoom/reset/search controls, Mental models vs. Books modes, cross-disciplinary concept hubs, and typed semantic links with AI suggestions.
- **Customizable Book Podcasts.** Full-book audio podcasts with Solo deep dive or Two-host dialogue, selectable tone, depth, and optional natural-language customization.
- **Multi-level chapter hierarchy, 10-language translation & reliability.** Fixed parent/subchapter scope resolution, added accessible SVG translate button, fixed VGZ1 lossless PDF decompression, and verified 3-device sync lifecycle and 5 to 100 book scalability.

## 1.2.4 (2026-12-01)

- **Android safe-area insets & selection dock.** Fixed status/navigation bar overlaps, added Android `selectionchange` bottom dock with lazy Dictionary/Translator, native `EXC1` QR pairing scanner, lossless `VGZ1` storage compression, annotated HTML export, Library shelves, zero-book fresh start, and YouTube/X/essay importing.

## 1.2.3 (2026-11-30)

- **Native iPad & iPhone `.ipa` build.** GitHub Releases now builds a native unsigned iOS/iPadOS app (`Vicaria-iOS.ipa`) on every release, ready to install locally on iPad and iPhone via SideStore or AltStore with a free Apple ID (no browser needed).

## 1.2.2 (2026-11-30)

- **Native Linux `.deb` and `.rpm` packages + smart installer.** Added native `.rpm` builds alongside `.deb` (zero FUSE 2 needed, full Applications menu and `.epub`/`.pdf` file-association integration). Upgraded `scripts/install.sh` to auto-install `.deb` on Ubuntu/Debian, `.rpm` on Fedora/RHEL/openSUSE, or a `.desktop`-integrated AppImage on other distros.
- **macOS Homebrew tap (`brew install --cask luisfpal/tap/vicaria`).** Zero Gatekeeper prompt on install.
- **Play-Store-ready signed Android `.aab`.** Built alongside the direct-download `.apk` on every release.
- **Native-only distribution.** Removed all browser/PWA installation paths and GitHub Pages workflows.

## 1.2.1 (2026-11-30)

- **Futuristic obsidian and electric AI blue 5-dot lattice icon everywhere.** Unified across desktop, Android, iOS, app header, quote cards, README, and store assets.
- **Verified in-app updates with live progress.** Fixed the bundled desktop updater public key (`tauri.conf.json`), surfaced manual update check errors instead of silent no-ops, added live download percentages, and made Settings > Check for updates install directly in one tap on Mac, Linux, and Android.
- **One-click direct downloads.** Removed the separate GitHub Pages download site and published stable direct-download filenames (`Vicaria-Mac-AppleSilicon.dmg`, `Vicaria-Mac-Intel.dmg`, `Vicaria-Android.apk`, `Vicaria-Linux.AppImage`, `Vicaria-Linux.deb`) on every release.

## 1.2.0 (2026-11-30)

- **Native in-app Android updates.** Install the APK once; future versions download with live progress and open Android's native package installer directly inside Vicaria (Settings > Check for updates, or quiet checks on launch). No third-party app manager needed.
- **Refreshed lattice-of-dots icon.** Restored the 5-dot V-lattice on a warm light background with deep navy, electric cobalt, and a vivid neon-ember focal dot across Mac, Linux, Android, iOS, and the download site.
- **Clearer download site.** Wrapped desktop and phone screenshots in native window and device frames and simplified the Android card to one download button.
- **Faster 1,000-book Ideas graph.** Tuned ForceAtlas2 Barnes-Hut layout slices and redraw cadence so large libraries settle cleanly even on modest hardware.

## 1.1.1 (2026-11-30)

- **Studio on-device voices and lock-screen playback.** Native 44.1 kHz neural TTS (Supertonic 3 ONNX) on Mac, Linux, and Android, paired with HTML audio WAV streaming, MediaSession lock-screen controls (-10s / +15s), Android foreground playback service, and saved listening positions with a 10-second rewind on resume.
- **Hands-free voice chat and spoken replies.** On-device multilingual Whisper STT with automatic English/Spanish switching, 1-tap Listen on AI answers and Wiser lessons, and a live "Talk to the book" overlay with barge-in.
- **Spaced-repetition Daily Review and life-domain archive.** Review highlights and saved thoughts on an SM-2 schedule inside Wiser, organize standalone nuggets under editable life domains (Wisdom, Psychology, Business, Investing, Health, Science, Character, Culture), and pull additional thoughts on demand.
- **Substack and web articles offline.** Paste any public Substack, newsletter, or essay URL (or paste text directly) in Discover to strip ads and save it as a clean offline EPUB with highlights, audio, and Ask.
- **1-tap PNG and social share cards.** Export any highlight, thought, nugget, or lesson as a 1080x1080 Obsidian, Paper, or Ink quote card or clean text for X, WhatsApp, or Telegram.
- **Smarter Ask and modular AI skills.** Semantic SVG diagrams (cause, process, cycle, map, compare, timeline, plot), verified verbatim quotes on Chapter Cards with 1-tap highlighting, highlight-to-Ask distillation ("Keep the lesson"), live ad-free web context (Wikipedia and DuckDuckGo), editable and deletable AI skills with a conversational Skill Creator, and automatic detection of signed-in desktop CLIs (`claude`, `codex`, `gemini`, `ollama`) plus smart API key auto-detection.
- **Discover and OS integration.** 1-tap native Gutenberg and Open Library downloads, Anna's Archive mirror switcher and EPUB-only filter, and OS "Open with Vicaria" for EPUB and PDF files on Mac, Linux, and Android.
- **App-wide Ambient Background Studio and refreshed neon V-graph icon.** Added Midnight, Ember, and Sage presets, an app-wide toggle with automatic WCAG AA contrast dimming, and a sharper faceted 5-node V-graph icon for Mac, Linux, Android, and iOS.
- **Untrusted-book security hardening.** Added zip-bomb protection, embedded SVG sanitization, strict CSP and tracker blocking on fixed-layout EPUBs, PDF.js XFA/remote-fetch lockdown, Rust SSRF and redirect-hop guards, Android incoming-intent size and magic-byte validation, and math-evaluator bounds.
- **Android in-app update check.** Settings > Check for updates now checks GitHub Releases directly on Android alongside Obtainium.

## 1.0.1 (2026-11-23)

- A rewrite of the app in TypeScript (`app/`), served at `/next/` next to the previous version while 1.0 is prepared.
  Libraries from 0.x move over with every book and highlight found again by its quote.
- Ask a book: answers quote the passages they came from. Works with OpenRouter (including sign in), DeepSeek, OpenAI,
  Anthropic, Google Gemini and xAI.
- Library: a thin bar under each book shows how far you have read.
- Ideas: a map of how your books connect, fast at 1,000 books.
- Listen: any book read aloud, with a voice that runs on your device.
- PDF support, including right-to-left text.
- Sync between devices by scanning a code; encrypted, peer to peer, with public relays as fallback.
- Desktop apps (Mac, Linux) and an Android app, all a Tauri shell around the same web app, with signed updates.
- Interface in English and Spanish.
- New icon and a Get page with the right download for your device.

## 0.x

The Python-in-the-browser version. See the git history of `book_reader/`.
