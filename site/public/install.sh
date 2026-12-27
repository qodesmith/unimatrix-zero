#!/bin/sh
# Installs Unimatrix Zero.
#   On a Mac:  curl -fsSL https://unimatrixzero.dev/install.sh | sh
#   On Linux:  wget -qO- https://unimatrixzero.dev/install.sh | sh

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

# Stock Ubuntu has wget and no curl, and a Mac has curl and no wget.
has_curl() {
  command -v curl >/dev/null
}

# Prints the HTTP status, or nothing or 000 when the server can’t be reached.
fetch_manifest() {
  if has_curl; then
    curl -sL -o "$work/manifest.json" -w '%{http_code}' "$SITE/manifest.json" || true
  else
    wget -nv -S -O "$work/manifest.json" "$SITE/manifest.json" 2>&1 |
      sed -nE 's/^ *HTTP\/[0-9.]+ ([0-9]+).*/\1/p' | tail -n 1
  fi
}

fetch_file() {
  if has_curl; then
    curl -fL --progress-bar -o "$2" "$1"
  else
    wget -q --show-progress -O "$2" "$1"
  fi
}

# Leaves the checked file at $work/$file.
download() {
  has_curl || command -v wget >/dev/null ||
    fail 'This script needs curl or wget. Install one of them, then try again.'

  status=$(fetch_manifest)

  case $status in
    200) ;;
    '' | 000) fail 'Couldn’t reach unimatrixzero.dev. Check your internet connection, then try again.' ;;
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
  fetch_file "$RELEASES/$tag/$file" "$work/$file" ||
    fail 'The download stopped before it finished. Try again.'

  if [ "$(sha256_of "$work/$file")" != "$expected" ]; then
    fail 'The download doesn’t match the file that was released, so nothing was installed. Try again.'
  fi
}

refuse_open_app() {
  if pgrep -xq 'Unimatrix Zero'; then
    fail 'Unimatrix Zero is open. Quit it, then try again.'
  fi
}

refuse_replacing() {
  fail "Couldn’t replace the Unimatrix Zero in $folder. Another account on this Mac may have installed it. Drag it to the Trash, then try again."
}

# The folder an earlier install left is hidden, so Finder has to be told to show it.
remove_leftover() {
  rm -rf "$1" 2>/dev/null ||
    fail "Couldn’t remove $1, which an earlier install left behind. To see it, press Command-Shift-Period in Finder. Drag it to the Trash, then try again."
}

install_mac() {
  app='Unimatrix Zero.app'
  folder=/Applications
  kept=

  if [ ! -w "$folder" ]; then
    [ ! -e "$folder/$app" ] || kept="$folder/$app"
    folder="$HOME/Applications"
    mkdir -p "$folder" ||
      fail "Couldn’t put Unimatrix Zero into $folder. Check that the disk has space, then try again."
  fi

  refuse_open_app

  # An admin can rename another account's app and then not be able to delete it.
  if [ -e "$folder/$app" ] && [ ! -w "$folder/$app" ]; then
    refuse_replacing
  fi

  file=$(mac_file)
  download

  mkdir "$work/disk" ||
    fail 'Couldn’t make a temporary folder. Check that the disk has space, then try again.'
  hdiutil attach -quiet -nobrowse -readonly -mountpoint "$work/disk" "$work/$file" ||
    fail 'Couldn’t open the download. Try again.'
  mounted=1

  # Copied beside the old app first, so a full disk never leaves half an app.
  new="$folder/.unimatrix-zero-new.app"
  remove_leftover "$new"
  staged=$new
  ditto "$work/disk/$app" "$staged" ||
    fail "Couldn’t copy Unimatrix Zero into $folder. Check that the disk has space, then try again."

  # Again, because the download can take minutes.
  refuse_open_app

  if [ -e "$folder/$app" ]; then
    previous="$folder/.unimatrix-zero-old.app"
    remove_leftover "$previous"
    old=$previous
    mv "$folder/$app" "$previous" 2>/dev/null || refuse_replacing
  fi

  mv "$staged" "$folder/$app" ||
    fail "Couldn’t put Unimatrix Zero into $folder. Try again."
  staged=

  echo "Unimatrix Zero is in $folder. Open it from there, or from Spotlight."

  if [ -n "$kept" ]; then
    echo "Another copy, which may be older, is still at $kept. Only an administrator of this Mac can remove it."
  fi
}

install_linux() {
  [ "$(uname -m)" = x86_64 ] ||
    fail 'Unimatrix Zero needs a computer with an Intel or AMD (x86_64) processor on Linux.'

  file=unimatrix-zero-linux-x86_64.AppImage
  download

  bin="$HOME/.local/bin"
  data="${XDG_DATA_HOME:-$HOME/.local/share}"
  mkdir -p "$bin" ||
    fail "Couldn’t put Unimatrix Zero into $bin. Check that the disk has space, then try again."
  mkdir -p "$data/applications" "$data/icons" "$data/mime/packages" ||
    fail "Couldn’t put Unimatrix Zero into $data. Check that the disk has space, then try again."
  chmod +x "$work/$file"

  # The app works without its icon and file type, so neither stops the install.
  (cd "$work" && "./$file" --appimage-extract usr/share >/dev/null 2>&1) || true
  shared="$work/squashfs-root/usr/share"
  cp -R "$shared/icons/hicolor" "$data/icons/" 2>/dev/null || true
  cp "$shared/mime/packages/unimatrix-zero.xml" "$data/mime/packages/" 2>/dev/null || true

  # A move within one disk, so a running copy keeps its own file.
  staged="$bin/.unimatrix-zero-new"
  mv "$work/$file" "$staged" ||
    fail "Couldn’t put Unimatrix Zero into $bin. Check that the disk has space, then try again."
  mv -f "$staged" "$bin/unimatrix-zero" ||
    fail "Couldn’t put Unimatrix Zero into $bin. Check that the disk has space, then try again."
  staged=

  cat >"$data/applications/unimatrix-zero.desktop" <<ENTRY || fail "Unimatrix Zero is in $bin, but it couldn’t be added to your apps menu. Check that the disk has space, then try again."
[Desktop Entry]
Type=Application
Name=Unimatrix Zero
Exec="$bin/unimatrix-zero" %U
Icon=unimatrix-zero
Terminal=false
Categories=Utility;
MimeType=application/x-unimatrix-zero-archive;
StartupWMClass=unimatrix-zero
ENTRY

  update-mime-database "$data/mime" >/dev/null 2>&1 || true
  update-desktop-database "$data/applications" >/dev/null 2>&1 || true

  echo 'Unimatrix Zero is installed. Open it from your apps menu.'
}

clean_up() {
  # A cleanup step that fails mustn’t skip the rest or fail a finished install.
  set +e
  [ -z "$mounted" ] || hdiutil detach -quiet "$work/disk" || hdiutil detach -quiet -force "$work/disk"
  [ -z "$staged" ] || rm -rf "$staged"

  if [ -n "$old" ]; then
    if [ -e "$folder/$app" ]; then rm -rf "$old"; else mv "$old" "$folder/$app"; fi
  fi

  rm -rf "$work" 2>/dev/null
}

# Called on the last line, so a half-downloaded script runs nothing.
main() {
  mounted=
  staged=
  old=
  work=$(mktemp -d) ||
    fail 'Couldn’t make a temporary folder. Check that the disk has space, then try again.'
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
