#!/usr/bin/env bash
# B1 handler checks with curl: dedupe, access refusals, locks/verify, per-object errors.
# Manual only, never run in CI. Needs .env (write token in ARTIFACTS_TOKEN) and wrangler
# logged in (it mints one 10 minute read token, never printed).
#
#   PROXY=https://hoard.<subdomain>.workers.dev EXISTING_OID=<oid> EXISTING_SIZE=<bytes> \
#     bash scripts/b1-checks.sh
#
# EXISTING_OID must be an object already stored for the repo in .env.

set -u

cd "$(dirname "$0")/.."
set -a
. ./.env
set +a

: "${PROXY:?set PROXY}" "${EXISTING_OID:?set EXISTING_OID}" "${EXISTING_SIZE:?set EXISTING_SIZE}"
LFS="$PROXY/git/$ARTIFACTS_NAMESPACE/$ARTIFACTS_REPO.git/info/lfs"
MISSING_OID="$(printf 'hoard b1 missing %s' "$(date +%s%N)" | sha256sum | cut -d' ' -f1)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

READ_TOKEN="$(cd "$WORK" && CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID" timeout 120 \
  npx --yes wrangler@4.158.0 artifacts repos issue-token "$ARTIFACTS_REPO" \
  --namespace "$ARTIFACTS_NAMESPACE" --scope read --ttl 600 --json 2>/dev/null |
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s.slice(s.indexOf("{")));console.log((j.result??j).plaintext)})')"

pass=0
fail=0
# expect <label> <expected status> <expected body fragment> <curl args...>
expect() {
  local label="$1" want_status="$2" want_body="$3"
  shift 3
  local status body
  status="$(curl -s -o "$WORK/body" -w '%{http_code}' "$@")"
  body="$(tr -d '\n' <"$WORK/body" | sed -E 's/X-Amz-[A-Za-z]+=[^&"]+/X-Amz-…/g' | cut -c1-160)"
  if [ "$status" = "$want_status" ] && grep -q -- "$want_body" "$WORK/body"; then
    echo "PASS: $label ($status) $body"
    pass=$((pass + 1))
  else
    echo "FAIL: $label (got $status, want $want_status with '$want_body') $body"
    fail=$((fail + 1))
  fi
}

batch() {
  local operation="$1" oid="$2" size="$3"
  shift 3
  expect_args=(-X POST -H "Content-Type: application/vnd.git-lfs+json"
    -H "Accept: application/vnd.git-lfs+json"
    -d "{\"operation\":\"$operation\",\"transfers\":[\"basic\"],\"objects\":[{\"oid\":\"$oid\",\"size\":$size}]}"
    "$@" "$LFS/objects/batch")
}

W="Authorization: Bearer $ARTIFACTS_TOKEN"
R="Authorization: Bearer $READ_TOKEN"

echo "== B1 checks against $LFS"

batch upload "$EXISTING_OID" "$EXISTING_SIZE"
expect "no credentials: 401 with LFS-Authenticate" 401 "Credentials needed" -D "$WORK/headers" "${expect_args[@]}"
grep -qi '^lfs-authenticate: Basic' "$WORK/headers" && echo "      LFS-Authenticate header present" || echo "      LFS-Authenticate header MISSING"

batch upload "$EXISTING_OID" "$EXISTING_SIZE" -H "Authorization: Bearer art_v2_x_garbage"
expect "garbage token: 401" 401 "Credentials needed" "${expect_args[@]}"

batch upload "$EXISTING_OID" "$EXISTING_SIZE" -H "$R"
expect "read token uploading: 403" 403 "Forbidden" "${expect_args[@]}"

batch upload "$EXISTING_OID" "$EXISTING_SIZE" -H "$W"
expect "upload of a stored object: no actions (dedupe)" 200 "\"authenticated\":true}" "${expect_args[@]}"

batch upload "$MISSING_OID" 7 -H "$W"
expect "upload of a new object: checksum header in the action" 200 "x-amz-checksum-sha256" "${expect_args[@]}"

batch download "$EXISTING_OID" "$EXISTING_SIZE" -H "$R"
expect "read token downloading: download action" 200 "\"download\"" "${expect_args[@]}"

batch download "$MISSING_OID" 7 -H "$R"
expect "download of a missing object: per-object 404" 200 "\"code\":404" "${expect_args[@]}"

batch download "$EXISTING_OID" $((EXISTING_SIZE + 1)) -H "$R"
expect "download with the wrong size: per-object 422" 200 "\"code\":422" "${expect_args[@]}"

lock=(-X POST -H "Content-Type: application/vnd.git-lfs+json" -d '{}' "$LFS/locks/verify")
expect "locks/verify with a write token: no locks" 200 '"ours":\[\]' -H "$W" "${lock[@]}"
expect "locks/verify with a read token: 403" 403 "Forbidden" -H "$R" "${lock[@]}"

echo "== $pass passed, $fail failed"
[ "$fail" -eq 0 ]
