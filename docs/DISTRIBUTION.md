# Free distribution channels for Vicaria

Vicaria ships directly from GitHub Releases and supports free, open distribution platforms across every desktop and mobile OS.

## Already automated on every `v*` tag

- **GitHub Releases + Desktop Auto-Updater:** Pushing a `vX.Y.Z` tag builds macOS (Apple Silicon & Intel `.dmg` + `.app.tar.gz`), Linux (`.AppImage` + `.deb`), Android (signed `.apk`), and `latest.json`.
- **GitHub Pages (`https://luisfpal.github.io/vicaria/`):** Serves the download page, one-line Mac `install.sh`, Obtainium import file (`obtainium.json`), and the iPad/iPhone Home-Screen app at `/ios/`.

## Free third-party platforms (ready-to-submit manifests)

1. **Android via Obtainium (zero account needed):**
   Users import `https://luisfpal.github.io/vicaria/obtainium.json` or paste `https://github.com/luisfpal/vicaria` in Obtainium to receive automatic updates directly from GitHub Releases.
2. **Android via IzzyOnDroid / F-Droid (free FOSS catalog):**
   - IzzyOnDroid tracks signed GitHub Release APKs directly (open an inclusion issue at `gitlab.com/IzzyOnDroid/repo` referencing `https://github.com/luisfpal/vicaria` and `fastlane/metadata/android/`).
   - F-Droid reproducible source recipe starter lives in `packaging/fdroid/io.github.luisfpal.vicaria.yml`.
3. **macOS via Homebrew Cask (free, single repository):**
   - Ready cask formula lives directly inside this repository at `packaging/homebrew/vicaria.rb` (no second repo needed; users can run `brew install --cask https://raw.githubusercontent.com/luisfpal/vicaria/main/packaging/homebrew/vicaria.rb`, or it can be submitted directly to `Homebrew/homebrew-cask`).
4. **Linux via Flathub (free Linux app store):**
   - AppStream metadata lives in `packaging/flatpak/io.github.luisfpal.vicaria.metainfo.xml`. Submit via PR to `github.com/flathub/flathub`.
5. **iPad & iPhone (free, no $99/yr Apple Developer account required):**
   - Served as an offline-capable Home-Screen app at `https://luisfpal.github.io/vicaria/ios/`.
