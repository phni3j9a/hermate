#!/usr/bin/env bash
set +x
set -eu -o pipefail
export ANDROID_SERIAL=${ANDROID_SERIAL:-8AFX0S69E}
app=app.hermate
adb reverse tcp:9120 tcp:9120 >/dev/null
# The local push relay (relay/, http://127.0.0.1:9125). Best effort: dev-attach works without it.
adb reverse tcp:9125 tcp:9125 >/dev/null || true
# Android records VIEW URIs in system logs. Pass the secret via stdin to run-as (debug APK only).
hermes -p hermate-test gateway attach --json | python3 -c '
import json, sys
r=json.load(sys.stdin)
prefix="hermes-gateway-ticket."
if (r.get("state") != "ready" or not r["endpoint"]["profile_id"].endswith("/profiles/hermate-test") or r["url"] != "ws://127.0.0.1:9120/api/ws" or len(r["protocols"]) != 2 or r["protocols"][0] != "hermes-gateway-v1" or not r["protocols"][1].startswith(prefix)): sys.exit("Unexpected attach response")
json.dump(dict(url=r["url"],ticket=r["protocols"][1][len(prefix):]),sys.stdout)' |
  adb shell -T "run-as $app sh -c 'umask 077; cat > cache/hermate-attach.tmp && mv cache/hermate-attach.tmp cache/hermate-attach.json'"
adb shell am start -a android.intent.action.VIEW -n "$app/.MainActivity" -d hermate://dev-attach >/dev/null
