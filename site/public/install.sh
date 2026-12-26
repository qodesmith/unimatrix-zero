#!/bin/sh
# Installs Unimatrix Zero on a Mac or on Linux:
#   curl -fsSL https://unimatrixzero.dev/install.sh | sh

set -eu

SITE='https://unimatrixzero.dev'
RELEASES='https://github.com/qodesmith/unimatrix-zero/releases/download'

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

mac_file() {
  # `uname -m` answers x86_64 in a terminal running under Rosetta.
  if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" = 1 ]; then
    echo unimatrix-zero-mac-arm64.dmg
  else
    echo unimatrix-zero-mac-x64.dmg
  fi
}

sha256_of() {
  if command -v sha256sum >/dev/null; then
    sha256sum "$1" | cut -d ' ' -f 1
  else
    shasum -a 256 "$1" | cut -d ' ' -f 1
  fi
}

# Leaves the checked file at $work/$file.
download() {
  status=$(curl -sSL -o "$work/manifest.json" -w '%{http_code}' "$SITE/manifest.json") ||
    fail 'Couldn’t reach unimatrixzero.dev. Check your internet connection, then try again.'

  case $status in
    200) ;;
    404) fail 'Unimatrix Zero isn’t ready to download yet. Try again later.' ;;
    *) fail "unimatrixzero.dev isn’t working right now (error $status). Try again later." ;;
  esac

  manifest=$(tr -d ' \t\r\n' <"$work/manifest.json")
  tag=$(printf '%s' "$manifest" | sed -nE 's/.*"tag":"(shell-[0-9]+)".*/\1/p')
  expected=$(printf '%s' "$manifest" | sed -nE "s/.*\"$file\":\"([0-9a-f]{64})\".*/\1/p")

  if [ -z "$tag" ] || [ -z "$expected" ]; then
    fail 'Unimatrix Zero isn’t ready to download yet. Try again later.'
  fi

  echo 'Downloading Unimatrix Zero…'
  curl -fL --progress-bar -o "$work/$file" "$RELEASES/$tag/$file" ||
    fail 'The download stopped before it finished. Try again.'

  if [ "$(sha256_of "$work/$file")" != "$expected" ]; then
    fail 'The download doesn’t match the file that was released, so nothing was installed. Try again.'
  fi
}

install_mac() {
  app='Unimatrix Zero.app'
  folder=/Applications

  if [ ! -w "$folder" ]; then
    folder="$HOME/Applications"
    mkdir -p "$folder"
  fi

  if pgrep -xq 'Unimatrix Zero'; then
    fail 'Unimatrix Zero is open. Quit it, then try again.'
  fi

  file=$(mac_file)
  download

  mkdir "$work/disk"
  hdiutil attach -quiet -nobrowse -readonly -mountpoint "$work/disk" "$work/$file" ||
    fail 'Couldn’t open the download. Try again.'
  mounted=1

  # Copied beside the old app first, so a full disk never leaves half an app.
  staged="$folder/.unimatrix-zero-new.app"
  rm -rf "$staged"
  ditto "$work/disk/$app" "$staged" ||
    fail "Couldn’t copy Unimatrix Zero into $folder. Check that the disk has space, then try again."
  rm -rf "${folder:?}/$app"
  mv "$staged" "$folder/$app"
  staged=

  echo "Unimatrix Zero is in $folder. Open it from there, or from Spotlight."
}

install_linux() {
  [ "$(uname -m)" = x86_64 ] ||
    fail 'Unimatrix Zero needs a computer with an Intel or AMD (x86_64) processor on Linux.'

  file=unimatrix-zero-linux-x86_64.AppImage
  download

  bin="$HOME/.local/bin"
  menu="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
  mkdir -p "$bin" "$menu"
  chmod +x "$work/$file"

  # A move within one disk, so a running copy keeps its own file.
  staged="$bin/.unimatrix-zero-new"
  mv "$work/$file" "$staged"
  mv -f "$staged" "$bin/unimatrix-zero"
  staged=

  cat >"$menu/unimatrix-zero.desktop" <<ENTRY
[Desktop Entry]
Type=Application
Name=Unimatrix Zero
Exec="$bin/unimatrix-zero" %U
Terminal=false
Categories=Utility;
ENTRY

  echo 'Unimatrix Zero is installed. Open it from your apps menu.'
}

clean_up() {
  [ -z "$mounted" ] || hdiutil detach -quiet "$work/disk" || true
  [ -z "$staged" ] || rm -rf "$staged"
  rm -rf "$work"
}

# Called on the last line, so a half-downloaded script runs nothing.
main() {
  mounted=
  staged=
  work=$(mktemp -d)
  trap clean_up EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  case $(uname -s) in
    Darwin) install_mac ;;
    Linux) install_linux ;;
    *) fail 'This script installs Unimatrix Zero on Mac and Linux. For Windows, download it from https://unimatrixzero.dev.' ;;
  esac
}

main
