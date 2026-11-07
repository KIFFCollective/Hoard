#!/usr/bin/env bash
# B5: which requests become Artifacts usage events (FINDINGS B5)?
#
# Sends three kinds of traffic to the existing test/lfsx-test-seed repo, each in its own
# clock minute, so scripts/b5-usage.sh can attribute the event counts:
#   A. N direct `GET info/refs?service=git-upload-pack` to Artifacts, with no
#      Git-Protocol header. This is exactly the request hoard's access check sends.
#   B. N LFS batch download calls through hoard. Each one makes hoard send one request
#      of kind A before it answers.
#   C. N `git clone` straight from Artifacts, as a reference for a real pull.
#
# Usage:
#   PROXY=https://hoard.<subdomain>.workers.dev bash scripts/b5-probe.sh
#
# Mints one read token (10 minutes) with wrangler. The token is never printed or saved.
# Creates no repo and changes nothing in R2.

set -euo pipefail

set -a
. ./.env
set +a
: "${PROXY:?set PROXY}"
NAMESPACE="${ARTIFACTS_NAMESPACE:?set ARTIFACTS_NAMESPACE in .env}"
REPO="lfsx-test-seed"
N="${N:-20}"
ARTIFACTS_REMOTE_URL="https://$ACCOUNT_ID.artifacts.cloudflare.net/git/$NAMESPACE/$REPO.git"
LFS="$PROXY/git/$NAMESPACE/$REPO.git/info/lfs"
# A well-formed oid that is not stored: the batch call still runs the access check.
MISSING_OID="0000000000000000000000000000000000000000000000000000000000000000"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
export GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never

# Waits until the start of the next clock minute, so each phase has its own minute.
next_minute() { sleep $((61 - $(date +%S | sed 's/^0//'))); }
stamp() { date -u +%H:%M:%S; }

READ_TOKEN="$(cd "$WORK" && CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID" timeout 120 npx --yes wrangler@4.158.0 \
  artifacts repos issue-token "$REPO" --namespace "$NAMESPACE" --scope read --ttl 600 --json 2>/dev/null |
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s.slice(s.indexOf("{")));console.log((j.result??j).plaintext??"")})')"
[ -n "$READ_TOKEN" ] || { echo "could not mint a read token"; exit 1; }
echo "$(stamp) read token minted (10 minutes)"

next_minute
echo "$(stamp) A: $N direct info/refs (upload-pack) requests"
for _ in $(seq "$N"); do
  curl -s -o /dev/null -w '%{http_code} ' -H "Authorization: Bearer $READ_TOKEN" \
    "$ARTIFACTS_REMOTE_URL/info/refs?service=git-upload-pack"
done
echo

next_minute
echo "$(stamp) B: $N LFS batch download calls through hoard"
for _ in $(seq "$N"); do
  curl -s -o /dev/null -w '%{http_code} ' -X POST -H "Authorization: Bearer $READ_TOKEN" \
    -H "Content-Type: application/vnd.git-lfs+json" -H "Accept: application/vnd.git-lfs+json" \
    -d "{\"operation\":\"download\",\"objects\":[{\"oid\":\"$MISSING_OID\",\"size\":1}]}" \
    "$LFS/objects/batch"
done
echo

next_minute
CLONES=3
echo "$(stamp) C: $CLONES git clones straight from Artifacts (pointers only, no LFS)"
for i in $(seq "$CLONES"); do
  GIT_LFS_SKIP_SMUDGE=1 git -c credential.helper= \
    -c "http.$ARTIFACTS_REMOTE_URL.extraHeader=Authorization: Bearer $READ_TOKEN" \
    clone -q "$ARTIFACTS_REMOTE_URL" "$WORK/clone$i" && printf 'ok '
done
echo
echo "$(stamp) done. Query events with: bash scripts/b5-usage.sh <start time>"
