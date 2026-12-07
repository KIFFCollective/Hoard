// M1 probe: read-only checks of the Artifacts list repos route,
// `GET /namespaces/:ns/repos`, that hoard's list service relies on (FINDINGS M1). It
// creates nothing. Repo `remote` URLs are replaced with "<remote>" and any Artifacts
// token with "<redacted>".
//
//   node --env-file=.env scripts/m1-list-probe.ts
//
// Needs ACCOUNT_ID, ARTIFACTS_NAMESPACE and ARTIFACTS_API_TOKEN in .env.

export {}; // a module, so top-level await works and names do not clash with globals

const accountId = process.env.ACCOUNT_ID ?? "";
const namespace = process.env.ARTIFACTS_NAMESPACE ?? "";
const apiToken = process.env.ARTIFACTS_API_TOKEN ?? "";
if (!accountId || !namespace || !apiToken) {
  throw new Error("set ACCOUNT_ID, ARTIFACTS_NAMESPACE and ARTIFACTS_API_TOKEN in .env");
}

const accountBase = `https://api.cloudflare.com/client/v4/accounts/${accountId}/artifacts/namespaces`;

function redact(text: string): string {
  return text
    .replace(/art_v\d+_[A-Za-z0-9_-]+(\?expires=\d+)?/g, "<redacted>")
    .replace(/"remote":"[^"]*"/g, '"remote":"<remote>"');
}

async function call(label: string, path: string) {
  const response = await fetch(accountBase + path, {
    headers: { authorization: `Bearer ${apiToken}` },
  });
  const text = await response.text();
  console.log(`${label}\n  GET ${path} -> ${response.status}\n  ${redact(text)}\n`);
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Default page, then walk the namespace one repo per page to see how the cursor ends.
await call("default page", `/${namespace}/repos`);
let cursor: string | undefined;
for (let page = 1; page <= 5; page++) {
  const query = `?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
  const body = await call(`limit 1, page ${page}`, `/${namespace}/repos${query}`);
  cursor = body?.result_info?.cursor || undefined;
  if (!cursor) break;
}
await call("limit 200 (the documented maximum)", `/${namespace}/repos?limit=200`);
await call("limit 201 (over the maximum)", `/${namespace}/repos?limit=201`);
await call("cursor that was never issued", `/${namespace}/repos?cursor=not-a-cursor`);
await call("namespace that does not exist", `/lfsx-test-m1-missing-${Date.now()}/repos`);
