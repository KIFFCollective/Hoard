#!/usr/bin/env bash
# B2 integration test: real git and git-lfs against a fresh throwaway repo, through hoard.
# Manual only, never run in CI. Creates its own repo with scripts/create-repo.sh and mints
# its own short-lived tokens, so it does not use ARTIFACTS_TOKEN from .env. Deletes the
# repo and its R2 objects at the end unless KEEP=1.
#
#   PROXY=https://hoard.<subdomain>.workers.dev bash scripts/b2-integration.sh
#
# Needs .env (ACCOUNT_ID, ARTIFACTS_NAMESPACE, R2_*) and wrangler logged in with
# Artifacts write access. BIG_MB sets the large file size (default 50).

set -u

cd "$(dirname "$0")/.."
PROJECT_DIR="$(pwd)"
set -a
. ./.env
set +a

: "${PROXY:?set PROXY}"
NAMESPACE="${ARTIFACTS_NAMESPACE:?set ARTIFACTS_NAMESPACE in .env}"
REPO="lfsx-test-b2-$(date +%s)"
BIG_MB="${BIG_MB:-50}"
REMOTE="$PROXY/git/$NAMESPACE/$REPO.git"
LFS="$REMOTE/info/lfs"
ARTIFACTS_REMOTE_URL="https://$ACCOUNT_ID.artifacts.cloudflare.net/git/$NAMESPACE/$REPO.git"
R2_PREFIX="https://$ACCOUNT_ID.r2.cloudflarestorage.com/$R2_LFS_BUCKET/$NAMESPACE/$REPO"

WORK="$(mktemp -d)"
export GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never
# GIT_TERMINAL_PROMPT only blocks terminal prompts. An inherited askpass helper (for
# example VS Code's, or Git for Windows' git-askpass.exe) would wait forever for an
# answer once a bad credential is rejected (FINDINGS B2). Answer every askpass with a
# refusal instead, so git fails fast like a user pressing cancel.
printf '#!/bin/sh\nexit 1\n' >"$WORK/no-askpass"
chmod +x "$WORK/no-askpass"
export GIT_ASKPASS="$WORK/no-askpass" SSH_ASKPASS="$WORK/no-askpass"

pass=0
fail=0
STORED_OIDS=()

redact() {
  sed -E -e "s/$ACCOUNT_ID/<account>/g" \
    -e 's/art_v[0-9]+_[A-Za-z0-9_-]+((\?|%3F)expires(=|%3D)[0-9]+)?/<redacted>/g' \
    -e 's/X-Amz-(Credential|Signature)=[^& "]+/X-Amz-\1=<…>/g'
}
say() { echo "$*" | redact; }
check() {
  if [ "$1" -eq 0 ]; then
    say "PASS: $2"
    pass=$((pass + 1))
  else
    say "FAIL: $2"
    fail=$((fail + 1))
  fi
}
oid_of() { sha256sum "$1" | cut -d' ' -f1; }
encode() { printf '%s' "$1" | sed 's/?/%3F/g; s/=/%3D/g'; }

cleanup() {
  if [ "${KEEP:-0}" = "1" ]; then
    say "KEEP=1: leaving $NAMESPACE/$REPO and its R2 objects in place"
  else
    say "-- cleanup: deleting $NAMESPACE/$REPO and its R2 objects"
    for oid in "${STORED_OIDS[@]}"; do
      curl -s -o /dev/null -X DELETE --aws-sigv4 "aws:amz:auto:s3" \
        --user "$R2_ACCESS_KEY:$R2_SECRET_ACCESS_KEY" "$R2_PREFIX/$oid"
    done
    (cd "$WORK" && CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID" timeout 120 npx --yes wrangler@4.158.0 \
      artifacts repos delete "$REPO" --namespace "$NAMESPACE" --force >/dev/null 2>&1) &&
      say "    repo deleted" || say "    repo delete FAILED; remove $NAMESPACE/$REPO by hand"
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

wrangler_json() {
  (cd "$WORK" && CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID" timeout 120 npx --yes wrangler@4.158.0 "$@" --json 2>/dev/null) |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s.slice(s.indexOf("{")));console.log((j.result??j).plaintext??"")})'
}

# A credential store file per token, as a real user's helper would hold it.
credentials_for() {
  printf '%s://x:%s@%s\n' "${PROXY%%://*}" "$(encode "$1")" "${PROXY#*://}" >"$WORK/$2.credentials"
}
g_as() {
  local who="$1"
  shift
  timeout 900 git -c credential.helper= -c credential.helper="store --file=$WORK/$who.credentials" \
    -c core.autocrlf=false "$@"
}
# Artifacts can return a transient 503 (FINDINGS B1); clone retries once.
clone_as() {
  local who="$1"
  shift
  g_as "$who" clone -q "$@" 2>"$WORK/clone.err" && return 0
  say "    clone failed once ($(tail -1 "$WORK/clone.err")), retrying"
  rm -rf "${@: -1}"
  g_as "$who" clone -q "$@"
}
r2_size() {
  curl -s -m 30 -o /dev/null -I -w '%{http_code} %header{content-length}' --aws-sigv4 "aws:amz:auto:s3" \
    --user "$R2_ACCESS_KEY:$R2_SECRET_ACCESS_KEY" "$R2_PREFIX/$1"
}

say "== B2 integration test: $REMOTE, large file $BIG_MB MB"

say "-- setup: create and seed $REPO with scripts/create-repo.sh"
TOKEN_FILE="$WORK/write.token" TTL=3600 PROXY="$PROXY" NAMESPACE="$NAMESPACE" \
  bash "$PROJECT_DIR/scripts/create-repo.sh" "$REPO" >"$WORK/create.log" 2>&1
check $? "repo created and seeded"
WRITE_TOKEN="$(tr -d '\r\n' <"$WORK/write.token")"
READ_TOKEN="$(wrangler_json artifacts repos issue-token "$REPO" --namespace "$NAMESPACE" --scope read --ttl 900)"
[ -n "$READ_TOKEN" ]
check $? "read token minted (15 minutes)"
credentials_for "$WRITE_TOKEN" writer
credentials_for "$READ_TOKEN" reader
credentials_for "art_v2_x_not-a-real-token" stranger

say "-- 1: clone, add a $BIG_MB MB .bin with plain git add (seeded pattern), push"
clone_as writer "$REMOTE" "$WORK/one"
check $? "clone"
head -c $((BIG_MB * 1024 * 1024)) /dev/urandom >"$WORK/big.bin"
cp "$WORK/big.bin" "$WORK/one/big.bin"
BIG_OID="$(oid_of "$WORK/big.bin")"
STORED_OIDS+=("$BIG_OID")
git -C "$WORK/one" add big.bin
git -C "$WORK/one" -c user.name=b2 -c user.email=b2@invalid commit -q -m "add big.bin"
start="$(date +%s)"
g_as writer -C "$WORK/one" push -q origin main >"$WORK/push1.log" 2>&1
check $? "push ($(($(date +%s) - start))s)"
git -C "$WORK/one" lfs ls-files | grep -q "big.bin"
check $? "git-lfs tracks big.bin without git lfs track"
[ "$(r2_size "$BIG_OID")" = "200 $((BIG_MB * 1024 * 1024))" ]
check $? "R2 holds big.bin at full size"
GIT_LFS_SKIP_SMUDGE=1 clone_as writer "$REMOTE" "$WORK/pointer"
head -1 "$WORK/pointer/big.bin" | grep -q '^version https://git-lfs.github.com/spec/v1$'
check $? "Artifacts holds a pointer ($(wc -c <"$WORK/pointer/big.bin" | tr -d ' ') bytes)"

say "-- 2: delete the clone, clone fresh, git lfs pull, compare checksums"
rm -rf "$WORK/one"
start="$(date +%s)"
clone_as writer "$REMOTE" "$WORK/two"
check $? "fresh clone ($(($(date +%s) - start))s, files downloaded during checkout)"
g_as writer -C "$WORK/two" lfs pull >/dev/null 2>&1
check $? "git lfs pull"
[ "$(oid_of "$WORK/two/big.bin")" = "$BIG_OID" ]
check $? "checksum matches"

say "-- 3: push the same content again, confirm no second upload"
cp "$WORK/big.bin" "$WORK/two/big-copy.bin"
git -C "$WORK/two" add big-copy.bin
git -C "$WORK/two" -c user.name=b2 -c user.email=b2@invalid commit -q -m "same bytes, new name"
GIT_TRACE=1 g_as writer -C "$WORK/two" push origin main >"$WORK/push3.trace" 2>&1
check $? "push of identical content"
puts="$(grep -c 'HTTP: PUT' "$WORK/push3.trace")"
[ "$puts" -eq 0 ]
check $? "no upload to R2 (PUT requests: $puts)"

say "-- 4: download with a bad token fails cleanly"
GIT_LFS_SKIP_SMUDGE=1 clone_as writer "$REMOTE" "$WORK/four"
# The 120 second limit is a safety net; with no-askpass this fails within seconds.
timeout 120 git -c credential.helper= -c credential.helper="store --file=$WORK/stranger.credentials" \
  -C "$WORK/four" lfs pull >"$WORK/pull4.log" 2>&1
status=$?
[ "$status" -ne 0 ] && head -1 "$WORK/four/big.bin" | grep -q '^version https://git-lfs'
check $? "bad token: git lfs pull fails (exit $status) and the file stays a pointer"
grep -m1 -i -E "error|denied|credentials|401|403" "$WORK/pull4.log" | redact | sed 's/^/    /'

say "-- 5: an LFS upload with a read token is refused"
clone_as reader "$REMOTE" "$WORK/five"
check $? "read token can clone"
head -c 4096 /dev/urandom >"$WORK/five/reader.bin"
git -C "$WORK/five" add reader.bin
git -C "$WORK/five" -c user.name=b2 -c user.email=b2@invalid commit -q -m "reader tries to push"
GIT_TRACE=1 g_as reader -C "$WORK/five" push origin main >"$WORK/push5.trace" 2>&1
status=$?
# git asks info/refs?service=git-receive-pack before the LFS pre-push hook runs, so
# Artifacts usually refuses a read token before hoard's LFS route is reached
# (FINDINGS B2). Either layer refusing is correct.
[ "$status" -ne 0 ]
check $? "read-token push refused (exit $status)"
grep -m1 -E "HTTP: 403|returned error: 403|Forbidden" "$WORK/push5.trace" | redact | sed 's/^/    /'
# hoard's own LFS refusal, as seen by anyone calling the batch API directly.
READER_OID="$(oid_of "$WORK/five/reader.bin")"
status="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Authorization: Bearer $READ_TOKEN" \
  -H "Content-Type: application/vnd.git-lfs+json" \
  -d "{\"operation\":\"upload\",\"objects\":[{\"oid\":\"$READER_OID\",\"size\":4096}]}" \
  "$LFS/objects/batch")"
[ "$status" = "403" ]
check $? "LFS batch upload with a read token: 403 (got $status)"
[ "$(r2_size "$READER_OID" | cut -d' ' -f1)" = "404" ]
check $? "nothing stored in R2 for the refused file"

say "-- 6: bytes that do not match the oid are rejected by R2"
printf 'the real content %s\n' "$(date +%s%N)" >"$WORK/real.txt"
printf 'other content!!! %s\n' "$(date +%s%N)" >"$WORK/fake.txt"
CLAIM_OID="$(oid_of "$WORK/real.txt")"
CLAIM_SIZE="$(wc -c <"$WORK/real.txt" | tr -d ' ')"
curl -s -X POST -H "Authorization: Bearer $WRITE_TOKEN" \
  -H "Content-Type: application/vnd.git-lfs+json" -H "Accept: application/vnd.git-lfs+json" \
  -d "{\"operation\":\"upload\",\"objects\":[{\"oid\":\"$CLAIM_OID\",\"size\":$CLAIM_SIZE}]}" \
  "$LFS/objects/batch" >"$WORK/claim.json"
read -r HREF CHECKSUM < <(node -e '
  const o = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).objects[0];
  const a = o.actions.upload;
  console.log(a.href, a.header["x-amz-checksum-sha256"]);' "$WORK/claim.json")
status="$(curl -s -o "$WORK/put6.xml" -w '%{http_code}' -X PUT --data-binary @"$WORK/fake.txt" \
  -H "x-amz-checksum-sha256: $CHECKSUM" "$HREF")"
[ "$status" = "400" ] && grep -q "BadDigest" "$WORK/put6.xml"
check $? "mismatched bytes rejected by R2 ($status $(grep -o '<Code>[^<]*' "$WORK/put6.xml" | cut -c7-))"
[ "$(r2_size "$CLAIM_OID" | cut -d' ' -f1)" = "404" ]
check $? "nothing stored under the claimed oid"

say "-- 7: token contract check (FINDINGS R5); option A depends on these answers"
probe() {
  curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $2" \
    "$ARTIFACTS_REMOTE_URL/info/refs?service=$1"
}
[ "$(probe git-upload-pack "$READ_TOKEN")" = "200" ]
check $? "read token, upload-pack: 200"
r="$(probe git-receive-pack "$READ_TOKEN")"
[ "$r" = "403" ]
check $? "read token, receive-pack: 403 (got $r; a 200 here makes option A's write check unsafe)"
[ "$(probe git-receive-pack "$WRITE_TOKEN")" = "200" ]
check $? "write token, receive-pack: 200"
[ "$(probe git-upload-pack "art_v2_x_not-a-real-token")" = "401" ]
check $? "unknown token: 401"

say "-- 8: an expired token gets 401 from hoard, and git asks for a new one (B6)"
SHORT_TOKEN="$(wrangler_json artifacts repos issue-token "$REPO" --namespace "$NAMESPACE" --scope read --ttl 60)"
[ -n "$SHORT_TOKEN" ]
check $? "60 second read token minted"
credentials_for "$SHORT_TOKEN" short
GIT_LFS_SKIP_SMUDGE=1 clone_as short "$REMOTE" "$WORK/eight"
check $? "clone with the token before it expires"
# Wait until a few seconds past the token's ?expires= label.
LABEL="$(printf '%s' "$SHORT_TOKEN" | sed -n 's/.*?expires=\([0-9]*\)$/\1/p')"
WAIT=$((LABEL + 3 - $(date +%s)))
say "    waiting ${WAIT}s for the token to expire"
[ "$WAIT" -gt 0 ] && sleep "$WAIT"
# Artifacts itself must refuse it now, or the label is ahead of the real expiry and
# hoard would turn away a token Artifacts still accepts.
r="$(probe git-upload-pack "$SHORT_TOKEN")"
[ "$r" = "403" ]
check $? "Artifacts refuses the token after its label (got $r)"
curl -s -o /dev/null -D "$WORK/h8git" -H "Authorization: Bearer $SHORT_TOKEN" \
  "$REMOTE/info/refs?service=git-upload-pack"
head -1 "$WORK/h8git" | grep -q " 401" && grep -qi '^www-authenticate: Basic' "$WORK/h8git"
check $? "hoard Git route: 401 with WWW-Authenticate"
curl -s -o /dev/null -D "$WORK/h8lfs" -X POST -H "Authorization: Bearer $SHORT_TOKEN" \
  -H "Content-Type: application/vnd.git-lfs+json" \
  -d "{\"operation\":\"download\",\"objects\":[{\"oid\":\"$BIG_OID\",\"size\":1}]}" \
  "$LFS/objects/batch"
head -1 "$WORK/h8lfs" | grep -q " 401" && grep -qi '^lfs-authenticate: Basic' "$WORK/h8lfs"
check $? "hoard LFS route: 401 with LFS-Authenticate"
# A second helper after the store logs what git asks of it. On a 401 git should tell
# every helper to erase the stored token, and on the next run ask for a new one.
HELPER_LOG="$WORK/helper8.log"
: >"$HELPER_LOG"
g_short() {
  timeout 300 git -c credential.helper= -c credential.helper="store --file=$WORK/short.credentials" \
    -c credential.helper="!f() { echo \"\$1\" >>'$HELPER_LOG'; }; f" "$@"
}
g_short -C "$WORK/eight" fetch -q >"$WORK/fetch8a.log" 2>&1
[ $? -ne 0 ] && grep -qx erase "$HELPER_LOG" && ! grep -q . "$WORK/short.credentials"
check $? "git fetch fails, and git erases the stored token (helper log: $(tr '\n' ' ' <"$HELPER_LOG"))"
redact <"$WORK/fetch8a.log" | tail -1 | sed 's/^/    /'
: >"$HELPER_LOG"
g_short -C "$WORK/eight" fetch -q >"$WORK/fetch8b.log" 2>&1
grep -qx get "$HELPER_LOG"
check $? "the next git fetch asks the helper for a new token (helper log: $(tr '\n' ' ' <"$HELPER_LOG"))"
# git-lfs: put the expired token back and pull the LFS file.
credentials_for "$SHORT_TOKEN" short
: >"$HELPER_LOG"
g_short -C "$WORK/eight" lfs pull >"$WORK/lfs8.log" 2>&1
[ $? -ne 0 ] && grep -qx erase "$HELPER_LOG" && grep -qx get "$HELPER_LOG"
check $? "git lfs pull: erases the token and asks for a new one in the same run (helper log: $(tr '\n' ' ' <"$HELPER_LOG"))"

say "== $pass passed, $fail failed"
[ "$fail" -eq 0 ]
