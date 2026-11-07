#!/usr/bin/env bash
# R5 token probe: how Artifacts treats different tokens on the Git smart HTTP routes,
# which is the only way a Worker can check a token (no validate call exists).
# Manual only, never run in CI. Needs .env (ACCOUNT_ID, ARTIFACTS_*), wrangler logged
# in with Artifacts write access, and network access. Mints short-lived throwaway
# tokens for the repo in .env; it never prints them.
#
#   bash scripts/r5-tokens.sh

set -u

cd "$(dirname "$0")/.."
set -a
. ./.env
set +a

REMOTE="$ARTIFACTS_REMOTE"
OTHER_REPO_REMOTE="${REMOTE%/*}/hoard-no-such-repo.git"
WRANGLER_DIR="$(mktemp -d)" # run wrangler away from the project .env
trap 'rm -rf "$WRANGLER_DIR"' EXIT

redact() {
  sed -E \
    -e "s/$ACCOUNT_ID/<account>/g" \
    -e 's/art_v[0-9]+_[A-Za-z0-9_-]+((\?|%3F)expires(=|%3D)[0-9]+)?/<redacted>/g' \
    -e 's/"id": *"[^"]*"/"id": "<id>"/g'
}
say() { echo "$*" | redact; }

# Mints a token and prints its JSON result. Prints the wrangler error on failure.
mint() {
  local scope="$1" ttl="$2"
  (cd "$WRANGLER_DIR" && CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID" timeout 120 \
    npx --yes wrangler@4.158.0 artifacts repos issue-token "$ARTIFACTS_REPO" \
    --namespace "$ARTIFACTS_NAMESPACE" --scope "$scope" --ttl "$ttl" --json 2>&1)
}
plaintext_of() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s.slice(s.indexOf("{")));console.log((j.result??j).plaintext)})'; }
expires_of() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s.slice(s.indexOf("{")));const r=j.result??j;console.log(r.expires_at??r.expiresAt)})'; }

# GET info/refs for one service with one Authorization header value; prints the status
# and the time in milliseconds.
probe() {
  local remote="$1" service="$2" authorization="$3"
  local args=(-s -o /dev/null -w "%{http_code} %{time_total}")
  [ -n "$authorization" ] && args+=(-H "Authorization: $authorization")
  curl "${args[@]}" "$remote/info/refs?service=$service" |
    awk '{ printf "%s (%d ms)", $1, $2 * 1000 }'
}

row() {
  local label="$1" remote="$2" authorization="$3"
  say "$(printf '%-44s upload-pack %-14s receive-pack %s' "$label" \
    "$(probe "$remote" git-upload-pack "$authorization")" \
    "$(probe "$remote" git-receive-pack "$authorization")")"
}

say "== R5 token probe against $REMOTE"

say "-- minting tokens (values are never printed)"
short_json="$(mint read 60)"
SHORT="$(echo "$short_json" | plaintext_of)"
short_started="$(date +%s)"
say "read, ttl 60:        expires_at $(echo "$short_json" | expires_of)"
read_json="$(mint read 600)"
READ="$(echo "$read_json" | plaintext_of)"
say "read, ttl 600:       expires_at $(echo "$read_json" | expires_of)"
write_json="$(mint write 600)"
WRITE="$(echo "$write_json" | plaintext_of)"
say "write, ttl 600:      expires_at $(echo "$write_json" | expires_of)"
long_json="$(mint read 172800)"
say "read, ttl 172800:    expires_at $(echo "$long_json" | expires_of)"
say "read, ttl 31536001 (one second over the documented maximum):"
mint read 31536001 | grep -i -E "error|invalid|ttl|maximum|✘" | head -3 | redact

# Variants of the write token for the tamper tests.
WRITE_BASE="${WRITE%%\?*}"
WRITE_EXPIRES="${WRITE##*expires=}"
WRITE_TAMPERED="$WRITE_BASE?expires=$((WRITE_EXPIRES + 86400))"
BASIC_WRITE="$(printf 'x:%s' "$WRITE" | base64 -w0)"
BASIC_READ="$(printf 'x:%s' "$READ" | base64 -w0)"

say "-- validation matrix: GET info/refs?service=... on Artifacts directly"
row "no Authorization header" "$REMOTE" ""
row "garbage bearer" "$REMOTE" "Bearer art_v2_x_garbage?expires=9999999999"
row "write token (bearer)" "$REMOTE" "Bearer $WRITE"
row "write token (basic, token as password)" "$REMOTE" "Basic $BASIC_WRITE"
row "read token (bearer)" "$REMOTE" "Bearer $READ"
row "read token (basic)" "$REMOTE" "Basic $BASIC_READ"
row "write token, expiry edited +1 day" "$REMOTE" "Bearer $WRITE_TAMPERED"
row "write token, expiry suffix removed" "$REMOTE" "Bearer $WRITE_BASE"
row "write token on another repo name" "$OTHER_REPO_REMOTE" "Bearer $WRITE"
row "maintainer's initial token (bearer)" "$REMOTE" "Bearer $ARTIFACTS_TOKEN"

say "-- push with a read token is refused where?"
probe "$REMOTE" git-receive-pack "Bearer $READ" >/dev/null
curl -s -X POST -o /dev/null -w "POST git-receive-pack with read token: %{http_code}\n" \
  -H "Authorization: Bearer $READ" -H "Content-Type: application/x-git-receive-pack-request" \
  --data-binary "0000" "$REMOTE/git-receive-pack" | redact

say "-- expiry: wait until the 60 second token has expired, then probe it"
while [ $(($(date +%s) - short_started)) -lt 75 ]; do
  timeout 5 tail -f /dev/null
done
row "read token, 75 s after a 60 s ttl" "$REMOTE" "Bearer $SHORT"

say "-- timing: 10 validation requests with the write token"
for i in $(seq 1 10); do probe "$REMOTE" git-receive-pack "Bearer $WRITE"; echo; done |
  awk '{ gsub(/[()ms]/, "", $2); t[NR] = $2 } END { asort(t); printf "min %d ms, median %d ms, max %d ms\n", t[1], t[int((NR+1)/2)], t[NR] }'

say "== done. Throwaway tokens minted: four (60 s, 600 s, 600 s, 2 days), all for $ARTIFACTS_NAMESPACE/$ARTIFACTS_REPO."
