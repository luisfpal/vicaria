<p align="center"><img src="docs/media/icon.png" width="96" height="96" alt="Vicaria logo"></p>

<h1 align="center">Vicaria</h1>

<p align="center"><strong>A local-first reader for books, essays, YouTube talks, and your own saved clips that reads aloud, answers across your library, and brings ideas back until they stick.</strong></p>

<p align="center">
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Mac-AppleSilicon.dmg">Mac (Apple Silicon)</a> ·
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Mac-Intel.dmg">Mac (Intel)</a> ·
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Windows.exe">Windows</a> ·
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Android.apk">Android</a> ·
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.deb">Ubuntu and Debian</a> ·
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.rpm">Fedora</a> ·
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.AppImage">Other Linux</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/ask-desktop-dark.jpg">
    <img src="docs/media/ask-desktop-light.jpg" alt="Vicaria open on Meditations, with an answer that cites the passages it came from" width="880">
  </picture>
</p>

Vicaria is a free, open-source app for reading EPUB books, PDFs, saved web articles, and YouTube talks on Mac,
Windows, Android, and Linux. Your library, highlights, clips, and notes live on your devices. There is no account and
nothing to pay. The interface is in English and Spanish.

## What you can do with it

**Listen while the words light up.** Press **Listen** and an on-device voice reads at audiobook pace, lighting each
sentence as it is spoken. Tap any sentence to jump there, and pause or resume without losing your place. Out on a walk,
**Save** keeps the sentence you just heard as a highlight. You can also turn a book into a spoken podcast or choose
optional cloud voices in **Settings**.

**Read aloud yourself.** Tap **You read** and read the highlighted sentence out loud. Vicaria listens, tells you
when you got it, and marks the word you stumbled on, with a button to hear it. It was made for children learning to
read and for anyone who wants practice.

**Ask one book, or your whole library.** Inside a book, ask a question and the answer cites the passages it used; tap
a citation to jump straight to the page. Choose **Explain** for a direct answer, or **Think it through** so Vicaria
points you to the passage and asks you a question first. In **Ideas**, ask across your entire library of books,
articles, highlights, clips, and mental models in saved threads, use your own **Saved prompts**, or switch to voice
conversation. You can type or speak anywhere it asks, and tap **Listen** on any AI summary or answer (including
YouTube video summaries) to hear it aloud with pause, speed controls, and background playback.

**Save phrases and hundreds of photos in Clips.** Under **Places**, **Clips** holds standalone phrases, quotes, notes,
and screenshots or photos without cluttering your Library. Drop, paste, share from your phone's gallery, or import
hundreds of images at once; they are compressed and deduplicated locally, grouped by similarity, optionally transcribed
or tagged with AI, and exportable back to your device at any time.

**Revisit what you save until it changes what you do.** Highlight, tag, and write notes in books and articles alike.
In **Wiser** and via **Revisit** in **Clips**, a short five-card **Daily review** brings back your highlights, saved
phrases, gallery photos, and mental models on a spaced-repetition schedule. Cards open directly for calm reading, with
an optional **Recall** toggle for active recall and one-tap **Apply** to write a concrete action you will try today.
Export your notes as an annotated EPUB at any time.

**Build a lattice of mental models.** In **Ideas**, tie passages to 81 mental models across 10 disciplines (incentives,
compounding, habit loops, what is in our control) or add your own models and disciplines. Browse by tree, list, or an
interactive graph clustered by model or discipline, with optional AI link suggestions that stay suggestions until you
accept them.

**Find books, essays, and YouTube talks.** **Discover** searches Project Gutenberg, Open Library, and Wikisource in
English and Spanish and adds books in one tap, alongside curated essays. Paste a link to save an essay, X post, or
newsletter offline, or save a YouTube link to watch cleanly in the app with background audio, searchable transcripts,
highlights, and timestamped questions.

**Make it yours.** Pick Light, Sepia, or Dark themes, or add your own background photos in **Settings** with automatic
contrast protection so text stays readable.

New to Vicaria? The first screen offers Paul Graham's *How to Do Great Work*, Marcus Aurelius' *Meditations*, and
Seneca's *On the Shortness of Life*. Tap one to read it, or press **Listen**.

## AI, only if you want it

Reading, listening, highlights, clips, daily review, and sync need no AI. When you want questions, lessons, podcasts,
or image text extraction, pick one in **Settings**:

- In the desktop and Android apps, **Sign in with ChatGPT** and ask with the ChatGPT plan you already pay for. No key
  needed.
- On a computer, Vicaria finds the Claude, Codex, Gemini, or Grok command-line app you are already signed in to, or
  Ollama, and uses that, with a menu of the models your plan includes. No key needed.
- On any device, sign in with OpenRouter or paste an API key from OpenRouter, DeepSeek, OpenAI, Anthropic, Google, or
  xAI. Vicaria lists the models your key can use.

Requests go straight from your device to the provider you chose, with only the passages the question needs.

## Privacy

Books, highlights, clips, notes, and keys are stored on your device. Vicaria has no server. To sync two of your
devices, scan a QR code from one with the other: they connect directly, and when they cannot, the changes wait
encrypted on public Nostr relays for up to 30 days. Only the devices that scanned your code can read them. The full
list of network calls is on the Privacy page in **Settings**.

Books you open are checked before they open: zip bombs are refused, and scripts and remote trackers in EPUBs and
PDFs are removed.

## Install

| Device | File | Updates |
|---|---|---|
| Mac | [Apple Silicon .dmg](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Mac-AppleSilicon.dmg) or [Intel .dmg](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Mac-Intel.dmg), or `brew install --cask luisfpal/tap/vicaria` | Inside the app |
| Windows | [Vicaria-Windows.exe](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Windows.exe) | Inside the app |
| Android | [Vicaria-Android.apk](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Android.apk) | Inside the app |
| Ubuntu, Debian | [Vicaria-Linux.deb](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.deb) | Download the new `.deb` |
| Fedora, RHEL | [Vicaria-Linux.rpm](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.rpm) | Download the new `.rpm` |
| Other Linux | [Vicaria-Linux.AppImage](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.AppImage) | Inside the app |

The Mac app is not notarized yet. With Homebrew it opens normally. With the `.dmg`, macOS blocks the first launch:
open **System Settings**, then **Privacy & Security**, and choose **Open Anyway** once. On Windows, SmartScreen may
warn once on an unsigned installer. On Android, your browser asks once for permission to install the APK; later updates
install from inside Vicaria.

An unsigned iPad and iPhone build ([Vicaria-iOS.ipa](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-iOS.ipa))
can be sideloaded with SideStore or AltStore. It is experimental.

## Known limits

- No App Store, Google Play, or Microsoft Store listing yet.
- Books with DRM cannot be opened. DRM-free EPUBs and PDFs, and the free classics in **Discover**, work.
- Scanned PDFs (pages that are only images) can be read and highlighted, but not searched, read aloud, or asked about.
- The first PDF needs a connection once to fetch the PDF renderer (about 650 KB).
- Read along and dictation download a speech model the first time you use them.
- Saving a YouTube talk's transcript requires captions on the video; podcast feed links are not saved yet.
- Extracting text from image clips needs a vision-capable AI model in **Settings**.

## Build

The apps are a TypeScript and Preact app (`app/`) inside a [Tauri](https://tauri.app) shell (`app/src-tauri`).

```bash
cd app
npm ci
npm test                 # unit tests
npx tauri build          # Mac, Windows, or Linux app
npx tauri android build --apk --target aarch64
```

[Contributing](CONTRIBUTING.md) · [Architecture](docs/ARCHITECTURE.md) · [Releasing](docs/RELEASING.md) · [Distribution](docs/DISTRIBUTION.md) · [Stored data and migrations](docs/MIGRATIONS.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

## License

Copyright © 2026 Luis Palacios. Licensed under the [GNU Affero General Public License v3.0 or later](LICENSE). See
[TRADEMARK](TRADEMARK.md) for the name and logo.
