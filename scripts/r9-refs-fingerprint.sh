#!/usr/bin/env bash
# R9 V1b: can a Worker detect pushes from the ref advertisement (GET info/refs, protocol v0)?
# Compares a sha256 of the advertisement before and after a push, with a read token and with
# the account API token. Creates and deletes lfsx-test-r9b-<stamp>.
# Usage: bash r9-refs-fingerprint.sh <path to .env>
set -euo pipefail
set -a; . "$1"; set +a
NS=test; REPO="lfsx-test-r9b-$(date +%s)"
API="https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/artifacts/namespaces/$NS"
GIT="https://$ACCOUNT_ID.artifacts.cloudflare.net/git/$NS/$REPO.git"
auth=(-H "Authorization: Bearer $ARTIFACTS_API_TOKEN" -H "content-type: application/json")
W=$(mktemp -d)
cleanup() { curl -s -o /dev/null -w "delete repo -> %{http_code}\n" -X DELETE "${auth[@]}" "$API/repos/$REPO"; rm -rf "$W"; }
trap cleanup EXIT
json() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const o=JSON.parse(s);console.log(eval(process.argv[1]))})' "$1"; }
WRITE=$(curl -s -X POST "${auth[@]}" "$API/repos" -d "{\"name\":\"$REPO\",\"default_branch\":\"main\"}" | json 'o.result.token.split("?")[0]')
READ=$(curl -s -X POST "${auth[@]}" "$API/tokens" -d "{\"repo\":\"$REPO\",\"scope\":\"read\",\"ttl\":600}" | json 'o.result.plaintext.split("?")[0]')
fp() { # $1 label, $2 bearer
  local code body
  body=$(curl -s -w '\n%{http_code}' -H "Authorization: Bearer $2" "$GIT/info/refs?service=git-upload-pack")
  code=$(tail -n1 <<<"$body"); body=$(sed '$d' <<<"$body")
  echo "  $1: HTTP $code, $(printf %s "$body" | wc -c) bytes, sha256 $(printf %s "$body" | sha256sum | cut -c1-16), refs: $(printf %s "$body" | grep -ao 'refs/heads/[a-z]*' | sort -u | tr '\n' ' ')"
}
echo "empty repo"; fp "read token" "$READ"; fp "account API token" "$ARTIFACTS_API_TOKEN"; fp "read token again" "$READ"
cd "$W"; git init -q -b main; git -c user.name=r9 -c user.email=r9@example.invalid commit -q --allow-empty -m one
git -c "http.extraHeader=Authorization: Bearer $WRITE" push -q "$GIT" main 2>&1 | grep -v Processing || true
echo "after push 1"; fp "read token" "$READ"; fp "read token again" "$READ"
git -c user.name=r9 -c user.email=r9@example.invalid commit -q --allow-empty -m two
git -c "http.extraHeader=Authorization: Bearer $WRITE" push -q "$GIT" main:other 2>&1 | grep -v Processing || true
echo "after push 2 (new branch)"; fp "read token" "$READ"
