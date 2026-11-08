#!/usr/bin/env bash
# Creates an Artifacts repo for hoard, seeded with seed/gitattributes, and mints a write
# token for it. Run by the operator (roadmap R6, option 3: no Worker code involved).
# Since B7 the admin route POST /admin/repos is the usual way to create repos; this
# script stays as the fallback, and is how each namespace's `template` repo is made
# (README, "Admin routes").
#
#   TOKEN_FILE=~/cheese.token bash scripts/create-repo.sh cheese
#
# Settings (environment variables):
#   TOKEN_FILE  required. Where to write the new repo's write token. Must not exist yet.
#               The token is never printed.
#   NAMESPACE   Artifacts namespace (default: ARTIFACTS_NAMESPACE from .env).
#   TTL         token lifetime in seconds (default 2592000, 30 days; maximum 31536000).
#   PROXY       hoard's base URL, for example https://hoard.<subdomain>.workers.dev. When
#               set, the seed commit is pushed through hoard and the printed remote is
#               the hoard URL. Otherwise it is pushed to Artifacts directly.
#
# Needs ACCOUNT_ID and ARTIFACTS_API_TOKEN (a Cloudflare API token with Artifacts Edit) in
# .env or the environment. It calls the Artifacts REST API with curl and node.

set -eu

cd "$(dirname "$0")/.."
PROJECT_DIR="$(pwd)"
if [ -f .env ]; then
  set -a
  . ./.env
  set +a
fi

REPO="${1:-}"
NAMESPACE="${NAMESPACE:-${ARTIFACTS_NAMESPACE:-}}"
TTL="${TTL:-2592000}"
TOKEN_FILE="${TOKEN_FILE:-}"
PROXY="${PROXY:-}"

fail() {
  echo "create-repo: $*" >&2
  exit 1
}

# Same rules as server/names.ts.
echo "$REPO" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$' ||
  fail "usage: TOKEN_FILE=<path> bash scripts/create-repo.sh <repo>  (repo name: letter or digit first, then letters, digits, . _ -)"
echo "$NAMESPACE" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]{1,62}$' ||
  fail "set NAMESPACE (2 to 63 characters, letter or digit first)"
[ -n "$TOKEN_FILE" ] || fail "set TOKEN_FILE to the path where the token should be written"
[ ! -e "$TOKEN_FILE" ] || fail "$TOKEN_FILE already exists; refusing to overwrite it"
[ -n "${ACCOUNT_ID:-}" ] || fail "set ACCOUNT_ID (in .env or the environment)"
[ -n "${ARTIFACTS_API_TOKEN:-}" ] || fail "set ARTIFACTS_API_TOKEN (in .env or the environment)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

API="https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/artifacts/namespaces/$NAMESPACE"

# POSTs JSON to the Artifacts REST API and prints the answer. The API token goes to curl
# on stdin (-K -), so it never appears in the process list.
api_post() {
  printf 'header = "Authorization: Bearer %s"\n' "$ARTIFACTS_API_TOKEN" |
    curl -s -m 120 -K - -X POST -H "Content-Type: application/json" -d "$2" "$API$1"
}
# Reads one field of the answer's `result`, or prints nothing.
json_field() {
  node -e '
    let s = "";
    process.stdin.on("data", (d) => (s += d)).on("end", () => {
      try { console.log(JSON.parse(s).result?.[process.argv[1]] ?? ""); } catch { console.log(""); }
    });' "$1"
}
# The first error message of a failed answer (these never contain tokens).
json_error() {
  node -e '
    let s = "";
    process.stdin.on("data", (d) => (s += d)).on("end", () => {
      try { console.log(JSON.parse(s).errors?.[0]?.message ?? "no error message"); }
      catch { console.log("answer was not JSON"); }
    });'
}

echo "Creating repo $NAMESPACE/$REPO"
created="$(api_post /repos "{\"name\":\"$REPO\",\"default_branch\":\"main\"}")"
ARTIFACTS_URL="$(echo "$created" | json_field remote)"
[ -n "$ARTIFACTS_URL" ] || fail "repo creation failed: $(echo "$created" | json_error)"

echo "Minting a write token (ttl $TTL seconds)"
minted="$(api_post /tokens "{\"repo\":\"$REPO\",\"scope\":\"write\",\"ttl\":$TTL}")"
TOKEN="$(echo "$minted" | json_field plaintext)"
EXPIRES="$(echo "$minted" | json_field expires_at)"
[ -n "$TOKEN" ] || fail "token minting failed: $(echo "$minted" | json_error)"
# umask makes the file private on Linux and macOS. On Windows (NTFS through Git Bash) it
# has no effect, so keep TOKEN_FILE in a folder only you can read.
(umask 077 && printf '%s\n' "$TOKEN" >"$TOKEN_FILE")

if [ -n "$PROXY" ]; then
  REMOTE="$PROXY/git/$NAMESPACE/$REPO.git"
  HEADER_SCOPE="$PROXY/"
else
  REMOTE="$ARTIFACTS_URL"
  HEADER_SCOPE="${ARTIFACTS_URL%%/git/*}/"
fi

echo "Pushing the seed commit to $REMOTE"
git init -q -b main "$WORK/seed"
# Keep LF line endings exactly as in seed/gitattributes (Git for Windows defaults to
# core.autocrlf=true, which only causes a warning here, but is noise).
git -C "$WORK/seed" config core.autocrlf false
cp "$PROJECT_DIR/seed/gitattributes" "$WORK/seed/.gitattributes"
git -C "$WORK/seed" add .gitattributes
git -C "$WORK/seed" -c user.name="hoard" -c user.email="hoard@invalid" \
  commit -q -m "Seed .gitattributes for Git LFS"
# The header is scoped to one host, so it can never reach R2 (FINDINGS R4).
GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never git -C "$WORK/seed" \
  -c credential.helper= -c "http.$HEADER_SCOPE.extraHeader=Authorization: Bearer $TOKEN" \
  push -q "$REMOTE" main

echo
echo "Done."
echo "  remote:      $REMOTE"
echo "  token file:  $TOKEN_FILE (write scope, expires $EXPIRES)"
echo "  clone with:  git clone $REMOTE"
echo "  (git asks for a username, any value, and the token as the password)"
