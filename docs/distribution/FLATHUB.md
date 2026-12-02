# Flathub Submission Guide for Vicaria

Vicaria (`io.github.luisfpal.vicaria`, AGPL-3.0) already ships `packaging/flatpak/io.github.luisfpal.vicaria.metainfo.xml` and Linux `.deb`/`.rpm`/AppImage releases. This document records the exact requirements to submit Vicaria to Flathub.

## Key Flathub Requirements

1. **Offline source build (no prebuilt `.deb` repackaging):** Source-available apps on Flathub must build entirely from source inside the sandbox with no network access. Generate `cargo-sources.json` (from `app/src-tauri/Cargo.lock`) and `node-sources.json` (from `app/package-lock.json`) using `flatpak-builder-tools`.
2. **Runtime:** Target the latest `org.gnome.Platform` / `org.gnome.Sdk` (which includes `webkit2gtk-4.1` for Tauri 2 Linux builds) plus `org.freedesktop.Sdk.Extension.rust-stable` and `org.freedesktop.Sdk.Extension.node22`.
3. **Minimal sandbox permissions (`finish-args`):**
   - `--socket=wayland`
   - `--socket=fallback-x11`
   - `--device=dri`
   - `--share=ipc`
   - `--share=network` (optional AI APIs and peer sync)
   - `--socket=pulseaudio` (audiobook playback and optional microphone dictation)
   - Rely on the XDG Document Portal for opening EPUB/PDF files instead of `--filesystem=home`.
4. **Upstream metadata requirements:**
   - Valid `io.github.luisfpal.vicaria.metainfo.xml` with OARS 1.1 content rating, ordered `<releases>` with non-future dates, and direct HTTPS screenshot URLs pinned to a git tag or commit (not a branch).
   - Matching `.desktop` file and SVG (or >= 256x256 PNG) icon.
5. **Human-authored submission policy:** Flathub policy prohibits AI-generated manifests and agent-opened PRs. The final `flathub/flathub` PR to the `new-pr` branch (`Add io.github.luisfpal.vicaria`) and its manifest must be authored, tested locally with `flatpak-builder` and `flatpak-builder-lint`, and submitted directly by the maintainer.
