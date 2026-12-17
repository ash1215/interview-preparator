#!/usr/bin/env bash
# Replaces the `compile` and `run` scripts of the installed runtimes with the ones in overrides/.
# The upstream scripts add file extensions and compile only the first file, which does not fit
# multi-file workspaces. Safe to run again; run it after every runtime install or update.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
CONTAINER="${IP_PISTON_CONTAINER:-piston_api}"

# override directory -> Piston package directory
declare -a MAP=(
  "python:python"
  "javascript:node"
  "typescript:typescript"
  "java:java"
  "cpp:gcc"
  "go:go"
)

for pair in "${MAP[@]}"; do
  override="${pair%%:*}"
  package="${pair#*:}"
  version="$(docker exec "$CONTAINER" ls "/piston/packages/$package" 2>/dev/null | sort -V | tail -1 || true)"
  if [ -z "$version" ]; then
    echo "skip   $override: package \"$package\" is not installed"
    continue
  fi
  target="/piston/packages/$package/$version"
  for file in "$HERE/overrides/$override"/*; do
    docker cp "$file" "$CONTAINER:$target/$(basename "$file")"
  done
  docker exec "$CONTAINER" sh -c "chmod 755 $target/compile $target/run 2>/dev/null; true"
  echo "ok     $override -> $package $version"
done
