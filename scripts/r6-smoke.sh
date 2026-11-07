#!/usr/bin/env bash
# R6 smoke test: a repo seeded by scripts/create-repo.sh makes LFS work with plain git
# (no `git lfs track`). Manual only, never run in CI.
#
#   REPO=lfsx-test-seed TOKEN_FILE=<path> PROXY=https://hoard.<subdomain>.workers.dev \
#     bash scripts/r6-smoke.sh

set -u

cd "$(dirname "$0")/.."
set -a
. ./.env
set +a

: "${REPO:?set REPO}" "${TOKEN_FILE:?set TOKEN_FILE}" "${PROXY:?set PROXY}"
NAMESPACE="${NAMESPACE:-$ARTIFACTS_NAMESPACE}"
TOKEN="$(tr -d '\r\n' <"$TOKEN_FILE")"
REMOTE="$PROXY/git/$NAMESPACE/$REPO.git"
R2_ENDPOINT="https://$ACCOUNT_ID.r2.cloudflarestorage.com/$R2_LFS_BUCKET"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
export GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never

TOKEN_URL_ENCODED="$(printf '%s' "$TOKEN" | sed 's/?/%3F/g; s/=/%3D/g')"
printf '%s://x:%s@%s\n' "${PROXY%%://*}" "$TOKEN_URL_ENCODED" "${PROXY#*://}" >"$WORK/credentials"

redact() {
  sed -E -e "s/$ACCOUNT_ID/<account>/g" \
    -e 's/art_v[0-9]+_[A-Za-z0-9_-]+((\?|%3F)expires(=|%3D)[0-9]+)?/<redacted>/g'
}
say() { echo "$*" | redact; }
check() { if [ "$1" -eq 0 ]; then say "PASS: $2"; else say "FAIL: $2 (exit $1)"; fi; }

# Plain git with a credential helper, as a real user would have. No lfs track anywhere.
g() { timeout 600 git -c credential.helper= -c credential.helper="store --file=$WORK/credentials" "$@"; }
oid_of() { sha256sum "$1" | cut -d' ' -f1; }

say "== R6 run against $REMOTE"

say "-- T1: clone the seeded repo"
g clone -q "$REMOTE" "$WORK/user" 2>&1 | redact
check "${PIPESTATUS[0]}" "clone"
grep -c "filter=lfs" "$WORK/user/.gitattributes" | xargs -I{} echo "    .gitattributes has {} LFS patterns"
git -C "$WORK/user" log --oneline | redact | sed 's/^/    /'

say "-- T2: add a .bin and a .psd with plain git add, commit, push"
head -c $((5 * 1024 * 1024)) /dev/urandom >"$WORK/user/cheese.bin"
head -c $((1024 * 1024)) /dev/urandom >"$WORK/user/wheel.psd"
cp "$WORK/user/cheese.bin" "$WORK/user/wheel.psd" "$WORK/"
git -C "$WORK/user" add cheese.bin wheel.psd
git -C "$WORK/user" commit -q -m "add the wheel"
g -C "$WORK/user" push -q origin main 2>&1 | redact
check "${PIPESTATUS[0]}" "push"
say "    git lfs ls-files:"
git -C "$WORK/user" lfs ls-files | redact | sed 's/^/      /'

say "-- T3: Artifacts holds pointers, R2 holds the bytes"
GIT_LFS_SKIP_SMUDGE=1 g clone -q "$REMOTE" "$WORK/pointers" 2>&1 | redact
for name in cheese.bin wheel.psd; do
  size="$(wc -c <"$WORK/pointers/$name" | tr -d ' ')"
  head -1 "$WORK/pointers/$name" | grep -q '^version https://git-lfs.github.com/spec/v1$'
  check $? "$name in Git is a pointer ($size bytes)"
  r2="$(curl -s -m 30 -o /dev/null -I -w '%{http_code} %header{content-length}' \
    --aws-sigv4 "aws:amz:auto:s3" --user "$R2_ACCESS_KEY:$R2_SECRET_ACCESS_KEY" \
    "$R2_ENDPOINT/$NAMESPACE/$REPO/$(oid_of "$WORK/$name")")"
  [ "$r2" = "200 $(wc -c <"$WORK/$name" | tr -d ' ')" ]
  check $? "$name in R2 (status and size: $r2)"
done

say "-- T4: fresh normal clone downloads the files automatically"
g clone -q "$REMOTE" "$WORK/fresh" 2>&1 | redact
check "${PIPESTATUS[0]}" "fresh clone"
for name in cheese.bin wheel.psd; do
  [ "$(oid_of "$WORK/$name")" = "$(oid_of "$WORK/fresh/$name")" ]
  check $? "$name checksum matches after clone"
done

say "-- T5: expected catch: pushing an unrelated local repo is rejected"
git init -q -b main "$WORK/local"
echo "started locally" >"$WORK/local/README.md"
git -C "$WORK/local" add README.md
git -C "$WORK/local" -c user.name=test -c user.email=test@invalid commit -q -m "local start"
g -C "$WORK/local" push "$REMOTE" main >"$WORK/t5.log" 2>&1
status=$?
grep -E "rejected|non-fast-forward|fetch first|hint: Updates" "$WORK/t5.log" | head -4 | redact | sed 's/^/    /'
[ "$status" -ne 0 ]
check $? "unrelated local repo push is rejected (status $status)"

say "== done"
