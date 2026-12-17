#!/usr/bin/env bash
# Installs the language runtimes into the running Piston container, warms the Go build cache and
# applies the compile/run script overrides. Run it after `docker compose up -d` and after
# `build-packages.sh`. Safe to run again: a runtime that is already installed is left alone.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
PORT="${IP_PISTON_PORT:-5003}"
API="http://127.0.0.1:$PORT/api/v2"
CONTAINER="${IP_PISTON_CONTAINER:-piston_api}"
source "$HERE/packages/pins.env"

install() { # language version
  local reply
  reply="$(curl -s -X POST "$API/packages" -H 'content-type: application/json' \
    -d "{\"language\":\"$1\",\"version\":\"$2\"}")"
  case "$reply" in
    *'"language"'*) echo "ok     $1 $2 installed" ;;
    *[Aa]lready*) echo "ok     $1 $2 already installed" ;;
    *) echo "FAIL   $1 $2: $reply" >&2; return 1 ;;
  esac
}

# Wait for the API (it takes a few seconds after the container starts).
for _ in $(seq 1 30); do
  curl -sf "$API/runtimes" >/dev/null && break
  sleep 2
done
curl -sf "$API/runtimes" >/dev/null || { echo "Piston is not answering at $API" >&2; exit 1; }

install java "$JAVA_VERSION"
install go "$GO_VERSION"
install rust "$RUST_VERSION"
install gcc 10.2.0
install python 3.12.0
install node 20.11.1
install typescript 5.0.3

# `go build` compiles the standard library the first time it is used, which takes long enough to
# matter for every run. Build what the harness imports once into a cache that each run starts from.
GO_DIR="/piston/packages/go/$GO_VERSION"
docker exec "$CONTAINER" sh -c "
  set -e
  mkdir -p /tmp/gowarm && cd /tmp/gowarm
  printf 'package main\nimport (_ \"bufio\"; _ \"bytes\"; _ \"container/heap\"; _ \"container/list\"; _ \"encoding/json\"; _ \"errors\"; _ \"fmt\"; _ \"maps\"; _ \"math\"; _ \"math/bits\"; _ \"os\"; _ \"reflect\"; _ \"runtime/debug\"; _ \"slices\"; _ \"sort\"; _ \"strconv\"; _ \"strings\"; _ \"unicode\")\nfunc main() {}\n' > warm.go
  PATH=$GO_DIR/go/bin:\$PATH GOCACHE=$GO_DIR/gocache GOFLAGS=-buildvcs=false go build -o /tmp/gowarm/warm warm.go
  rm -rf /tmp/gowarm
"
echo "ok     go build cache warmed"

"$HERE/apply-overrides.sh"
