#!/usr/bin/env bash
# R3 smoke test: drives real git and git-lfs through the hoard passthrough.
# Manual only, never run in CI. Needs the dev server running (pnpm run dev) or a
# deployed Worker, and a valid Artifacts write token in .env. Pushes small commits
# to the repo in .env.
#
#   PROXY=http://localhost:5199 bash scripts/r3-smoke.sh
#   PROXY=https://hoard.<subdomain>.workers.dev bash scripts/r3-smoke.sh
#
# Every line of output goes through `redact`, so the log can be quoted in
# docs/FINDINGS.md. Credentials only ever live in a temporary folder that is
# deleted on exit.

set -u

cd "$(dirname "$0")/.."
set -a
. ./.env
set +a

PROXY="${PROXY:-http://localhost:5199}"
PROXY_SCHEME="${PROXY%%://*}"
PROXY_HOST="${PROXY#*://}"
REPO_PATH="git/$ARTIFACTS_NAMESPACE/$ARTIFACTS_REPO.git"
PROXY_REMOTE="$PROXY/$REPO_PATH"
DIRECT_REMOTE="$ARTIFACTS_REMOTE"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Never let Git Credential Manager or a terminal prompt block the run (FINDINGS R0).
export GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never

# The token percent-encoded, for use as a URL password.
TOKEN_URL_ENCODED="$(printf '%s' "$ARTIFACTS_TOKEN" | sed 's/?/%3F/g; s/=/%3D/g')"
BASIC_VALUE="$(printf 'x:%s' "$ARTIFACTS_TOKEN" | base64 -w0)"

redact() {
  sed -E \
    -e "s/$ACCOUNT_ID/<account>/g" \
    -e "s#$BASIC_VALUE#<redacted>#g" \
    -e 's/art_v[0-9]+_[A-Za-z0-9_-]+((\?|%3F)expires(=|%3D)[0-9]+)?/<redacted>/g' \
    -e 's/(Authorization: (Basic|Bearer)) .*/\1 <redacted>/I'
}

say() { echo "$*" | redact; }
run() { "$@" 2>&1 | redact; return "${PIPESTATUS[0]}"; }
check() {
  if [ "$1" -eq 0 ]; then say "PASS: $2"; else say "FAIL: $2 (exit $1)"; fi
}

# git with no credential helper, so only the credentials a test passes are used.
git_plain() { timeout 120 git -c credential.helper= "$@"; }
# git with the token as a bearer header, as in R0 and R1.
git_bearer() { git_plain -c http.extraHeader="Authorization: Bearer $ARTIFACTS_TOKEN" "$@"; }

commit_file() {
  local dir="$1" name="$2" bytes="$3"
  head -c "$bytes" /dev/urandom >"$dir/$name"
  git -C "$dir" add "$name" .gitattributes 2>/dev/null || git -C "$dir" add "$name"
  git -C "$dir" commit -q -m "R3 test: add $name"
}

say "== R3 run against $PROXY_REMOTE"

say "-- T1: no credentials through the proxy returns Artifacts' 401"
run curl -s -o /dev/null -w "status=%{http_code} www-authenticate=%header{www-authenticate}\n" \
  "$PROXY_REMOTE/info/refs?service=git-upload-pack"

say "-- T2: info/refs through the proxy matches Artifacts directly"
for target in direct proxy; do
  if [ "$target" = direct ]; then base="$DIRECT_REMOTE"; else base="$PROXY_REMOTE"; fi
  curl -s -D "$WORK/$target.headers" -o "$WORK/$target.body" \
    -H "Authorization: Bearer $ARTIFACTS_TOKEN" -H "Git-Protocol: version=2" \
    "$base/info/refs?service=git-upload-pack"
  say "$target: $(grep -i -E '^(HTTP|content-type|content-encoding|cache-control):' "$WORK/$target.headers" | tr -d '\r' | tr '\n' ' ')"
  say "$target body sha256: $(sha256sum <"$WORK/$target.body" | cut -c1-16)"
done
cmp -s "$WORK/direct.body" "$WORK/proxy.body"
check $? "info/refs bodies are identical"

say "-- T3: clone through the proxy (bearer header)"
GIT_LFS_SKIP_SMUDGE=1 run git_bearer clone -q "$PROXY_REMOTE" "$WORK/bearer"
check $? "clone through the proxy"

say "-- T4: push a normal commit through the proxy, then read it back from Artifacts"
commit_file "$WORK/bearer" "r3-text-$(date +%s).txt" 64
run git_bearer -C "$WORK/bearer" push -q origin HEAD
check $? "push through the proxy"
local_head="$(git -C "$WORK/bearer" rev-parse HEAD)"
remote_head="$(git_bearer ls-remote "$DIRECT_REMOTE" HEAD | cut -f1)"
[ "$local_head" = "$remote_head" ]
check $? "Artifacts HEAD equals the pushed commit"

say "-- T5: fetch, pull and shallow clone through the proxy"
run git_bearer -C "$WORK/bearer" fetch -q origin
check $? "fetch"
GIT_LFS_SKIP_SMUDGE=1 run git_bearer -C "$WORK/bearer" pull -q --ff-only origin HEAD
check $? "pull"
GIT_LFS_SKIP_SMUDGE=1 run git_bearer clone -q --depth 1 "$PROXY_REMOTE" "$WORK/shallow"
check $? "shallow clone"

say "-- T6: LFS push through the proxy reaches the stub (bearer header)"
printf '*.bin filter=lfs diff=lfs merge=lfs -text\n' >"$WORK/bearer/.gitattributes"
commit_file "$WORK/bearer" "r3-bearer-$(date +%s).bin" 1024
GIT_TRACE=1 git_bearer -C "$WORK/bearer" push origin HEAD >"$WORK/t6.trace" 2>&1
status=$?
grep -E 'objects/batch|HTTP: [0-9]{3}|tq: |Uploading LFS' "$WORK/t6.trace" | head -20 | redact
check "$status" "LFS push with bearer header"

say "-- T7: Artifacts stores the pointer, not the file"
GIT_LFS_SKIP_SMUDGE=1 run git_bearer clone -q "$DIRECT_REMOTE" "$WORK/direct"
pointer_file="$(git -C "$WORK/direct" ls-files '*.bin' | tail -1)"
say "pointer for $pointer_file ($(wc -c <"$WORK/direct/$pointer_file") bytes):"
run cat "$WORK/direct/$pointer_file"

say "-- T8: credential helper (Basic) for both Git and LFS"
printf '%s://x:%s@%s\n' "$PROXY_SCHEME" "$TOKEN_URL_ENCODED" "$PROXY_HOST" >"$WORK/credentials"
git_helper() { git_plain -c credential.helper="store --file=$WORK/credentials" "$@"; }
GIT_LFS_SKIP_SMUDGE=1 run git_helper clone -q "$PROXY_REMOTE" "$WORK/helper"
check $? "clone with credential helper"
commit_file "$WORK/helper" "r3-helper-$(date +%s).bin" 1024
GIT_TRACE=1 git_helper -C "$WORK/helper" push origin HEAD >"$WORK/t8.trace" 2>&1
status=$?
grep -E 'objects/batch|HTTP: [0-9]{3}|credential|tq: ' "$WORK/t8.trace" | head -20 | redact
check "$status" "LFS push with credential helper"

say "-- T9: userinfo in the remote URL for both Git and LFS"
USERINFO_REMOTE="$PROXY_SCHEME://x:$TOKEN_URL_ENCODED@$PROXY_HOST/$REPO_PATH"
GIT_LFS_SKIP_SMUDGE=1 run git_plain clone -q "$USERINFO_REMOTE" "$WORK/userinfo"
check $? "clone with userinfo URL"
commit_file "$WORK/userinfo" "r3-userinfo-$(date +%s).bin" 1024
GIT_TRACE=1 git_plain -C "$WORK/userinfo" push origin HEAD >"$WORK/t9.trace" 2>&1
status=$?
grep -E 'objects/batch|HTTP: [0-9]{3}|tq: ' "$WORK/t9.trace" | head -20 | redact
check "$status" "LFS push with userinfo URL"

say "== done. Stub and passthrough log lines are in the dev server output."
