#!/usr/bin/env bash
# B9 integration test: garbage collection against real Artifacts and R2, through a running
# hoard (local `pnpm run dev`, or a deployment). Manual only, never run in CI. Creates a
# throwaway repo `lfsx-test-b9-<time>` and removes it, and every R2 key it made, at the end.
#
#   PROXY=http://localhost:5173 bash scripts/b9-integration.sh
#
# Needs .env (ACCOUNT_ID, ARTIFACTS_NAMESPACE, R2_*, ADMIN_TOKEN, GC_TOKEN, the same values
# as the hoard under test), the namespace's template repo, and git with git-lfs.
# GRACE (default 20) is the grace period in seconds. The Worker never accepts a grace below
# one day, so the dry run and sweeps use `scripts/gc.ts --local`: the same sweep code, run
# on this machine against R2 with the R2 keys in .env. Listing, marking, restoring and the
# refusals still go through the Worker under test. Needs no special Worker. The refresh age of the upload batch (13 days) is fixed, so
# that rule is covered by unit tests only.

set -u

cd "$(dirname "$0")/.."
set -a
. ./.env
set +a

: "${PROXY:?set PROXY}"
: "${ADMIN_TOKEN:?set ADMIN_TOKEN in .env}"
: "${GC_TOKEN:?set GC_TOKEN in .env}"
NAMESPACE="${ARTIFACTS_NAMESPACE:?set ARTIFACTS_NAMESPACE in .env}"
GRACE="${GRACE:-20}"
REPO="lfsx-test-b9-$(date +%s)"
REMOTE="$PROXY/git/$NAMESPACE/$REPO.git"
ARTIFACTS_REMOTE="https://$ACCOUNT_ID.artifacts.cloudflare.net/git/$NAMESPACE/$REPO.git"
R2_BASE="https://$ACCOUNT_ID.r2.cloudflarestorage.com/$R2_LFS_BUCKET"
ROOT="$PWD"
WORK="$(mktemp -d)"
export GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never
printf '#!/bin/sh\nexit 1\n' >"$WORK/no-askpass"
chmod +x "$WORK/no-askpass"
export GIT_ASKPASS="$WORK/no-askpass" SSH_ASKPASS="$WORK/no-askpass"

pass=0
fail=0
ALL_OIDS=()
REPO_DELETED=0

redact() {
  sed -E -e "s/$ACCOUNT_ID/<account>/g" \
    -e 's/art_v[0-9]+_[A-Za-z0-9_-]+((\?|%3F)expires(=|%3D)[0-9]+)?/<redacted>/g'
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

r2() { # method key [extra curl args]: prints the HTTP status
  local method="$1" key="$2"
  shift 2
  local verb=(-X "$method")
  [ "$method" = "HEAD" ] && verb=(-I)
  curl -s -m 60 -o /dev/null -w '%{http_code}' "${verb[@]}" --aws-sigv4 "aws:amz:auto:s3" \
    --user "$R2_ACCESS_KEY:$R2_SECRET_ACCESS_KEY" "$@" "$R2_BASE/$key"
}
in_repo() { r2 HEAD "$NAMESPACE/$REPO/$1"; }
in_trash() { r2 HEAD ".trash/$NAMESPACE/$REPO/$1"; }

admin() { # method path [body]: status; body in $WORK/answer.json
  local method="$1" path="$2" body="${3:-}"
  curl -s -m 120 -o "$WORK/answer.json" -w '%{http_code}' -X "$method" \
    -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
    ${body:+-d "$body"} "$PROXY$path"
}
gc_status() { # token method path [body]
  local token="$1" method="$2" path="$3" body="${4:-}"
  curl -s -m 120 -o "$WORK/gc.json" -w '%{http_code}' -X "$method" \
    -H "Authorization: Bearer $token" -H "Content-Type: application/json" \
    ${body:+-d "$body"} "$PROXY$path"
}
field() { node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=j[process.argv[2]];console.log(v===undefined?"":v)' "$1" "$2"; }

cleanup() {
  if [ "$REPO_DELETED" != "1" ]; then
    say "-- cleanup: deleting $NAMESPACE/$REPO"
    admin DELETE "/admin/repos/$NAMESPACE/$REPO" >/dev/null
  fi
  for oid in "${ALL_OIDS[@]}"; do
    r2 DELETE "$NAMESPACE/$REPO/$oid" >/dev/null
    r2 DELETE ".trash/$NAMESPACE/$REPO/$oid" >/dev/null
  done
  say "-- cleanup: removed every R2 key this test made (repo prefix and .trash/)"
  rm -rf "$WORK"
}
trap cleanup EXIT

credentials_for() {
  printf '%s://x:%s@%s\n' "${PROXY%%://*}" "$(encode "$1")" "${PROXY#*://}" >"$WORK/$2.credentials"
}
g_as() {
  local who="$1"
  shift
  timeout 300 git -c credential.helper= -c credential.helper="store --file=$WORK/$who.credentials" \
    -c core.autocrlf=false "$@"
}
clone_as() {
  local who="$1"
  shift
  g_as "$who" clone -q "$@" 2>"$WORK/clone.err" && return 0
  say "    clone failed once ($(tail -1 "$WORK/clone.err")), retrying"
  rm -rf "${@: -1}"
  g_as "$who" clone -q "$@"
}
make_file() { head -c 2048 /dev/urandom >"$1"; }
sorted_contains() { grep -qx "$2" "$1"; }

say "== B9 integration test: $REMOTE, grace $GRACE s"

say "-- 0: the GC routes and the admin routes use different tokens"
r="$(gc_status "$ADMIN_TOKEN" GET /gc/repos)"
[ "$r" = "401" ]
check $? "ADMIN_TOKEN on /gc/: 401 (got $r)"
r="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Authorization: Bearer $GC_TOKEN" -d '{}' "$PROXY/admin/repos")"
[ "$r" = "401" ]
check $? "GC_TOKEN on /admin/: 401 (got $r)"
r="$(curl -s -o /dev/null -w '%{http_code}' "$PROXY/gc/repos")"
[ "$r" = "401" ]
check $? "no token on /gc/: 401 (got $r)"

say "-- setup: create $REPO"
r="$(admin POST /admin/repos "{\"namespace\":\"$NAMESPACE\",\"name\":\"$REPO\",\"ttl\":3600}")"
[ "$r" = "201" ]
check $? "repo created (got $r)"
credentials_for "$(field "$WORK/answer.json" token)" writer
clone_as writer "$REMOTE" "$WORK/one"
check $? "clone"
cd "$WORK/one" || exit 1
git config user.name b9 && git config user.email b9@invalid
# Use this clone's own hooks folder and install git-lfs's pre-push hook there. A machine
# that sets a global core.hooksPath (the KIFF agent identity does) would otherwise skip the
# hook, and pushes would not upload any LFS object. Set the path first, so `lfs install`
# never writes into the global folder.
git config core.hooksPath "$PWD/.git/hooks"
git lfs install --local >/dev/null

say "-- 1: A kept on main, B on a deleted branch, C uploaded but never committed, D on a tag"
make_file a.bin; A="$(oid_of a.bin)"
git add a.bin && git commit -q -m A
g_as writer push -q origin main
check $? "push A on main"

git checkout -q -b gone
make_file b.bin; B="$(oid_of b.bin)"
git add b.bin && git commit -q -m B
g_as writer push -q origin gone
check $? "push B on branch gone"
g_as writer push -q origin :gone
check $? "delete branch gone on the server (B is now unreferenced)"
git checkout -q main && git branch -q -D gone

git checkout -q -b tagonly
make_file d.bin; D="$(oid_of d.bin)"
git add d.bin && git commit -q -m D
git tag v-d
g_as writer push -q origin v-d
check $? "push D on a tag only"
git checkout -q main && git branch -q -D tagonly

make_file c.bin; C="$(oid_of c.bin)"
git add c.bin    # stores the object in the local LFS cache; no commit is made
g_as writer lfs push --object-id origin "$C" >/dev/null 2>"$WORK/lfs.err"
check $? "upload C with git lfs push --object-id, never pushing a commit"
git rm -q --cached c.bin
ALL_OIDS=("$A" "$B" "$C" "$D")

for o in "$A" "$B" "$C" "$D"; do
  [ "$(in_repo "$o")" = "200" ]
  check $? "R2 holds ${o:0:12}"
done

say "-- 2: wait $((GRACE + 5)) s so A to D are older than the grace, then upload E (young, unpushed)"
sleep $((GRACE + 5))
make_file e.bin; E="$(oid_of e.bin)"
git add e.bin
g_as writer lfs push --object-id origin "$E" >/dev/null 2>&1
check $? "upload E"
git rm -q --cached e.bin
ALL_OIDS+=("$E")

say "-- 3: the mark step (scripts/gc-mark.sh) against the real Artifacts remote"
[ "$(admin POST "/admin/repos/$NAMESPACE/$REPO/tokens" '{"scope":"read","ttl":600}')" = "201" ]
check $? "read token minted"
GC_READ_TOKEN="$(field "$WORK/answer.json" token)" bash "$ROOT/scripts/gc-mark.sh" "$ARTIFACTS_REMOTE" >"$WORK/marked.txt" 2>"$WORK/mark.err"
check $? "gc-mark.sh exits 0"
sorted_contains "$WORK/marked.txt" "$A" && sorted_contains "$WORK/marked.txt" "$D"
check $? "marked: A (main) and D (tag)"
! sorted_contains "$WORK/marked.txt" "$B" && ! sorted_contains "$WORK/marked.txt" "$C" && ! sorted_contains "$WORK/marked.txt" "$E"
check $? "not marked: B, C, E"
[ "$(wc -l <"$WORK/marked.txt" | tr -d ' ')" = "2" ]
check $? "exactly two oids marked"
cd "$ROOT" || exit 1

GC="node --env-file=.env scripts/gc.ts --repo $NAMESPACE/$REPO --grace-seconds $GRACE --local"

say "-- 4: dry run (the default) lists B and C and moves nothing"
PROXY="$PROXY" $GC >"$WORK/dry.txt" 2>&1
check $? "scripts/gc.ts dry run exits 0"
grep -q "DRY RUN" "$WORK/dry.txt"
check $? "says DRY RUN"
grep -q "would move $B" "$WORK/dry.txt" && grep -q "would move $C" "$WORK/dry.txt"
check $? "lists B and C"
! grep -q "would move $A" "$WORK/dry.txt" && ! grep -q "would move $D" "$WORK/dry.txt" && ! grep -q "would move $E" "$WORK/dry.txt"
check $? "does not list A (main), D (tag) or E (young)"
all_there=0
for o in "$A" "$B" "$C" "$D" "$E"; do [ "$(in_repo "$o")" = "200" ] || all_there=1; done
check $all_there "all five objects are still in the repo prefix"
[ "$(in_trash "$B")" = "404" ]
check $? "nothing in .trash/ yet"

say "-- 5: the report route alone changes nothing; the sweep route needs an explicit reference list"
[ "$(gc_status "$GC_TOKEN" POST "/gc/repos/$NAMESPACE/$REPO/sweep" '{}')" = "400" ]
check $? "sweep without a referenced list: 400"
[ "$(gc_status "$GC_TOKEN" POST "/gc/repos/$NAMESPACE/$REPO/sweep" "{\"referenced\":[],\"grace_seconds\":$GRACE,\"allow_short_grace\":true}")" = "400" ]
check $? "the Worker refuses a grace below one day, even with allow_short_grace: 400"

say "-- 6: sweep"
PROXY="$PROXY" $GC --sweep >"$WORK/sweep.txt" 2>&1
check $? "scripts/gc.ts --sweep exits 0"
grep -q "moved 2" "$WORK/sweep.txt"
check $? "moved 2 objects"
[ "$(in_repo "$B")" = "404" ] && [ "$(in_repo "$C")" = "404" ]
check $? "B and C are gone from the repo prefix"
[ "$(in_trash "$B")" = "200" ] && [ "$(in_trash "$C")" = "200" ]
check $? "B and C are under .trash/"
[ "$(in_repo "$A")" = "200" ] && [ "$(in_repo "$D")" = "200" ] && [ "$(in_repo "$E")" = "200" ]
check $? "A, D and E untouched"

say "-- 7: a fresh clone still pulls its LFS files, and every ref's objects are fetchable"
clone_as writer "$REMOTE" "$WORK/two"
check $? "fresh clone with LFS pull"
[ "$(oid_of "$WORK/two/a.bin")" = "$A" ]
check $? "a.bin checksum matches"
g_as writer -C "$WORK/two" lfs fetch --all origin >/dev/null 2>&1
check $? "git lfs fetch --all succeeds (A and D)"

say "-- 8: restore B from the trash and download it through the batch API"
r="$(gc_status "$GC_TOKEN" POST "/gc/repos/$NAMESPACE/$REPO/restore" "{\"oids\":[\"$B\"]}")"
[ "$r" = "200" ] && [ "$(in_repo "$B")" = "200" ]
check $? "restore: 200 and B is back (got $r)"
[ "$(admin POST "/admin/repos/$NAMESPACE/$REPO/tokens" '{"scope":"read","ttl":600}')" = "201" ]
RT="$(field "$WORK/answer.json" token)"
HREF="$(curl -s -m 60 -X POST -H "Authorization: Bearer $RT" -H "Content-Type: application/json" \
  -d "{\"operation\":\"download\",\"objects\":[{\"oid\":\"$B\",\"size\":2048}]}" \
  "$REMOTE/info/lfs/objects/batch" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).objects[0].actions.download.href))')"
curl -s -m 60 -o "$WORK/b.download" "$HREF"
[ "$(oid_of "$WORK/b.download")" = "$B" ]
check $? "B downloads again and its checksum matches"

say "-- 9: deleting the repo moves its objects to .trash/ instead of deleting them"
r="$(admin DELETE "/admin/repos/$NAMESPACE/$REPO")"
REPO_DELETED=1
[ "$r" = "200" ] && [ "$(field "$WORK/answer.json" objects_trashed)" != "" ]
check $? "DELETE answers 200 with objects_trashed=$(field "$WORK/answer.json" objects_trashed) (got $r)"
[ "$(in_repo "$A")" = "404" ] && [ "$(in_trash "$A")" = "200" ] && [ "$(in_trash "$D")" = "200" ]
check $? "A and D left the repo prefix and are under .trash/"

say "-- 10: an orphan prefix (a late upload after the delete) is found and swept"
make_file "$WORK/f.bin"; F="$(oid_of "$WORK/f.bin")"
ALL_OIDS+=("$F")
[ "$(r2 PUT "$NAMESPACE/$REPO/$F" --upload-file "$WORK/f.bin" -H "x-amz-checksum-sha256: $(printf '%s' "$F" | xxd -r -p | base64)")" = "200" ]
check $? "wrote F straight into the deleted repo's prefix"
gc_status "$GC_TOKEN" GET /gc/repos >/dev/null
node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const r=j.repos.find(r=>r.repo===process.argv[2]);process.exit(r&&r.exists===false?0:1)' "$WORK/gc.json" "$REPO"
check $? "GET /gc/repos lists the prefix as an orphan (repo does not exist)"
sleep $((GRACE + 3))
PROXY="$PROXY" $GC --sweep >"$WORK/orphan.txt" 2>&1
grep -q "orphan" "$WORK/orphan.txt" && grep -q "moved 1" "$WORK/orphan.txt"
check $? "the orphan sweep moved 1 object"
[ "$(in_repo "$F")" = "404" ] && [ "$(in_trash "$F")" = "200" ]
check $? "F is under .trash/"

say "== done: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
