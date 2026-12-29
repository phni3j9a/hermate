#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
repo=${HERMES_SRC:-$HOME/.cache/hermate/hermes-agent}
sha=d8778557d325ba4ad5c7da02ec9717c7e7b72e66
[[ $(git -C "$repo" rev-parse HEAD) == "$sha" ]] || { echo 'Unexpected Hermes revision' >&2; exit 1; }
dest=src/hermes/vendor
mkdir -p "$dest"
for file in json-rpc-gateway json-rpc-channel gateway-events gateway-contract.generated gateway-failure gateway-liveness-policy user-device websocket-url; do
  git -C "$repo" show "$sha:apps/shared/src/$file.ts" > "$dest/$file.ts"
done
git -C "$repo" show "$sha:LICENSE" > "$dest/LICENSE"
printf '%s\n' "$sha" > "$dest/VERSION"
