# Distribution channels for Vicaria

Vicaria ships directly from GitHub Releases with stable one-click download URLs and in-app updates across Mac, Windows, Linux, and Android.

## Automated on every `v*` tag

- **GitHub Releases + In-App Auto-Updater:** Pushing a `vX.Y.Z` tag builds macOS (Apple Silicon and Intel `.dmg` + `.app.tar.gz`), Windows (`.exe` NSIS installer), Linux (`.AppImage`, `.deb`, and `.rpm`), Android (signed `.apk` and `.aab`), experimental iOS (`.ipa`), and `latest.json`, plus stable unversioned aliases (`Vicaria-Mac-AppleSilicon.dmg`, `Vicaria-Mac-Intel.dmg`, `Vicaria-Windows.exe`, `Vicaria-Linux.AppImage`, `Vicaria-Linux.deb`, `Vicaria-Linux.rpm`, `Vicaria-Android.apk`, `Vicaria-iOS.ipa`) for permanent one-click downloads.
- **Desktop updates:** Mac, Windows, and Linux apps verify signed updates via `latest.json`, download with live progress, replace the bundle, and relaunch automatically.
- **Android updates:** Vicaria checks GitHub Releases directly and downloads/installs signed APKs inside the app via `MainActivity`'s `VicariaUpdater` bridge (Obtainium works too).

## Third-party catalogs and stores

1. **Google Play Store (zero Android install prompts):**
   Play Store eliminates Android's one-time "Install unknown apps" and Play Protect warnings. Store metadata lives in `fastlane/metadata/android/` (English and Spanish).
2. **Android via IzzyOnDroid / F-Droid (free FOSS catalog):**
   - IzzyOnDroid tracks signed GitHub Release APKs directly (referencing `https://github.com/luisfpal/vicaria` and `fastlane/metadata/android/`).
   - F-Droid reproducible source recipe lives in `packaging/fdroid/io.github.luisfpal.vicaria.yml`.
3. **macOS via Homebrew Cask (free, zero Gatekeeper prompt):**
   - Users can install directly via `brew install --cask luisfpal/tap/vicaria` (maintained at `luisfpal/homebrew-tap`, mirrored from `packaging/homebrew/vicaria.rb`), or via `curl -fsSL https://raw.githubusercontent.com/luisfpal/vicaria/main/scripts/install.sh | sh`.
4. **Linux via Flathub:**
   - AppStream metadata lives in `packaging/flatpak/io.github.luisfpal.vicaria.metainfo.xml`.
