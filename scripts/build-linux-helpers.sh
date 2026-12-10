#!/bin/sh
# Builds static bubblewrap and socat for the machine it runs on, inside the
# Alpine image the Linux helpers workflow pins: Claude's Sandbox on Linux needs
# both, and no maintained source ships them static (ADR 0018).
#   sh scripts/build-linux-helpers.sh <out folder>
set -eu

BWRAP_VERSION=0.13.1
# Published in bubblewrap's release notes.
BWRAP_SHA256=0e85c8702248b8dd64144f594147553650cdd0e4c951690345faace79c217c4d

SOCAT_VERSION=1.8.1.3
# Debian's signed .dsc for 1.8.1.3-1 and upstream's own tarball both have it.
# Upstream serves only plain HTTP, so the source comes from Debian's snapshots.
SOCAT_SHA256=25bc6476292b2e614220989c77b0b6fca87bb2525d9747b31a6639b1fb602418
SOCAT_URL=https://snapshot.debian.org/file/f513bde6e2aac573a4eca57824cfe2fd1de6c578

out=$(realpath "$1")
mkdir -p "$out"

apk add --no-cache build-base curl linux-headers libcap-dev libcap-static \
  meson ninja-build pkgconf xz >/dev/null

work=$(mktemp -d)
cd "$work"

curl -fsSL -o bubblewrap.tar.xz \
  "https://github.com/containers/bubblewrap/releases/download/v$BWRAP_VERSION/bubblewrap-$BWRAP_VERSION.tar.xz"
echo "$BWRAP_SHA256  bubblewrap.tar.xz" | sha256sum -c -

curl -fsSL -o socat.tar.bz2 "$SOCAT_URL"
echo "$SOCAT_SHA256  socat.tar.bz2" | sha256sum -c -

tar xf bubblewrap.tar.xz
tar xf socat.tar.bz2

(
  cd "bubblewrap-$BWRAP_VERSION"
  LDFLAGS=-static meson setup build --buildtype=release \
    --default-library=static --prefer-static \
    -Dselinux=disabled -Dman=disabled -Dtests=false \
    -Dbash_completion=disabled -Dzsh_completion=disabled
  ninja -C build bwrap
  cp build/bwrap "$out/bwrap"
)

(
  cd "socat-$SOCAT_VERSION"
  # Claude's Sandbox only relays connections between a socket and a port.
  ./configure LDFLAGS=-static --disable-openssl --disable-readline \
    --disable-libwrap --disable-fips
  make socat
  cp socat "$out/socat"
)

strip "$out/bwrap" "$out/socat"

for program in bwrap socat; do
  if readelf -l "$out/$program" | grep -q INTERP; then
    echo "$program is linked dynamically, so it would need libraries the user may not have." >&2
    exit 1
  fi
done

"$out/bwrap" --version
"$out/socat" -V | head -n 2
