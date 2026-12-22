<p align="center"><img src="docs/media/icon.png" width="84" height="84" alt="Vicaria logo"></p>

<h1 align="center">Vicaria</h1>

<p align="center"><strong>Keep what you learn. Put it to work.</strong></p>

<p align="center">Books, essays, YouTube talks, highlights, and clips in one private library.<br>
<sub>Free · Offline-first · No account · English & Spanish</sub></p>

<p align="center"><img src="docs/media/icon.png" width="16" height="16" alt="">&nbsp;<b>Download Vicaria</b></p>

<p align="center">
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Mac-AppleSilicon.dmg"><img src="docs/media/icons/apple.svg" width="14" height="14" alt="">&nbsp;Mac (Apple Silicon)</a> ·
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Mac-Intel.dmg"><img src="docs/media/icons/apple.svg" width="14" height="14" alt="">&nbsp;Mac (Intel)</a> ·
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Windows.exe"><img src="docs/media/icons/windows.svg" width="14" height="14" alt="">&nbsp;Windows</a> ·
  <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Android.apk"><img src="docs/media/icons/android.svg" width="14" height="14" alt="">&nbsp;Android</a> ·
  <img src="docs/media/icons/linux.svg" width="14" height="14" alt="">&nbsp;Linux (<a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.deb">.deb</a> · <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.rpm">.rpm</a> · <a href="https://github.com/luisfpal/vicaria/releases/latest/download/Vicaria-Linux.AppImage">AppImage</a>) ·
  <a href="https://luisfpal.github.io/vicaria/"><img src="docs/media/icons/ios.svg" width="14" height="14" alt="">&nbsp;iPad and iPhone</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/ask-desktop-dark.jpg">
    <img src="docs/media/ask-desktop-light.jpg" alt="Vicaria open on Meditations with highlights and an answer citing the exact passages" width="900">
  </picture>
</p>

<br>

<table align="center">
  <tr>
    <td align="center" width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/media/library-desktop-dark.jpg">
        <img src="docs/media/library-desktop-light.jpg" alt="Vicaria Library shelf with books, essays, and reading progress" width="100%">
      </picture>
      <br><sub><b>Library</b> · EPUBs, PDFs, essays, and YouTube talks</sub>
    </td>
    <td align="center" width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/media/listen-desktop-dark.jpg">
        <img src="docs/media/listen-desktop-light.jpg" alt="Vicaria reading Meditations aloud with sentence highlighting and audio controls" width="100%">
      </picture>
      <br><sub><b>Listen</b> · On-device voice lighting every sentence</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/media/ideas-desktop-dark.jpg">
        <img src="docs/media/ideas-desktop-light.jpg" alt="Vicaria Ideas knowledge graph connecting books across shared themes and mental models" width="100%">
      </picture>
      <br><sub><b>Ideas</b> · 81 mental models in one graph, plus library-wide Ask</sub>
    </td>
    <td align="center" width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/media/places-desktop-dark.jpg">
        <img src="docs/media/places-desktop-light.jpg" alt="Vicaria Places gathering highlights, notes, tags, and personal Clips across books" width="100%">
      </picture>
      <br><sub><b>Places</b> · Highlights, Clips photo gallery, and Daily review</sub>
    </td>
  </tr>
</table>

<br>

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/how-it-works-dark.svg">
    <img src="docs/media/how-it-works-light.svg" alt="How Vicaria works: Read and Listen, Save and Clip, Ask and Connect, Revisit and Apply. Everything stays offline on your devices with optional encrypted sync and optional passage-only AI." width="100%">
  </picture>
</p>

Everything lives on your device. Reading, **Listen**, highlights, **Clips**, **Daily review**, and encrypted sync work
completely offline with no AI and no account. Imported files are stripped of scripts, trackers, and zip bombs before
opening.

New to Vicaria? First launch includes *How to Do Great Work*, *Meditations*, and *On the Shortness of Life* so you can
read or listen right away.

<details>
<summary><b>Install notes</b> (Mac, Windows, Android, Linux, iPad and iPhone)</summary>
<br>

- **Mac:** `brew install --cask luisfpal/tap/vicaria` opens normally. With the `.dmg`, macOS blocks the unsigned first launch: open **System Settings** > **Privacy & Security** > **Open Anyway** once. Updates install inside the app.
- **Windows:** SmartScreen may warn once on the unsigned installer. Updates install inside the app.
- **Android:** Allow installing from your browser once; later updates install from inside Vicaria.
- **Linux:** `.AppImage` updates inside the app; `.deb` and `.rpm` update by installing the new package.
- **iPad and iPhone:** open [luisfpal.github.io/vicaria](https://luisfpal.github.io/vicaria/) in Safari, tap **Share**, then **Add to Home Screen**. No account, nothing expires, and it updates itself. [What it can and cannot do, and the full app](docs/install-ios.md).

</details>

<details>
<summary><b>Known limits</b></summary>
<br>

- No App Store, Google Play, or Microsoft Store listing yet.
- DRM-free EPUBs and PDFs only (free classics are one tap away in **Discover**).
- Scanned image-only PDFs can be read and highlighted, not searched or read aloud.
- First PDF fetch needs a connection once (~650 KB renderer); read-along and dictation download a local speech model on first use.
- YouTube transcript capture requires captions on the video; extracting text from image clips needs a vision model in **Settings**.

</details>

<details>
<summary><b>Build from source</b></summary>
<br>

TypeScript and Preact (`app/`) inside a [Tauri](https://tauri.app) shell (`app/src-tauri`).

```bash
cd app
npm ci
npm test
npx tauri build
npx tauri android build --apk --target aarch64
```

</details>

<br>

<p align="center">
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/RELEASING.md">Releasing</a> ·
  <a href="docs/DISTRIBUTION.md">Distribution</a> ·
  <a href="docs/MIGRATIONS.md">Migrations</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="CHANGELOG.md">Changelog</a>
  <br>
  <sub><a href="LICENSING.md">Free for personal and noncommercial use</a> · <a href="LICENSING.md#commercial-license">Commercial license</a> · © 2026 Luis Palacios · <a href="TRADEMARK.md">Trademark</a></sub>
</p>
