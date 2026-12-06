#!/usr/bin/env bash
# B2 integration test: real git and git-lfs against a fresh throwaway repo, through hoard.
# Manual only, never run in CI. Creates its own repo and mints its own short-lived tokens
# through hoard's admin routes (B7), so it does not use ARTIFACTS_TOKEN from .env. Forks it
# twice (B8): through hoard, and with the Artifacts REST API using ARTIFACTS_API_TOKEN.
# Also creates a blank repo (`"template": false`) and checks it has no parent.
# Deletes the repos and their R2 objects through the admin route at the end unless KEEP=1.
#
#   PROXY=https://hoard.<subdomain>.workers.dev bash scripts/b2-integration.sh
#
# Needs .env (ACCOUNT_ID, ARTIFACTS_NAMESPACE, ARTIFACTS_API_TOKEN, R2_*, and ADMIN_TOKEN with the same value
# as the hoard under test) and the namespace's template repo (README, "Admin routes").
# BIG_MB sets the large file size (default 50).

set -u

cd "$(dirname "$0")/.."
set -a
. ./.env
set +a

: "${PROXY:?set PROXY}"
: "${ADMIN_TOKEN:?set ADMIN_TOKEN in .env, the same value as the hoard under test}"
: "${ARTIFACTS_API_TOKEN:?set ARTIFACTS_API_TOKEN in .env (used to make a fork outside hoard)}"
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
# A global core.hooksPath (on the maintainer's machine, the GitHub Access Broker's hooks)
# replaces .git/hooks, so git-lfs's pre-push hook never runs and pushes upload nothing to
# R2. Point every git in this script at a hooks folder holding only the standard LFS
# pre-push hook, as a user's clone would have.
mkdir -p "$WORK/hooks"
printf '#!/bin/sh
exec git lfs pre-push "$@"
' >"$WORK/hooks/pre-push"
chmod +x "$WORK/hooks/pre-push"
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0="$WORK/hooks"

pass=0
fail=0
STORED_OIDS=()
REPO_DELETED=0
# Forks (B8): one made through hoard, one made with the Artifacts REST API directly, the
# way the dashboard or another tool would.
FORK="$REPO-fork"
OTHER_FORK="$REPO-rest"
FORKS_DELETED=0
# A blank repo, created with "template": false (no template, no seeded .gitattributes).
BLANK="$REPO-blank"
BLANK_DELETED=0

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
    if [ "$BLANK_DELETED" != "1" ]; then
      if [ "$(admin DELETE "/admin/repos/$NAMESPACE/$BLANK")" = "200" ]; then
        say "-- cleanup: deleted blank repo $NAMESPACE/$BLANK"
      else
        say "-- cleanup: delete FAILED; remove $NAMESPACE/$BLANK by hand"
      fi
    fi
    if [ "$FORKS_DELETED" != "1" ]; then
      # The run stopped before step 12. Deleting a repo that was never made is harmless.
      for repo in "$FORK" "$OTHER_FORK"; do
        if [ "$(admin DELETE "/admin/repos/$NAMESPACE/$repo")" = "200" ]; then
          say "-- cleanup: deleted fork $NAMESPACE/$repo and its R2 objects"
        else
          say "-- cleanup: delete FAILED; remove $NAMESPACE/$repo and R2 prefix $NAMESPACE/$repo/ by hand"
        fi
      done
    fi
    if [ "$REPO_DELETED" != "1" ]; then
      # The run stopped before step 11; delete through the admin route anyway.
      say "-- cleanup: deleting $NAMESPACE/$REPO and its R2 objects"
      if [ "$(admin DELETE "/admin/repos/$NAMESPACE/$REPO")" = "200" ]; then
        say "    deleted"
      else
        say "    delete FAILED; remove $NAMESPACE/$REPO and R2 prefix $NAMESPACE/$REPO/ by hand"
      fi
    fi
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

# Calls an admin route and prints the HTTP status. The body (which may hold a freshly
# minted token) stays in $WORK/admin.json, inside the work folder that cleanup deletes.
admin() {
  local method="$1" path="$2" body="${3:-}"
  if [ -n "$body" ]; then
    curl -s -m 120 -o "$WORK/admin.json" -w '%{http_code}' -X "$method" \
      -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" -d "$body" \
      "$PROXY$path"
  else
    curl -s -m 120 -o "$WORK/admin.json" -w '%{http_code}' -X "$method" \
      -H "Authorization: Bearer $ADMIN_TOKEN" "$PROXY$path"
  fi
}
# Reads one top-level field of the last admin answer.
admin_field() {
  node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=j[process.argv[2]];console.log(v===undefined?"":v)' \
    "$WORK/admin.json" "$1"
}
# The state of one token in the last token listing, or "missing".
token_state() {
  node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const t=(j.tokens||[]).find(t=>t.id===process.argv[2]);console.log(t?t.state:"missing")' \
    "$WORK/admin.json" "$1"
}
# Mints a token through the admin route and prints it. Arguments: scope, ttl in seconds.
# The token's id stays readable with `admin_field token_id`.
mint() {
  [ "$(admin POST "/admin/repos/$NAMESPACE/$REPO/tokens" "{\"scope\":\"$1\",\"ttl\":$2}")" = "201" ] &&
    admin_field token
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

say "-- 0: admin routes (B7): refusals"
r="$(curl -s -o /dev/null -w '%{http_code}' -X POST -d '{}' "$PROXY/admin/repos")"
[ "$r" = "401" ]
check $? "no admin token: 401 (got $r)"
r="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Authorization: Bearer wrong-admin-token" \
  -d '{}' "$PROXY/admin/repos")"
[ "$r" = "401" ]
check $? "wrong admin token: 401 (got $r)"
r="$(admin POST /admin/repos "{\"namespace\":\"$NAMESPACE\",\"name\":\"template\"}")"
[ "$r" = "400" ]
check $? "the reserved template name: 400 (got $r)"
# A namespace that does not exist is refused before anything is created, whatever the
# template choice. lfsx-test-no-such-ns is never created by any script.
for choice in "" ',"template":true' ',"template":false'; do
  r="$(admin POST /admin/repos "{\"namespace\":\"lfsx-test-no-such-ns\",\"name\":\"$REPO\"$choice}")"
  [ "$r" = "404" ] && grep -q "does not exist" "$WORK/admin.json"
  check $? "unknown namespace${choice:+ ($choice)}: 404 that names it (got $r)"
done

say "-- setup: create $REPO from the template through POST /admin/repos"
r="$(admin POST /admin/repos "{\"namespace\":\"$NAMESPACE\",\"name\":\"$REPO\",\"ttl\":3600}")"
[ "$r" = "201" ] && [ "$(admin_field remote)" = "$REMOTE" ] && [ "$(admin_field scope)" = "write" ] &&
  [ "$(admin_field created_from)" = "template" ]
check $? "repo created: 201, hoard remote, write token, created_from template (got $r)"
WRITE_TOKEN="$(admin_field token)"
r="$(admin POST /admin/repos "{\"namespace\":\"$NAMESPACE\",\"name\":\"$REPO\"}")"
[ "$r" = "409" ]
check $? "creating it again: 409 (got $r)"

say "-- setup: a blank repo with \"template\": false"
r="$(admin POST /admin/repos "{\"namespace\":\"$NAMESPACE\",\"name\":\"$BLANK\",\"ttl\":600,\"template\":false}")"
[ "$r" = "201" ] && [ "$(admin_field created_from)" = "blank" ] &&
  [ "$(admin_field remote)" = "$PROXY/git/$NAMESPACE/$BLANK.git" ]
check $? "blank repo created: 201, created_from blank (got $r)"
BLANK_TOKEN="$(admin_field token)"
r="$(admin POST /admin/repos "{\"namespace\":\"$NAMESPACE\",\"name\":\"$BLANK-x\",\"template\":\"no\"}")"
[ "$r" = "400" ]
check $? "a template value that is not true or false: 400 (got $r)"
r="$(admin POST "/admin/repos/$NAMESPACE/$BLANK/copy-from-parent")"
[ "$r" = "409" ]
check $? "copy-from-parent on a blank repo (not a fork): 409 (got $r)"
credentials_for "$BLANK_TOKEN" blank
g_as blank ls-remote "$PROXY/git/$NAMESPACE/$BLANK.git" >"$WORK/blank.refs" 2>/dev/null &&
  [ ! -s "$WORK/blank.refs" ]
check $? "the blank repo answers git ls-remote through hoard with no refs"
r="$(admin DELETE "/admin/repos/$NAMESPACE/$BLANK")"
[ "$r" = "200" ]
check $? "blank repo deleted through the admin route (got $r)"
[ "$r" = "200" ] && BLANK_DELETED=1

READ_TOKEN="$(mint read 900)"
[ -n "$READ_TOKEN" ]
check $? "read token minted through the admin route (15 minutes)"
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
SHORT_TOKEN="$(mint read 60)"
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

say "-- 9: revoke a token through the admin route (B7); hoard refuses it at once"
REVOKE_TOKEN="$(mint read 600)"
REVOKE_ID="$(admin_field token_id)"
[ -n "$REVOKE_TOKEN" ] && [ -n "$REVOKE_ID" ]
check $? "read token minted for revocation"
# Prints hoard's status for info/refs and for an LFS batch with a token, e.g. "200 200".
hoard_status() {
  local git lfs
  git="$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $1" \
    "$REMOTE/info/refs?service=git-upload-pack")"
  lfs="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Authorization: Bearer $1" \
    -H "Content-Type: application/vnd.git-lfs+json" \
    -d "{\"operation\":\"download\",\"objects\":[{\"oid\":\"$BIG_OID\",\"size\":1}]}" \
    "$LFS/objects/batch")"
  echo "$git $lfs"
}
r="$(hoard_status "$REVOKE_TOKEN")"
[ "$r" = "200 200" ]
check $? "before revoking: git 200, LFS 200 (got $r)"
admin GET "/admin/repos/$NAMESPACE/$REPO/tokens" >/dev/null
[ "$(token_state "$REVOKE_ID")" = "active" ]
check $? "GET .../tokens lists it as active"
r="$(admin DELETE "/admin/repos/$NAMESPACE/$REPO/tokens/0000000000000000")"
[ "$r" = "404" ]
check $? "revoking an id that is not this repo's: 404 (got $r)"
r="$(admin DELETE "/admin/repos/$NAMESPACE/$REPO/tokens/$REVOKE_ID")"
[ "$r" = "200" ]
check $? "DELETE .../tokens/<id>: 200 (got $r)"
r="$(hoard_status "$REVOKE_TOKEN")"
[ "$r" = "403 403" ]
check $? "right after revoking: git 403, LFS 403 (got $r)"
admin GET "/admin/repos/$NAMESPACE/$REPO/tokens" >/dev/null
[ "$(token_state "$REVOKE_ID")" = "revoked" ]
check $? "GET .../tokens lists it as revoked"

say "-- 10: forks (B8): LFS files work in a fork made through hoard and in one made elsewhere"
# The answer of an LFS download batch for big.bin. Arguments: token, repo.
download_batch() {
  curl -s -m 30 -X POST -H "Authorization: Bearer $1" \
    -H "Content-Type: application/vnd.git-lfs+json" \
    -d "{\"operation\":\"download\",\"objects\":[{\"oid\":\"$BIG_OID\",\"size\":$((BIG_MB * 1024 * 1024))}]}" \
    "$PROXY/git/$NAMESPACE/$2.git/info/lfs/objects/batch"
}
# Clones a repo fresh, pulls its LFS files and compares big.bin. Arguments: who, repo.
clone_and_compare() {
  rm -rf "$WORK/$2"
  clone_as "$1" "$PROXY/git/$NAMESPACE/$2.git" "$WORK/$2" &&
    g_as "$1" -C "$WORK/$2" lfs pull >/dev/null 2>&1 &&
    [ "$(oid_of "$WORK/$2/big.bin")" = "$BIG_OID" ]
}

r="$(admin POST "/admin/repos/$NAMESPACE/$REPO/fork" "{\"name\":\"$FORK\",\"ttl\":3600}")"
COPIED="$(admin_field objects_copied)"
[ "$r" = "201" ] && [ "$(admin_field parent)" = "$REPO" ] &&
  [ "$(admin_field remote)" = "$PROXY/git/$NAMESPACE/$FORK.git" ] &&
  [ "$(admin_field more_objects_remaining)" = "false" ] &&
  [ "${COPIED:-0}" -ge "${#STORED_OIDS[@]}" ]
check $? "POST .../fork: 201, write token, ${COPIED:-?} objects copied (got $r)"
FORK_TOKEN="$(admin_field token)"
credentials_for "$FORK_TOKEN" forker
start="$(date +%s)"
clone_and_compare forker "$FORK"
check $? "hoard-made fork: fresh clone, git lfs pull, checksum matches ($(($(date +%s) - start))s)"
r="$(admin POST "/admin/repos/$NAMESPACE/$REPO/copy-from-parent")"
[ "$r" = "409" ]
check $? "copy-from-parent on a repo created from the template: 409 (got $r)"

# A fork made outside hoard, with the REST API (the token goes to curl on stdin).
r="$(printf 'header = "Authorization: Bearer %s"\n' "$ARTIFACTS_API_TOKEN" |
  curl -s -m 120 -o /dev/null -w '%{http_code}' -K - -X POST \
    -H "Content-Type: application/json" -d "{\"name\":\"$OTHER_FORK\"}" \
    "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/artifacts/namespaces/$NAMESPACE/repos/$REPO/fork")"
[ "$r" = "201" ]
check $? "fork made with the Artifacts REST API: 201 (got $r)"
r="$(admin POST "/admin/repos/$NAMESPACE/$OTHER_FORK/tokens" '{"scope":"read","ttl":3600}')"
OTHER_TOKEN="$(admin_field token)"
[ "$r" = "201" ] && [ -n "$OTHER_TOKEN" ]
check $? "read token for it minted through the admin route (got $r)"
download_batch "$OTHER_TOKEN" "$OTHER_FORK" | grep -q '"code":404'
check $? "before copy-from-parent: its LFS download batch answers 404 for big.bin"
r="$(admin POST "/admin/repos/$NAMESPACE/$OTHER_FORK/copy-from-parent" '{}')"
COPIED="$(admin_field objects_copied)"
[ "$r" = "200" ] && [ "$(admin_field parent)" = "$REPO" ] &&
  [ "$(admin_field more_objects_remaining)" = "false" ] &&
  [ "${COPIED:-0}" -ge "${#STORED_OIDS[@]}" ]
check $? "POST .../copy-from-parent: 200, parent read from source, ${COPIED:-?} objects copied (got $r)"
credentials_for "$OTHER_TOKEN" other
clone_and_compare other "$OTHER_FORK"
check $? "REST-made fork: fresh clone, git lfs pull, checksum matches"
r="$(admin POST "/admin/repos/$NAMESPACE/$OTHER_FORK/copy-from-parent" "{\"start_after\":\"not-an-oid\"}")"
[ "$r" = "400" ]
check $? "copy-from-parent with a bad cursor: 400 (got $r)"

say "-- 11: delete the repo through the admin route (B7)"
r="$(admin DELETE "/admin/repos/$NAMESPACE/$REPO")"
DELETED_COUNT="$(admin_field objects_trashed)"
[ "$r" = "200" ] && [ "$(admin_field more_objects_remaining)" = "false" ] &&
  [ "${DELETED_COUNT:-0}" -ge "${#STORED_OIDS[@]}" ]
check $? "DELETE /admin/repos/...: 200, ${DELETED_COUNT:-?} R2 objects moved to the trash (got $r)"
[ "$r" = "200" ] && REPO_DELETED=1
left=0
for oid in "${STORED_OIDS[@]}"; do
  [ "$(r2_size "$oid" | cut -d' ' -f1)" = "404" ] || left=$((left + 1))
done
[ "$left" -eq 0 ]
check $? "R2 no longer holds the repo's objects ($left left)"
# Artifacts' delete answers 202 and the Git endpoint follows a few seconds later
# (FINDINGS B7: under 5 seconds), so poll for up to 30 seconds.
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  r="$(probe git-upload-pack "$WRITE_TOKEN")"
  [ "$r" != "200" ] && break
  sleep 2
done
[ "$r" != "200" ]
check $? "Artifacts stops serving the repo within 30 seconds (info/refs: $r)"
r="$(admin DELETE "/admin/repos/$NAMESPACE/$REPO")"
[ "$r" = "200" ] && [ "$(admin_field objects_trashed)" = "0" ]
check $? "deleting it again is harmless: 200, 0 objects (got $r)"

say "-- 12: forks keep their LFS files after the parent is deleted (B8), then go too"
clone_and_compare forker "$FORK"
check $? "hoard-made fork after the parent's deletion: fresh clone, git lfs pull, checksum"
clone_and_compare other "$OTHER_FORK"
check $? "REST-made fork after the parent's deletion: fresh clone, git lfs pull, checksum"
forks_ok=0
for repo in "$FORK" "$OTHER_FORK"; do
  r="$(admin DELETE "/admin/repos/$NAMESPACE/$repo")"
  [ "$r" = "200" ] && [ "$(admin_field more_objects_remaining)" = "false" ] || forks_ok=1
done
[ "$forks_ok" -eq 0 ]
check $? "both forks deleted through the admin route"
[ "$forks_ok" -eq 0 ] && FORKS_DELETED=1

say "== $pass passed, $fail failed"
[ "$fail" -eq 0 ]
