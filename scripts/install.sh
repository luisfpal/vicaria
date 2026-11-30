#!/bin/sh
# Installs Vicaria for Mac or Linux from the latest GitHub release.
#   curl -fsSL https://raw.githubusercontent.com/luisfpal/vicaria/main/scripts/install.sh | sh
# Mac: installs into /Applications without the browser quarantine flag (no Gatekeeper warning).
# Linux: prefers native .deb (Debian/Ubuntu) or .rpm (Fedora/RHEL/openSUSE) for full app-menu integration
# and zero FUSE 2 dependency; falls back to AppImage with a .desktop launcher and icon on other distros.
# For tests: VIC_RELEASE_URL points at a folder holding the release files, VIC_APPS at the install folder.
set -eu
REPO=luisfpal/vicaria
BASE=${VIC_RELEASE_URL:-https://github.com/$REPO/releases/latest/download}
RAW="https://raw.githubusercontent.com/$REPO/main"
say() { printf '%s\n' "$*"; }
fail() { printf 'Vicaria install: %s\n' "$*" >&2; exit 1; }
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT

os=$(uname -s); arch=$(uname -m)
case "$os" in
  Darwin)
    case "$arch" in arm64) a=aarch64 ;; x86_64) a=x64 ;; *) fail "unsupported Mac processor: $arch" ;; esac
    apps=${VIC_APPS:-/Applications}
    [ -w "$apps" ] || apps="$HOME/Applications"
    mkdir -p "$apps"
    say "Downloading Vicaria for Mac ($a)..."
    curl -fsSL "$BASE/latest.json" -o "$tmp/latest.json" || fail "could not read the latest release"
    ver=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$tmp/latest.json" | head -1)
    [ -n "$ver" ] || fail "latest release has no version"
    curl -fsSL "$BASE/Vicaria_${ver}_${a}.app.tar.gz" -o "$tmp/app.tar.gz" || fail "no Mac build for $a in version $ver"
    mkdir "$tmp/x"; tar -xzf "$tmp/app.tar.gz" -C "$tmp/x"
    [ -d "$tmp/x/Vicaria.app" ] || fail "the download did not contain Vicaria.app"
    rm -rf "$apps/Vicaria.app"; mv "$tmp/x/Vicaria.app" "$apps/Vicaria.app"
    xattr -dr com.apple.quarantine "$apps/Vicaria.app" 2>/dev/null || true
    say "Installed Vicaria $ver in $apps. Open it from Launchpad or Spotlight."
    ;;
  Linux)
    case "$arch" in x86_64) a=amd64 ;; *) fail "unsupported Linux processor: $arch (x86_64 currently supported)" ;; esac
    if [ -z "${VIC_APPS:-}" ] && command -v apt-get >/dev/null 2>&1 && command -v dpkg >/dev/null 2>&1; then
      say "Downloading native Debian/Ubuntu package (.deb)..."
      curl -fsSL "$BASE/Vicaria-Linux.deb" -o "$tmp/Vicaria.deb" || fail "could not download Vicaria-Linux.deb"
      say "Installing Vicaria (requires sudo once for apt)..."
      sudo apt-get install -y "$tmp/Vicaria.deb" || { sudo dpkg -i "$tmp/Vicaria.deb"; sudo apt-get install -f -y; }
      say "Installed Vicaria. Open it from your Applications menu or run 'vicaria'."
    elif [ -z "${VIC_APPS:-}" ] && (command -v dnf >/dev/null 2>&1 || command -v zypper >/dev/null 2>&1); then
      say "Downloading native RPM package (.rpm)..."
      curl -fsSL "$BASE/Vicaria-Linux.rpm" -o "$tmp/Vicaria.rpm" || fail "could not download Vicaria-Linux.rpm"
      if command -v dnf >/dev/null 2>&1; then
        sudo dnf install -y "$tmp/Vicaria.rpm"
      else
        sudo zypper --non-interactive install --allow-unsigned-rpm "$tmp/Vicaria.rpm"
      fi
      say "Installed Vicaria. Open it from your Applications menu or run 'vicaria'."
    else
      bin=${VIC_APPS:-$HOME/.local/bin}
      mkdir -p "$bin" "$HOME/.local/share/applications" "$HOME/.local/share/icons/hicolor/256x256/apps"
      say "Downloading Vicaria AppImage ($a)..."
      curl -fsSL "$BASE/Vicaria-Linux.AppImage" -o "$tmp/Vicaria.AppImage" || fail "could not download Vicaria-Linux.AppImage"
      chmod +x "$tmp/Vicaria.AppImage"; mv "$tmp/Vicaria.AppImage" "$bin/Vicaria.AppImage"
      curl -fsSL "$RAW/docs/media/icon.png" -o "$HOME/.local/share/icons/hicolor/256x256/apps/vicaria.png" 2>/dev/null || true
      cat > "$HOME/.local/share/applications/vicaria.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Vicaria
Comment=Read a book, ask it anything, keep what it taught you
Exec=$bin/Vicaria.AppImage %U
Icon=vicaria
Categories=Education;Office;
MimeType=application/epub+zip;application/pdf;
Terminal=false
EOF
      command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$HOME/.local/share/applications" 2>/dev/null || true
      say "Installed Vicaria to $bin/Vicaria.AppImage and added it to your Applications menu."
    fi
    ;;
  *) fail "this installer is for Mac and Linux; see https://github.com/luisfpal/vicaria#download" ;;
esac
