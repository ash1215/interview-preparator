#!/usr/bin/env bash
# Builds the Java, Go and Rust runtime packages for Piston and the package index that serves them.
# Piston's own packages for these languages are old (Java 15, Go 1.16, Rust 1.68). gcc, Python,
# Node and TypeScript come from Piston's upstream index (packages/index.upstream).
#
# Output goes to $IP_PISTON_PKGS_DIR (default ~/ip-piston-pkgs), which docker-compose.yml serves.
# Downloads about 600 MB from the vendors; run it once, or after changing packages/pins.env.
# The packages are linux/amd64: Piston runs under emulation on Apple Silicon.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="${IP_PISTON_PKGS_DIR:-$HOME/ip-piston-pkgs}"
# shellcheck source=packages/pins.env
source "$HERE/packages/pins.env"
mkdir -p "$OUT/dl" "$OUT/stage"
export COPYFILE_DISABLE=1 # no AppleDouble files in the tarballs

fetch() { # url -> $OUT/dl/<file>
  local file="$OUT/dl/$(basename "${1//%2B/+}")"
  [ -s "$file" ] || curl -fL --retry 3 -o "$file" "$1"
  echo "$file"
}

stage_dir() { # language version -> a clean stage directory seeded with the package templates
  local dir="$OUT/stage/$1/$2"
  rm -rf "$dir" && mkdir -p "$dir"
  cp "$HERE/packages/$1/"* "$dir/"
  printf '{\n  "language": "%s",\n  "version": "%s",\n  "aliases": [],\n  "build_platform": "docker-debian"\n}\n' "$1" "$2" >"$dir/pkg-info.json"
  echo "$dir"
}

pack() { # language version -> tarball in $OUT, and its index line on stdout
  local tarball="$OUT/$1-$2.tar.gz"
  tar -czf "$tarball" -C "$OUT/stage/$1/$2" .
  printf '%s,%s,%s,http://piston_pkgs:8000/%s\n' "$1" "$2" "$(shasum -a 256 "$tarball" | cut -d' ' -f1)" "$(basename "$tarball")"
}

echo "java $JAVA_VERSION"
jdk="$(fetch "$JAVA_URL")"
dir="$(stage_dir java "$JAVA_VERSION")"
tar -xzf "$jdk" -C "$dir" --strip-components=1
java_line="$(pack java "$JAVA_VERSION")"

echo "go $GO_VERSION"
gotar="$(fetch "$GO_URL")"
dir="$(stage_dir go "$GO_VERSION")"
tar -xzf "$gotar" -C "$dir" # unpacks to go/
go_line="$(pack go "$GO_VERSION")"

echo "rust $RUST_VERSION"
rusttar="$(fetch "$RUST_URL")"
dir="$(stage_dir rust "$RUST_VERSION")"
work="$(mktemp -d)"
tar -xzf "$rusttar" -C "$work"
# The installer only copies files, so it runs fine on macOS; the toolchain it installs is Linux's.
(cd "$work/rust-$RUST_VERSION-x86_64-unknown-linux-gnu" &&
  sh ./install.sh --prefix="$dir/rust-$RUST_VERSION-x86_64-unknown-linux-gnu" --disable-ldconfig >/dev/null)
rm -rf "$work" "$dir/rust-$RUST_VERSION-x86_64-unknown-linux-gnu/share/doc"
rust_line="$(pack rust "$RUST_VERSION")"

{
  echo "$java_line"
  echo "$go_line"
  echo "$rust_line"
  cat "$HERE/packages/index.upstream"
} >"$OUT/index"
echo "wrote $OUT/index"
