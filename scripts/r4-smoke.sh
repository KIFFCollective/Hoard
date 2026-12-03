#!/usr/bin/env bash
# R4 smoke test: real git-lfs uploads and downloads through presigned R2 URLs.
# Manual only, never run in CI. Needs the dev server running (pnpm run dev) or a
# deployed Worker, and .env with the Artifacts token and the R2 settings. Pushes to
# the Artifacts repo in .env and writes objects to the R2 bucket in .env.
#
#   PROXY=http://localhost:5199 bash scripts/r4-smoke.sh
#   PROXY=https://hoard.<subdomain>.workers.dev bash scripts/r4-smoke.sh
#
# BIG_MB sets the size of the large file (default 100).

set -u

cd "$(dirname "$0")/.."
set -a
. ./.env
set +a

PROXY="${PROXY:-http://localhost:5199}"
PROXY_SCHEME="${PROXY%%://*}"
PROXY_HOST="${PROXY#*://}"
BIG_MB="${BIG_MB:-100}"
REPO_PATH="git/$ARTIFACTS_NAMESPACE/$ARTIFACTS_REPO.git"
PROXY_REMOTE="$PROXY/$REPO_PATH"
R2_ENDPOINT="https://$ACCOUNT_ID.r2.cloudflarestorage.com/$R2_LFS_BUCKET"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Never let Git Credential Manager or a terminal prompt block the run (FINDINGS R0).
export GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never

TOKEN_URL_ENCODED="$(printf '%s' "$ARTIFACTS_TOKEN" | sed 's/?/%3F/g; s/=/%3D/g')"
BASIC_VALUE="$(printf 'x:%s' "$ARTIFACTS_TOKEN" | base64 -w0)"

redact() {
  sed -E \
    -e "s/$ACCOUNT_ID/<account>/g" \
    -e "s/$R2_ACCESS_KEY/<r2-key-id>/g" \
    -e "s#$BASIC_VALUE#<redacted>#g" \
    -e 's/art_v[0-9]+_[A-Za-z0-9_-]+((\?|%3F)expires(=|%3D)[0-9]+)?/<redacted>/g' \
    -e 's/(Authorization: (Basic|Bearer|AWS4-HMAC-SHA256)) .*/\1 <redacted>/I' \
    -e 's/X-Amz-Signature=[0-9a-f]+/X-Amz-Signature=<sig>/g' \
    -e 's/X-Amz-Credential=[^& ]+/X-Amz-Credential=<cred>/g'
}

say() { echo "$*" | redact; }
check() {
  if [ "$1" -eq 0 ]; then say "PASS: $2"; else say "FAIL: $2 (exit $1)"; fi
}

git_plain() { timeout 900 git -c credential.helper= "$@"; }
printf '%s://x:%s@%s\n' "$PROXY_SCHEME" "$TOKEN_URL_ENCODED" "$PROXY_HOST" >"$WORK/credentials"
git_helper() { git_plain -c credential.helper="store --file=$WORK/credentials" "$@"; }
git_bearer() { git_plain -c http.extraHeader="Authorization: Bearer $ARTIFACTS_TOKEN" "$@"; }
# The same header, but scoped to the proxy URL, so git-lfs does not send it to R2.
git_scoped() { git_plain -c "http.$PROXY/.extraHeader=Authorization: Bearer $ARTIFACTS_TOKEN" "$@"; }

# HEAD an object in R2 with the S3 key pair and print its status and size.
r2_head() {
  curl -s -m 30 -o /dev/null -I -w "status=%{http_code} size=%header{content-length}" \
    --aws-sigv4 "aws:amz:auto:s3" --user "$R2_ACCESS_KEY:$R2_SECRET_ACCESS_KEY" \
    "$R2_ENDPOINT/$ARTIFACTS_NAMESPACE/$ARTIFACTS_REPO/$1"
}

oid_of() { sha256sum "$1" | cut -d' ' -f1; }

say "== R4 run against $PROXY_REMOTE, bucket $R2_LFS_BUCKET, large file $BIG_MB MB"

say "-- T1: clone through the proxy (credential helper)"
GIT_LFS_SKIP_SMUDGE=1 git_helper clone -q "$PROXY_REMOTE" "$WORK/up" 2>&1 | redact
check "${PIPESTATUS[0]}" "clone"

say "-- T2: push a 1 KiB and a $BIG_MB MB LFS file"
stamp="$(date +%s)"
small="r4-small-$stamp.bin"
big="r4-big-$stamp.bin"
head -c 1024 /dev/urandom >"$WORK/up/$small"
head -c $((BIG_MB * 1024 * 1024)) /dev/urandom >"$WORK/up/$big"
cp "$WORK/up/$small" "$WORK/up/$big" "$WORK/"
git -C "$WORK/up" add "$small" "$big"
git -C "$WORK/up" commit -q -m "R4 test: LFS files of 1 KiB and $BIG_MB MB"
start="$(date +%s)"
GIT_TRACE=1 GIT_CURL_VERBOSE=1 git_helper -C "$WORK/up" push origin HEAD >"$WORK/t2.trace" 2>&1
status=$?
say "push took $(($(date +%s) - start))s"
grep -E 'HTTP: (POST|PUT)|> (PUT|POST) |> (Host|Content-Type|Content-Length|Authorization):|< HTTP/' \
  "$WORK/t2.trace" | sed -E 's/^[0-9:.]+ //' | sort | uniq -c | redact
check "$status" "LFS push of both files"

say "-- T3: both objects are in R2 with the right size"
for name in "$small" "$big"; do
  result="$(r2_head "$(oid_of "$WORK/$name")")"
  expected="$(wc -c <"$WORK/$name" | tr -d ' ')"
  say "$name: $result (expected size=$expected)"
  [ "$result" = "status=200 size=$expected" ]
  check $? "$name stored in R2"
done

say "-- T4: fresh clone and git lfs pull download both files"
GIT_LFS_SKIP_SMUDGE=1 git_helper clone -q "$PROXY_REMOTE" "$WORK/down" 2>&1 | redact
start="$(date +%s)"
GIT_TRACE=1 git_helper -C "$WORK/down" lfs pull -I "$small,$big" >"$WORK/t4.trace" 2>&1
status=$?
say "lfs pull took $(($(date +%s) - start))s"
grep -E 'HTTP: (POST|GET)|HTTP: [0-9]{3}' "$WORK/t4.trace" | sed -E 's/^[0-9:.]+ //' | sort | uniq -c | redact
check "$status" "git lfs pull"
for name in "$small" "$big"; do
  [ "$(oid_of "$WORK/$name")" = "$(oid_of "$WORK/down/$name")" ]
  check $? "$name checksum matches after download"
done

say "-- T5: unscoped http.extraHeader is expected to FAIL: git-lfs sends the header to R2"
GIT_LFS_SKIP_SMUDGE=1 git_bearer clone -q "$PROXY_REMOTE" "$WORK/bearer" 2>&1 | redact
header_file="r4-bearer-$stamp.bin"
head -c 1024 /dev/urandom >"$WORK/bearer/$header_file"
git -C "$WORK/bearer" add "$header_file"
git -C "$WORK/bearer" commit -q -m "R4 test: bearer header mode"
GIT_TRACE=1 GIT_CURL_VERBOSE=1 git_bearer -C "$WORK/bearer" push origin HEAD >"$WORK/t5.trace" 2>&1
status=$?
grep -E '> PUT |> Authorization:|< HTTP/|<Code>|<Message>|error|Error' "$WORK/t5.trace" |
  sed -E 's/^[0-9:.]+ //' | sort | uniq -c | head -20 | redact
[ "$status" -ne 0 ]
check $? "unscoped header mode fails as expected (R2 rejects the extra Authorization header)"

say "-- T6: http.<proxy-url>/.extraHeader keeps the header off R2"
GIT_LFS_SKIP_SMUDGE=1 git_scoped clone -q "$PROXY_REMOTE" "$WORK/scoped" 2>&1 | redact
scoped_file="r4-scoped-$stamp.bin"
head -c 1024 /dev/urandom >"$WORK/scoped/$scoped_file"
git -C "$WORK/scoped" add "$scoped_file"
git -C "$WORK/scoped" commit -q -m "R4 test: URL-scoped extraHeader"
GIT_CURL_VERBOSE=1 git_scoped -C "$WORK/scoped" push origin HEAD >"$WORK/t6.trace" 2>&1
status=$?
grep -E '> (PUT|POST) |> Host:|> Authorization:|< HTTP/' "$WORK/t6.trace" |
  sed -E 's/^[0-9:.]+ //; s/\?X-Amz[^ ]*/?<presign>/' | uniq -c | redact
check "$status" "LFS push with URL-scoped header"

say "== done. Batch log lines are in the dev server output or void project logs."
