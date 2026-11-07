#!/usr/bin/env bash
# R2 limit probes: how Artifacts answers pushes near its per-file (32 MiB) and per-push
# (64 MiB) limits. Manual only, never run in CI. Needs .env with a valid Artifacts write
# token. Accepted probes add up to about 32 MiB each to the repo in .env.
#
#   bash scripts/r2-limits.sh
#   PROXY=https://hoard.<subdomain>.workers.dev bash scripts/r2-limits.sh   # also via proxy

set -u

cd "$(dirname "$0")/.."
set -a
. ./.env
set +a

DIRECT="$ARTIFACTS_REMOTE"
PROXY_REMOTE="${PROXY:+$PROXY/git/$ARTIFACTS_NAMESPACE/$ARTIFACTS_REPO.git}"
MIB=$((1024 * 1024))

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
export GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never GIT_LFS_SKIP_SMUDGE=1

redact() {
  sed -E -e "s/$ACCOUNT_ID/<account>/g" \
    -e 's/art_v[0-9]+_[A-Za-z0-9_-]+((\?|%3F)expires(=|%3D)[0-9]+)?/<redacted>/g'
}
say() { echo "$*" | redact; }
g() { timeout 600 git -c credential.helper= -c http.extraHeader="Authorization: Bearer $ARTIFACTS_TOKEN" "$@"; }

g clone -q "$DIRECT" "$WORK/repo" || exit 1
cd "$WORK/repo"

# Commits the given files, pushes to the given remote, prints the result and the
# server's messages, and undoes the commit if the push was refused.
# Returns 0 when the push was accepted.
try_push() {
  local label="$1" remote="$2"
  shift 2
  git add "$@"
  git commit -q -m "R2 test: $label"
  local start status
  start="$(date +%s)"
  g push "$remote" HEAD:main >"$WORK/push.log" 2>&1
  status=$?
  if [ "$status" -eq 0 ]; then
    say "ACCEPTED: $label ($(($(date +%s) - start))s)"
    g fetch -q origin
  else
    say "REJECTED: $label ($(($(date +%s) - start))s)"
    grep -v -E '^(Enumerating|Counting|Delta|Compressing|Writing|Total) ' "$WORK/push.log" |
      sed 's/\r/\n/g' | grep -v -E '^\s*$|Writing objects:' | head -8 | redact | sed 's/^/    /'
    git reset -q --hard origin/main
  fi
  return "$status"
}

random_file() { head -c "$2" /dev/urandom >"$1"; }

say "== R2 limit probes against $DIRECT"

say "-- 1. random file 1 KiB over 32 MiB"
random_file over.dat $((32 * MIB + 1024))
try_push "random 32 MiB + 1 KiB" "$DIRECT" over.dat
if [ -n "$PROXY_REMOTE" ]; then
  say "-- 1b. the same push through the proxy"
  random_file over.dat $((32 * MIB + 1024))
  try_push "random 32 MiB + 1 KiB, via proxy" "$PROXY_REMOTE" over.dat
fi

say "-- 2. random (incompressible, like a zip) files just under 32 MiB"
for under in 1024 $((16 * 1024)) $((64 * 1024)) $((256 * 1024)) $((1024 * 1024)); do
  name="under-$under.dat"
  random_file "$name" $((32 * MIB - under))
  if try_push "random 32 MiB - $under bytes" "$DIRECT" "$name"; then
    say "    largest accepted random file: $((32 * MIB - under)) bytes"
    break
  fi
done

say "-- 3. compressible file of 40 MiB (repeated text)"
yes "hoard R2 limit probe, compressible line of text" | head -c $((40 * MIB)) >text-40mib.dat
try_push "compressible 40 MiB text" "$DIRECT" text-40mib.dat

say "-- 4. push of about 66 MiB in three 22 MiB random files"
for i in 1 2 3; do random_file "push-$i.dat" $((22 * MIB)); done
try_push "three 22 MiB random files in one push" "$DIRECT" push-1.dat push-2.dat push-3.dat

say "== done"
