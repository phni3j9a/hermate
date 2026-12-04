#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
repo=${HERMES_SRC:-$HOME/.cache/hermate/hermes-agent}
sha=a6d60eda2aa6d0bf59189a79647ca8e35600a141
[[ $(git -C "$repo" rev-parse HEAD) == "$sha" ]] || { echo 'Unexpected Hermes revision' >&2; exit 1; }
dest=src/hermes/vendor
mkdir -p "$dest"
for file in json-rpc-gateway json-rpc-channel gateway-events gateway-contract.generated; do
  git -C "$repo" show "$sha:apps/shared/src/$file.ts" > "$dest/$file.ts"
done
git -C "$repo" show "$sha:LICENSE" > "$dest/LICENSE"
printf '%s\n' "$sha" > "$dest/VERSION"
