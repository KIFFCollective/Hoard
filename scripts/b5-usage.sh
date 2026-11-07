#!/usr/bin/env bash
# B5: print Artifacts usage events (FINDINGS B5) from the GraphQL Analytics API.
#
# Read only. Lists events from the `artifactsEventsAdaptiveGroups` dataset, grouped by
# minute, repository, event kind and event type, so a test run can be compared with the
# number of Git and LFS requests it sent.
#
# Usage:
#   bash scripts/b5-usage.sh <start> [end]
#   bash scripts/b5-usage.sh 2026-11-07T13:00:00Z
#
# Needs .env (ACCOUNT_ID) and wrangler logged in. The API token comes from
# `wrangler auth token` and is only passed to curl in a header, never printed.

set -euo pipefail

START="${1:?usage: b5-usage.sh <start ISO time> [end ISO time]}"
END="${2:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"

ACCOUNT_ID="$(grep -E '^ACCOUNT_ID=' .env | cut -d= -f2-)"
: "${ACCOUNT_ID:?ACCOUNT_ID missing from .env}"

# Run wrangler from an empty folder, so it does not load the project .env.
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
API_TOKEN="$(cd "$WORK" && CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID" npx --yes wrangler@4.158.0 auth token 2>/dev/null | tail -n 1)"

QUERY='query ($account: String!, $start: Time!, $end: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      artifactsEventsAdaptiveGroups(
        limit: 1000
        filter: { datetime_geq: $start, datetime_leq: $end }
        orderBy: [datetimeMinute_ASC]
      ) {
        count
        dimensions { datetimeMinute repository eventKind eventType errorMessage }
      }
    }
  }
}'

# Build the JSON body with node, so the query text needs no manual escaping.
BODY="$(QUERY="$QUERY" A="$ACCOUNT_ID" S="$START" E="$END" node -e '
  const e = process.env;
  process.stdout.write(JSON.stringify({ query: e.QUERY, variables: { account: e.A, start: e.S, end: e.E } }));
')"

curl -s -m 60 -X POST https://api.cloudflare.com/client/v4/graphql \
  -H "Authorization: Bearer $API_TOKEN" -H "Content-Type: application/json" \
  --data "$BODY" |
  node -e '
    let raw = "";
    process.stdin.on("data", (c) => (raw += c)).on("end", () => {
      const reply = JSON.parse(raw);
      if (reply.errors && reply.errors.length) {
        console.error("GraphQL errors:", JSON.stringify(reply.errors));
        process.exit(1);
      }
      const rows = reply.data.viewer.accounts[0]?.artifactsEventsAdaptiveGroups ?? [];
      let total = 0;
      for (const r of rows) {
        const d = r.dimensions;
        total += r.count;
        console.log([d.datetimeMinute, d.repository, d.eventKind, d.eventType, r.count, d.errorMessage || ""].join("\t"));
      }
      console.log("total events:", total);
    });
  '
