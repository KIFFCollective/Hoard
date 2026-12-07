#!/usr/bin/env bash
# R9 V1: does the Artifacts REST repo field last_push_at change after a push straight to
# Artifacts, and after a push through hoard? Creates and deletes lfsx-test-r9-<stamp>.
# Usage: bash r9-last-push.sh <path to .env> <hoard base URL>
set -euo pipefail
set -a; . "$1"; set +a
HOARD="$2"
NS=test; REPO="lfsx-test-r9-$(date +%s)"
API="https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/artifacts/namespaces/$NS"
auth=(-H "Authorization: Bearer $ARTIFACTS_API_TOKEN" -H "content-type: application/json")
show() { curl -s "${auth[@]}" "$API/repos/$REPO" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s).result||{};console.log(`  get: last_push_at=${r.last_push_at} updated_at=${r.updated_at}`)})';
  curl -s "${auth[@]}" "$API/repos?limit=200&sort=last_push_at" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=(JSON.parse(s).result||[]).find(x=>x.name===process.argv[1])||{};console.log(`  list: last_push_at=${r.last_push_at}`)})' "$REPO"; }
cleanup() { curl -s -o /dev/null -w "delete repo -> %{http_code}\n" -X DELETE "${auth[@]}" "$API/repos/$REPO"; rm -rf "$W"; }
W=$(mktemp -d); trap cleanup EXIT
echo "create $REPO"
TOKEN=$(curl -s -X POST "${auth[@]}" "$API/repos" -d "{\"name\":\"$REPO\",\"default_branch\":\"main\"}" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{console.log(JSON.parse(s).result.token.split("?")[0])})')
show
cd "$W"; git init -q -b main; git -c user.name=r9 -c user.email=r9@example.invalid commit -q --allow-empty -m one
H="http.extraHeader=Authorization: Bearer $TOKEN"
echo "push 1 straight to Artifacts at $(date -u +%FT%TZ)"
git -c "$H" push -q "https://$ACCOUNT_ID.artifacts.cloudflare.net/git/$NS/$REPO.git" main 2>&1 | sed "s/$TOKEN/[token]/g"
sleep 5; show; sleep 25; echo "after 30 s"; show
git -c user.name=r9 -c user.email=r9@example.invalid commit -q --allow-empty -m two
echo "push 2 through hoard at $(date -u +%FT%TZ)"
git -c "$H" push -q "$HOARD/git/$NS/$REPO.git" main 2>&1 | sed "s/$TOKEN/[token]/g"
sleep 5; show; sleep 25; echo "after 30 s"; show
