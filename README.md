<p align="center"><img src="docs/media/icon.png" width="96" height="96" alt="Vicaria logo"></p>

<h1 align="center">Vicaria</h1>

<p align="center"><strong>Read a book, ask it anything, keep what it taught you.</strong></p>

<p align="center">
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Mac-AppleSilicon.dmg">
    <img src="https://img.shields.io/badge/Mac-Apple_Silicon_.dmg-0ea5e9?style=for-the-badge&logo=apple&logoColor=white&labelColor=0b0d14" alt="Download for Mac (Apple Silicon)">
  </a>
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Android.apk">
    <img src="https://img.shields.io/badge/Android-APK-0ea5e9?style=for-the-badge&logo=android&logoColor=white&labelColor=0b0d14" alt="Download for Android (APK)">
  </a>
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.deb">
    <img src="https://img.shields.io/badge/Linux-Ubuntu_%2F_Debian_.deb-0ea5e9?style=for-the-badge&logo=ubuntu&logoColor=white&labelColor=0b0d14" alt="Download for Ubuntu and Debian (.deb)">
  </a>
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.rpm">
    <img src="https://img.shields.io/badge/Linux-Fedora_%2F_RHEL_.rpm-0ea5e9?style=for-the-badge&logo=fedora&logoColor=white&labelColor=0b0d14" alt="Download for Fedora and RHEL (.rpm)">
  </a>
</p>

<p align="center">
  More direct downloads:
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Mac-Intel.dmg">Mac Intel (.dmg)</a> ·
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-iOS.ipa">iPad &amp; iPhone (.ipa)</a> ·
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.AppImage">Linux AppImage</a> ·
  <a href="https://github.com/luisfpal/vicaria/releases/latest">All releases</a>
</p>

<p align="center">
  <sub>Mac Homebrew (zero Gatekeeper prompt): <code>brew install --cask luisfpal/tap/vicaria</code></sub>
</p>

<p align="center">
  <sub>Free and open source (AGPL-3.0). Native local apps for Mac, Android, and Linux. No browser install, no account, no ads, no server of ours. Updates install inside the app.</sub>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/ask-desktop-dark.jpg">
    <img src="docs/media/ask-desktop-light.jpg" alt="Vicaria open on Meditations: highlighted passages, and an answer that cites the passages it came from" width="880">
  </picture>
</p>

## What it does

- **Ask the book, with page citations.** Answers quote the passages they used, and a tap jumps to the page. By default only what you have already read is sent, so nothing is spoiled. Includes chapter cards with verified quotes, semantic SVG diagrams, math rendering, and editable AI skills.
- **Keep and review what you learn.** Highlight in six named colours, add margin notes, or capture standalone nuggets by life domain. Daily Review brings highlights and nuggets back on a spaced-repetition schedule, and the Ideas graph shows how your books connect.
- **Listen offline, even with the screen locked.** Any book or saved essay reads aloud with on-device studio voices (44.1 kHz neural TTS on desktop and Android) and lock-screen media controls, plus hands-free voice chat with on-device Whisper dictation.
- **Books, PDFs, and web articles in one shelf.** Open any DRM-free EPUB or PDF, search Standard Ebooks, Open Library, Project Gutenberg, or Anna's Archive, or paste a Substack or web article link to strip ads and read it offline like a book.
- **Share clean quote cards.** Export any highlight, daily thought, nugget, or lesson as a crisp PNG quote card (Obsidian, Paper, or Ink) or clean text.
- **Yours alone, hardened for untrusted files.** Books, notes, and keys stay on your device. Sync directly between devices by scanning a code (end-to-end encrypted). Every imported EPUB and PDF is checked for zip bombs, active scripts, and remote tracking pixels before opening.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/library-desktop-dark.jpg">
    <img src="docs/media/library-desktop-light.jpg" alt="A library of 29 books with covers and reading progress" width="48%">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/wiser-desktop-dark.jpg">
    <img src="docs/media/wiser-desktop-light.jpg" alt="Wiser: today's thought, spaced-repetition daily review, life domains, and lessons" width="48%">
  </picture>
</p>
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/share-desktop-dark.jpg">
    <img src="docs/media/share-desktop-light.jpg" alt="One-tap quote card export in Obsidian, Paper, and Ink styles" width="48%">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/ideas-desktop-dark.jpg">
    <img src="docs/media/ideas-desktop-light.jpg" alt="Ideas: a map of how 29 books connect through the ideas you tagged" width="48%">
  </picture>
</p>
<p align="center">
  <img src="docs/media/library-phone-light.jpg" alt="The library on a phone" width="15%">
  <img src="docs/media/reader-phone-light.jpg" alt="Reading on a phone, with highlights" width="15%">
  <img src="docs/media/ask-phone-light.jpg" alt="An answer on a phone that cites its passages" width="15%">
  <img src="docs/media/wiser-phone-light.jpg" alt="Daily review and lessons on a phone" width="15%">
  <img src="docs/media/listen-phone-light.jpg" alt="Offline narration on a phone" width="15%">
</p>

<sub>Screenshots show a 29-book demo library from Standard Ebooks with real DeepSeek answers. Rebuild it with `app/e2e/demo-seed.mjs`; see `docs/media/demo-state/README.md`.</sub>

## Download

| Device | Simplest install | Updates |
|---|---|---|
| **Mac** | `brew install --cask luisfpal/tap/vicaria` (zero Gatekeeper prompt), or [Apple Silicon .dmg](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Mac-AppleSilicon.dmg) / [Intel .dmg](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Mac-Intel.dmg) | Automatic inside the app (signed) |
| **Linux (Ubuntu / Debian)** | [Vicaria-Linux.deb](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.deb) (native app menu, zero FUSE needed) | Via `.deb` or switch to AppImage |
| **Linux (Fedora / RHEL)** | [Vicaria-Linux.rpm](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.rpm) (native app menu, zero FUSE needed) | Via `.rpm` or switch to AppImage |
| **Linux (other distros)** | [Vicaria-Linux.AppImage](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.AppImage) (portable) | Automatic inside the app (signed) |
| **Android** | [Vicaria-Android.apk](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Android.apk) | Inside the app (**Settings > Check for updates** or on launch) |
| **iPad & iPhone** | [Vicaria-iOS.ipa](https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-iOS.ipa) (install via [SideStore](https://sidestore.io) or [AltStore](https://altstore.io) with a free Apple ID) | Re-install new `.ipa` via SideStore / AltStore |

**One-line installer for Mac and Linux (auto-picks `.deb`, `.rpm`, or desktop-integrated AppImage on Linux; zero Gatekeeper prompt on Mac):**

```bash
curl -fsSL https://raw.githubusercontent.com/luisfpal/vicaria/main/scripts/install.sh | sh
```

The Mac app is ad-hoc signed, so Homebrew (`brew install --cask luisfpal/tap/vicaria`) or the Terminal command above opens it with zero Gatekeeper warning. With the `.dmg`, open **System Settings > Privacy & Security** and choose **Open Anyway** once. On Android, your browser asks once to allow installing the APK; after that, future updates download and open the installer directly inside Vicaria.

## Books and articles

A classic is ready on your shelf the first time you open Vicaria. **Discover** searches Standard Ebooks, Open Library, Project Gutenberg, and Anna's Archive, or add any DRM-free EPUB or PDF from your device ("Open with Vicaria" works on Mac, Linux, and Android). Paste a public Substack, newsletter, or essay URL (or paste the text) in Discover to save it as a clean offline EPUB.

## AI

Reading, highlights, daily review, offline articles, listening, and sync work with no AI key.

When you want to ask a book or write custom lessons, open **Settings**:

- On desktop, Vicaria detects signed-in official CLIs (`claude`, `codex`, `gemini`) and local `ollama` automatically.
- On any device, paste an API key from OpenRouter (or sign in with OpenRouter in one tap), DeepSeek, OpenAI, Anthropic, Google Gemini, or xAI.

Keys stay on your device and requests go straight to the provider you chose. You can edit or delete any AI skill, or create new skills from plain language.

## Sync

Tap **Sync** in Settings, then point your other device's camera at the QR code. Devices transfer books and changes directly over WebRTC. When they cannot reach each other directly, encrypted changes wait on public [Nostr](https://nostr.com) relays for up to 30 days. Only devices that scanned your code hold the key. You can point to your own relay or move a full ZIP backup by hand.

## Privacy and security

Your books, notes, and keys stay on your devices. AI requests go directly to the provider you chose, sending only the passages needed for your question.

Untrusted EPUBs and PDFs downloaded from external archives are checked before opening: zip bombs are rejected, scripts and inline handlers are stripped, embedded SVGs and fixed-layout pages are locked down with a strict Content-Security-Policy, and remote tracking pixels are blocked. See the Privacy page inside Settings for the full list of network calls.

## Known limits

- There is no Windows desktop build yet, and iPad/iPhone installs use the unsigned `.ipa` via SideStore or AltStore until published on the Apple App Store.
- PDFs: right-to-left text reads in order; vertical CJK text reads left to right, line by line. Image-only scans can be read and highlighted, but not searched, read aloud, or asked about.
- The first PDF needs a connection once to fetch the PDF renderer (about 650 KB).

## Build

The desktop and Android apps wrap the TypeScript/Preact app (`app/`) in a thin [Tauri](https://tauri.app) shell (`app/src-tauri`):

```bash
cd app
npm ci
npm test                 # unit tests
npx tauri build          # Mac or Linux desktop app
npx tauri android build --apk --target aarch64
```

See [docs/RELEASING.md](docs/RELEASING.md) for signed releases and [docs/DISTRIBUTION.md](docs/DISTRIBUTION.md) for Homebrew, Flatpak, and F-Droid packaging.

## Documentation

[Architecture](docs/ARCHITECTURE.md) · [Releasing and updates](docs/RELEASING.md) · [Distribution](docs/DISTRIBUTION.md) · [Stored data and migrations](docs/MIGRATIONS.md) · [Performance decisions](docs/perf/perf-decisions.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

## License

Copyright © 2026 Luis Palacios. Licensed under the [GNU Affero General Public License v3.0 or later](LICENSE). See [CONTRIBUTING](CONTRIBUTING.md) and [TRADEMARK](TRADEMARK.md).
