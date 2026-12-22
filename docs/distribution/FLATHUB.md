# Flathub Submission Guide for Vicaria

Vicaria (`io.github.luisfpal.vicaria`, PolyForm Noncommercial 1.0.0) already ships `packaging/flatpak/io.github.luisfpal.vicaria.metainfo.xml` and Linux `.deb`/`.rpm`/AppImage releases. This document records the exact requirements to submit Vicaria to Flathub.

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
5. **Human-authored submission (Flathub rules, read 2026-12-07; re-read the live [requirements](https://docs.flathub.org/docs/for-app-authors/requirements) and [PR template](https://github.com/flathub/flathub/blob/master/.github/PULL_REQUEST_TEMPLATE.md) before submitting):**
   - The manifest must contain no AI-generated or AI-assisted content. The maintainer writes it, builds it locally with `flatpak-builder` and checks it with `flatpak-builder-lint`.
   - The pull request, its description and every reply are written and sent by the maintainer; AI tools must not open, write or answer them.
   - The PR checklist asks for a short description of the app, a video of the Flatpak running on Linux, and confirmation of the ID rules and the submission guide.
   - Submitters must disclose AI-generated code, documentation or other material included in the app, naming the parts and the rough extent. Answer it truthfully in the checklist item it asks for.
   - Flathub requires a meaningful development history, evidence of real-world use and a commitment to maintenance. A public repository made of release snapshots shows little history; settle how history is published before submitting.
