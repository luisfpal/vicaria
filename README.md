<p align="center"><img src="docs/media/icon.png" width="96" height="96" alt="Vicaria logo"></p>

<h1 align="center">Vicaria</h1>

<p align="center"><strong>A reader for books and articles that reads to you, answers from the text, and helps you keep what you learn.</strong></p>

<p align="center">
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Mac-AppleSilicon.dmg">Mac (Apple Silicon)</a> ·
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Mac-Intel.dmg">Mac (Intel)</a> ·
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

Vicaria is a free, open-source app for reading EPUB books, PDFs and articles you save from the web, on Mac,
Android and Linux. Your library lives on your devices. There is no account and nothing to pay. The interface is in
English and Spanish.

## What you can do with it

**Listen while the words light up.** Press **Listen** and an on-device voice reads at audiobook pace, lighting each
sentence as it is spoken. Tap any sentence to jump there. Out on a walk, **Save** keeps the sentence you just heard
as a highlight. The voice skips menus, share buttons, footnote numbers and copyright lines.

**Read aloud yourself.** Tap **You read** and read the highlighted sentence out loud. Vicaria listens, tells you
when you got it, and marks the word you stumbled on, with a button to hear it. It was made for children learning to
read and for anyone who wants practice.

**Ask the book.** Ask a question and the answer cites the passages it used; tap a citation to go to the page. Choose
**Explain** to get the answer straight away, or **Think it through** and Vicaria points you to the right passage and
asks you a question first, then fills in what you missed. At the end of a chapter it can ask you to say what the
chapter was about in one sentence and show you what you left out. You can type or speak anywhere it asks.

**Keep what you read.** Highlight, tag and write notes in books and articles alike. **Places** gathers them across
the library. In **Wiser**, your highlights come back days later as a question before you see the passage again, and
a daily thought is drawn from what you marked. Export your notes as an annotated EPUB at any time.

**See what you learned across everything you read.** In **Ideas**, tie a passage to one of 81 mental models in 10
disciplines (incentives, compounding, habit loops, what is in our control) or to a model you name yourself. The tree
then shows, under each idea, your passages from every book and article. An AI can suggest ties from your highlights;
each one stays a suggestion until you keep it. The graph shows the tags your reading shares.

**Find something to read.** **Discover** searches Project Gutenberg, Open Library and Wikisource, in English and
Spanish, and adds a book in one tap. Paste a link to save an essay or a newsletter as a clean, offline article, or, in the apps, a YouTube talk
as its transcript.

New to Vicaria? The first screen offers Paul Graham's *How to Do Great Work*, Marcus Aurelius' *Meditations* and
Seneca's *On the Shortness of Life*. Tap one to read it, or press **Listen**.

## AI, only if you want it

Reading, listening, highlights and sync need no AI. For questions about a book, pick one in **Settings**:

- In the desktop and Android apps, **Sign in with ChatGPT** and ask with the ChatGPT plan you already pay for. No key
  needed.
- On a computer, Vicaria finds the Claude, Codex, Gemini or Grok command-line app you are already signed in to, or
  Ollama, and uses that, with a menu of the models your plan includes. No key needed.
- On any device, paste an API key from OpenRouter, DeepSeek, OpenAI, Anthropic, Google or xAI. Vicaria lists the
  models your key can use.

Requests go from your device to the provider you chose, with only the passages the question needs.

## Privacy

Books, highlights, notes and keys are stored on your device. Vicaria has no server. To sync two of your devices,
scan a QR code from one with the other: they connect directly, and when they cannot, the changes wait encrypted on
public Nostr relays for up to 30 days. Only the devices that scanned your code can read them. The full list of
network calls is on the Privacy page in Settings.

Books you open are checked before they open: zip bombs are refused, and scripts and remote trackers in EPUBs and
PDFs are removed.

## Install

| Device | File | Updates |
|---|---|---|
| Mac | [Apple Silicon .dmg](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Mac-AppleSilicon.dmg) or [Intel .dmg](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Mac-Intel.dmg), or `brew install --cask luisfpal/tap/vicaria` | Inside the app |
| Android | [Vicaria-Android.apk](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Android.apk) | Inside the app |
| Ubuntu, Debian | [Vicaria-Linux.deb](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.deb) | Download the new `.deb` |
| Fedora, RHEL | [Vicaria-Linux.rpm](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.rpm) | Download the new `.rpm` |
| Other Linux | [Vicaria-Linux.AppImage](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.AppImage) | Inside the app |

The Mac app is not notarized yet. With Homebrew it opens normally. With the `.dmg`, macOS blocks the first launch:
open System Settings, then Privacy & Security, and choose **Open Anyway** once. On Android, your browser asks once
for permission to install the APK; later updates install from inside Vicaria.

An unsigned iPad and iPhone build ([Vicaria-iOS.ipa](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-iOS.ipa))
can be sideloaded with SideStore or AltStore. It is experimental.

## Known limits

- No Windows build yet, and no App Store or Google Play listing yet.
- Books with DRM cannot be opened. DRM-free EPUBs and PDFs, and the free classics in **Discover**, work.
- Scanned PDFs (pages that are only images) can be read and highlighted, but not searched, read aloud or asked about.
- The first PDF needs a connection once to fetch the PDF renderer (about 650 KB).
- Read along and dictation download a speech model the first time you use them.
- A YouTube link is saved as the video's transcript in the desktop and Android apps, when the video has captions.
  Podcast links are not saved yet.

## Build

The apps are a TypeScript and Preact app (`app/`) inside a [Tauri](https://tauri.app) shell (`app/src-tauri`).

```bash
cd app
npm ci
npm test                 # unit tests
npx tauri build          # Mac or Linux app
npx tauri android build --apk --target aarch64
```

[Contributing](CONTRIBUTING.md) · [Architecture](docs/ARCHITECTURE.md) · [Releasing](docs/RELEASING.md) · [Distribution](docs/DISTRIBUTION.md) · [Stored data and migrations](docs/MIGRATIONS.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

## License

Copyright © 2026 Luis Palacios. Licensed under the [GNU Affero General Public License v3.0 or later](LICENSE). See
[TRADEMARK](TRADEMARK.md) for the name and logo.
