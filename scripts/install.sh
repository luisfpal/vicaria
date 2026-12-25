#!/bin/sh
# Installs Vicaria for Mac or Linux from the latest GitHub release.
#   curl -fsSL https://raw.githubusercontent.com/luisfpal/vicaria/main/scripts/install.sh | sh
# Mac: installs into /Applications without the browser quarantine flag (no Gatekeeper warning).
# Linux: the .deb (Debian, Ubuntu, Mint) or the .rpm (Fedora, openSUSE), installed like any other program.
# For tests: VIC_RELEASE_URL points at a folder holding the release files, VIC_APPS at the install folder.
set -eu
REPO=luisfpal/vicaria
BASE=${VIC_RELEASE_URL:-https://github.com/$REPO/releases/latest/download}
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
    if command -v apt-get >/dev/null 2>&1 && command -v dpkg >/dev/null 2>&1; then
      say "Downloading native Debian/Ubuntu package (.deb)..."
      curl -fsSL "$BASE/Vicaria-Linux.deb" -o "$tmp/Vicaria.deb" || fail "could not download Vicaria-Linux.deb"
      say "Installing Vicaria (requires sudo once for apt)..."
      sudo apt-get install -y "$tmp/Vicaria.deb" || { sudo dpkg -i "$tmp/Vicaria.deb"; sudo apt-get install -f -y; }
      say "Installed Vicaria. Open it from your Applications menu or run 'vicaria'."
    elif (command -v dnf >/dev/null 2>&1 || command -v zypper >/dev/null 2>&1); then
      say "Downloading native RPM package (.rpm)..."
      curl -fsSL "$BASE/Vicaria-Linux.rpm" -o "$tmp/Vicaria.rpm" || fail "could not download Vicaria-Linux.rpm"
      if command -v dnf >/dev/null 2>&1; then
        sudo dnf install -y "$tmp/Vicaria.rpm"
      else
        sudo zypper --non-interactive install --allow-unsigned-rpm "$tmp/Vicaria.rpm"
      fi
      say "Installed Vicaria. Open it from your Applications menu or run 'vicaria'."
    else
      fail "there is a .deb and an .rpm, and this system has neither apt, dnf nor zypper"
    fi
    ;;
  *) fail "this installer is for Mac and Linux; see https://github.com/luisfpal/vicaria#download" ;;
esac
