# Changelog

Notable changes for readers and contributors. Newest first. Versions follow `app/package.json`.

## 1.3.1 (2026-12-22)

- **Keep every sound playing across the app, with screen off.** Podcasts, Listen, and YouTube videos now keep playing
  when you browse other screens or lock your phone, controlled from a slim Now-Playing bar at the bottom. Starting a
  new sound cleanly hands off and stops the previous one.
- **Any playback speed, everywhere.** Replaced fixed speed cycles with a 0.05x speed slider and preset picker across
  YouTube videos, podcasts, Listen, and spoken AI replies, centered cleanly on phones and usable in Focus mode.
- **Spoken-language video transcripts and pinned video player.** Auto-caption language now takes priority over
  translation credits in video descriptions (so an English video with a Russian dub credit stays English). Playing
  videos stay pinned whole beneath the header while you scroll the transcript (without covering Ask, Contents, or
  Text drawers) and scroll away when paused, with a cleaner single-row control bar.
- **Resilient on-device transcript downloads.** Dropped connections, stalls, or low-memory kills now resume cleanly
  with Range requests and clearly report what went wrong if a download fails.
- **Plain-language Ask answers.** Every answer now explains technical terms and references in passing the first time
  they appear, removing the separate Explain the jargon card.

## 1.3.0 (2026-12-22)

- **Podcasts you can ask.** Share a Spotify or Apple Podcasts episode to Vicaria and it plays the show's own audio
  file in the reader, with speed, skips, resume and the screen off. The transcript comes from the publisher when
  the feed has one; otherwise the Android and desktop apps write it on the device, with no key and no account, in
  25 languages (NVIDIA's Parakeet, a 660 MB download once; a long episode takes minutes, not hours). Ad reads are left out of the text, and an AI you have connected also catches the ones that never say
  "sponsor" and spells the names the recognizer only heard. Tap a time to hear that moment; Ask's answers cite
  times too and read through misheard words. Spotify's short share links work as well.
- **One copy of everything.** Saving a link that is already in your library keeps a single copy: the fresh one
  takes over the old one's highlights, notes, chats and settings. Duplicates saved before merge on their own.
- **Fewer plugs.** Show notes and video descriptions leave out "my new book", "grab it here" and discount codes.
- **Install on iPad and iPhone in a minute.** Open luisfpal.github.io/vicaria in Safari and add it to the Home
  Screen: no account, nothing to renew, and it updates itself. The full app is still there through AltStore, now
  with Vicaria's own icon instead of the default one.
- **The Home Screen app saves links from any site,** including the ones that block web pages. A podcast, or a video
  whose transcript YouTube keeps from web pages, is saved for it by Vicaria on a paired phone or computer and
  arrives a moment later. Pairing codes paste cleanly even with quotes or a message around them, and the iPhone no
  longer zooms into the code field.
- **iPad and iPhone open links and sign in.** Open original, Get a key and Continue with ChatGPT did nothing on iOS;
  links now open in Safari and the ChatGPT sign-in opens in a Safari sheet over the app. A
  [step-by-step guide](docs/install-ios.md) shows how to install Vicaria with AltStore.
- **Sign in with ChatGPT follows OpenAI's rules:** the button reads Continue with ChatGPT, and Ask shows when it
  uses your plan, with a link to manage its usage.
- **Discover's essays are for everyone.** Programming and machine learning pieces gave way to Bezos's letters,
  Munger's talks, Eric Jorgenson, Morgan Housel, Jason Roberts on luck and others with a record behind them.
- **Graph names never overlap.** Each name in the Ideas graph takes the free side of its dot, or waits for zoom.
- **Gemini keys made after Google retired 2.5 Flash work again** for Ask and video transcripts.
- **The Studio voice reads in the browser too,** in 31 languages, with the same eight voices as the desktop and
  Android apps. It takes over from the device voice at the next sentence, so the switch has no pause.
- **A dropped download says so.** After a lost connection the bar showed nothing while the voice kept downloading;
  it now shows the progress, or the retry with a button.
- **New license.** From this version Vicaria is source-available under the PolyForm Noncommercial License 1.0.0:
  free for personal use, study and noncommercial organizations, with a commercial license for companies
  ([LICENSING.md](LICENSING.md)). Versions up to 1.2.0 keep the AGPL.

## 1.2.0 (2026-12-21)

- **Every YouTube video plays inside Vicaria.** A video whose owner turned off embedding opens as YouTube's own
  page in a Vicaria overlay on Android or a trimmed window on desktop, with no feed, and closes itself at the end.
  Ask on a video cites times you can tap to seek.
- **Sound keeps going with the screen off.** Videos, the overlay and Listen keep playing on a locked phone, the
  lock screen and headset keys control them, and only one sound plays at a time.
- **Listen starts sooner.** Speech begins at the first natural pause of the opening sentence and the voice loads
  before you press Listen: about half a second instead of two. Reading carries on into the next chapter.
- **Mental models you can learn from.** Each of the 81 models opens to how it works, where it misleads, a real
  example and a question to ask of your own life, in English and Spanish.
- **X posts saved whole.** Articles keep links, formatting and pictures; slide posts fill the phone's width with
  their words behind Text; quoted videos and photos come along.
- **Discover lists 99 essays** by Graham, Altman, Amodei, Gwern, Collison and others, grouped by writer.
- **Markdown export for note apps.** Each book exports with front matter (title, author, kind, source) and links to
  the mental models you tied to each highlight, ready for Obsidian and similar tools.
- **Fixes.** The Ideas graph fills a phone's screen and keeps every name inside it; diagrams no longer overlap on
  a phone; the header is solid on Android; sharing a link you already saved opens the saved copy at once; search
  hits land below the toolbar; transcripts load more reliably.

## 1.1.1 (2026-12-20)

- **Android YouTube playback and Spanish caption accuracy.** Fixed Android WebView blocking YouTube embeds (`net::ERR_BLOCKED_BY_RESPONSE`), removed Android's default green bugdroid video poster, added strict referrer policy, and improved caption track selection so Spanish and other non-English videos no longer fall back to alphabetically-first Arabic captions or flip UI chrome backwards.
- **Zero raw diagram JSON in AI chat.** Normalized model-emitted graph JSON blocks (`concept`, `nodes`, `edges`) into crisp semantic SVG diagrams and suppressed unparseable diagram fences so raw JSON never leaks into reader replies.
- **Cleaner mobile Library Chat and media controls.** Fixed mobile Library Chat viewport height and safe-area padding so the header never overlaps the top bar and the composer sits cleanly above Android navigation buttons; moved mobile Rename/Delete actions into the Chats drawer; replaced system-emoji Play/Pause/Stop icons with crisp monochrome SVGs; and enlarged the distraction-free YouTube video stage.
- **README visual polish.** Added an explicit Download call-to-action with crisp local platform icons and replaced the fixed-width ASCII diagram with responsive light and dark SVG architecture diagrams.

## 1.1.0 (2026-12-20)

- **Personal Clips and 1,000+ photo gallery.** Under Places > Clips, save standalone phrases, quotes, notes, and
  screenshots or photos without cluttering your Library. Import hundreds of images at once from your gallery, paste
  screenshots directly, drag and drop onto the app, or share images from Android's share sheet. Images are compressed
  and deduplicated locally, rendered through a viewport-aware thumbnail cache, grouped by similarity, optionally
  transcribed and auto-tagged with AI, and exportable as individual images or ZIP archives.
- **Unified Daily Review, Clips Revisit, and Apply.** One synced spaced-repetition queue now resurfaces highlights,
  saved phrases, gallery photos, and mental models in calm five-card sessions with date-seeded variety, kind
  interleaving, and per-session photo limits. Cards open directly (with an opt-in Recall toggle), support Again / Keep
  / Done (with Undo) and a non-penalizing Later snooze, and add a collapsed one-tap Apply field for If/Then behavior
  commitments. Accessible from the Library daily card, Wiser > Today, and Places > Clips > Revisit.
- **Ask across your whole library.** Ideas now includes a multi-thread Library Brain chat that draws across all your
  books, articles, highlights, clips, and mental models, supports Saved prompts, connects to natural voice conversation
  and full-book audio podcasts, and lets you switch thinkers or lenses per thread.
- **Distraction-free YouTube video learning and spoken AI summaries.** Save YouTube talks to watch cleanly inside
  Vicaria with background audio playback, searchable and highlightable transcripts, and timestamped AI Q&A. Tap Listen
  on any AI summary or answer (in YouTube talks, books, Chapter Cards, Library Brain, Model Studio, or Wiser lesson
  chats) to hear it aloud with pause/resume, speed controls, progress, clean timestamp stripping, and background
  lock-screen playback.
- **Windows builds, Gemini voices, and OpenRouter sign-in.** Release tags now build a signed Windows installer
  (`Vicaria-Windows.exe`) alongside Mac, Linux, Android, and experimental iOS. Settings adds optional Gemini natural
  voices, one-tap OpenRouter OAuth sign-in, and unlimited custom photo backgrounds with automatic WCAG contrast
  protection.
- **Visual and reading polish.** Tightened copy across Wiser, Clips, and Settings; fixed Saved prompts layout,
  Appearance photo swatch alignment, and Thoughts & lessons persistence; expanded the thinker engine and improved
  sentence-level narration flow.

## 1.0.5 (2026-12-15)

- **Unlimited People in Settings with cleaner UI.** Removed the 40-person cap in Settings > Thoughts and lessons, added
  case/accent-insensitive deduplication with clear feedback, cleaned noisy library author suggestions, and collapsed
  long lists behind a compact **Show all / Show fewer** toggle.
- **Knowledge Graph reliability and organization.** Guaranteed unique concept and discipline nodes across all tag
  casings and modes (no duplicate hubs), fixed pinch/zoom straight-line collapse with square bounding-box and camera
  guards, enabled smooth two-finger rotation, fixed the dark-mode fullscreen close button, and added relation-filtered
  **Accepted connections** with jump-to-graph and remove controls.
- **Richer Ideas List and cleaner book starts.** Ideas > List now labels group counts clearly (`4 items`), opens an
  inline preview card showing each book's connected mental models, linked books, highlights, and **See in Graph / Open**
  actions, and skips front-matter disclaimers/copyright pages when opening a book.
- **Full Table of Contents in AI repair and Lesson audio ring.** AI chapter repair preserves the complete structural
  TOC while keeping chapter-level AI focused on real chapters. Lesson audio playback now displays a circular SVG
  percentage progress ring.

## 1.0.4 (2026-12-15)

- **Broken chapter lists repaired automatically and with AI.** Books with a single "Start" TOC entry (such as some
  editions of *The Art of War*) now recover chapters from body headings and split cleanly; aphorism-numbered books (such
  as Nietzsche's *Más allá del bien y del mal*) no longer shatter into numbered fragments. The Contents drawer also adds
  an optional **Repair chapters** action powered by your connected AI.
- **Unified Mental Models lattice and Discipline view.** Mental models from the Ideas tree now appear directly in the
  Knowledge Graph with two-way links, deeper AI link discovery, AI-proposed new models and disciplines, clickable Q&A on
  every model, and a **By model / By discipline** toggle to view the lattice clustered by discipline.
- **Full X Articles, offline carousels, and Vision slide notes.** Saving an X post or X Article keeps full formatted
  prose, quoted posts, and compressed offline carousel images (around 10x smaller for phones). With a Vision AI
  provider connected, slide text and diagrams are transcribed into searchable, highlightable captions.
- **First-principles TL;DR and follow-up chips in Ask.** Ask now offers a one-tap **First-principles TL;DR** summary and
  clickable follow-up question chips below each answer inside your saved per-book conversation.
- **Remember the Mental Model in daily review.** Tied mental models now enter Wiser's SM-2 spaced-repetition deck
  alongside your highlights and thoughts, with active recall before revealing the principle and your passages.
- **Neutral Spanish voices and mobile polish.** Spanish narration prefers neutral Latin American voices whenever
  installed. On phones, the Listen bar stays on one clean row, generated covers avoid mid-word breaks, and the graph
  constellation has improved spacing and readability.

## 1.0.3 (2026-12-10)

- **Isolated chapters for multi-chapter EPUBs.** Books that pack several chapters into one spine file (such as Project
  Gutenberg's *Autobiography of Benjamin Franklin*) now split at chapter boundaries so every chapter opens on its own
  page and Next/Previous advance one chapter at a time.
- **Listen resumes where you left off.** Pausing or stopping mid-essay and tapping Listen again now resumes at your
  saved spot (with a short rewind after a break) instead of restarting from sentence one. Tapping the Listen button
  while paused resumes directly.
- **On-the-spot voice picker and preview.** Pick a voice right from the Listen bar without leaving the book, and tap
  Preview to hear any voice before selecting it (in both the Listen bar and Settings).
- **Dynamic Ideas tree.** Add your own disciplines and mental models right in the Ideas tree; your custom models sync
  across devices and are included when the AI suggests connections to your highlights.

## 1.0.2 (2026-12-09)

- **Sign in with ChatGPT.** In the desktop and Android apps, sign in with your ChatGPT plan in Settings and ask the
  book with no API key. Tokens stay in one local file on the device and never reach the web layer. API keys remain
  available right underneath.
- **Grok on computers.** On Mac and Linux, Vicaria now detects a signed-in Grok CLI alongside Claude, Codex, Gemini
  and Ollama.
- **New first-launch picks.** First launch offers Paul Graham's *How to Do Great Work*, Marcus Aurelius' *Meditations*
  and Seneca's *On the Shortness of Life*, in English and Spanish, cleanly formatted from the first sentence to the
  last.
- **Cleaner made-up covers.** Generated covers size their title so the longest word fits without awkward mid-word
  breaks.

## 1.0.1 (2026-12-09)

- **Videos as transcripts.** In the desktop and Android apps, a YouTube link is saved as the talk's transcript, in
  the language spoken, read as prose (no timestamps or "(Laughter)" for the voice to read out), with the speaker as
  author. A video without captions is refused rather than saved as its description. Podcast links are not saved yet.
- **Where your passages disagree.** Under a mental model whose passages come from two or more books or articles, ask
  which ones pull against each other; each pair comes with one sentence naming what each source holds.
- **The catalog to learn.** Before anything is tied, the Ideas tree opens each discipline on its models and what each
  one means, and its search looks through the catalog.
- **Saved pages are the text.** A Wikisource or Wikipedia page keeps its text and footnotes without the wiki's
  header, edit links and page numbers; advertising lines and lists of translations are dropped. Self-Reliance in
  Discover now comes from Wikisource.
- **Phones.** Discover no longer opens the keyboard on every visit; highlights shown in Ideas and Wiser drop the
  page's footnote numbers.

## 1.0.0 (2026-12-09)

The first public release.

- **Read what you bring.** DRM-free EPUBs and PDFs, and articles saved from a link or pasted as text. Discover finds
  free books on Project Gutenberg, Open Library and Wikisource (English and Spanish) and adds them in one tap. Every
  file is checked before it opens: zip bombs are refused, and scripts and remote trackers are removed.
- **Listen.** An on-device voice reads at audiobook pace and lights each sentence as it is spoken, with controls on
  the lock screen. Read along listens while you read aloud and marks the word you stumbled on.
- **Mark and find.** Highlights in named colours, notes, sticky notes, bookmarks and tags. Places gathers them across
  the library.
- **Ideas.** Tie a passage to one of 81 mental models in 10 disciplines, or to a model of your own, and the tree shows
  what you read under each idea, from every book and article. An AI can suggest ties from your highlights; each stays
  a suggestion until you keep it. The graph shows the tags your reading shares.
- **Ask the book.** Answers cite the passages they come from, and a tap opens the page. Chapter cards, a short
  podcast about a book, live voice conversation, translation of a chapter, and look up on any word. AI is optional:
  an API key from OpenRouter, DeepSeek, OpenAI, Anthropic, Google or xAI, or on a computer the Claude, Codex or
  Gemini app you are already signed in to, or Ollama.
- **Wiser.** A daily thought from your own highlights, short lessons on a mental model, and highlights that come
  back as questions days later.
- **Your devices, no account.** Scan a code to pair a phone, tablet and computer; changes go directly between them,
  or wait encrypted on public relays. Backups and an annotated EPUB export keep your notes yours.
- **Every screen in English and Spanish**, and every item named for what it is: a book, an article, a PDF.
