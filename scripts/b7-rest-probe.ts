// B7 probe: exercises the Artifacts REST API forms that hoard's admin routes use, and
// records status codes and response shapes (FINDINGS B7). Tokens are never printed: any
// Artifacts token in a response is replaced with "<redacted>".
//
//   node --env-file=.env scripts/b7-rest-probe.ts
//
// Needs ACCOUNT_ID, ARTIFACTS_NAMESPACE and ARTIFACTS_API_TOKEN (Artifacts Edit) in .env.
// Creates repos named lfsx-test-b7-<time>-* and deletes them at the end.

export {}; // a module, so top-level await works and names do not clash with globals

const accountId = process.env.ACCOUNT_ID ?? "";
const namespace = process.env.ARTIFACTS_NAMESPACE ?? "";
const apiToken = process.env.ARTIFACTS_API_TOKEN ?? "";
if (!accountId || !namespace || !apiToken) {
  throw new Error("set ACCOUNT_ID, ARTIFACTS_NAMESPACE and ARTIFACTS_API_TOKEN in .env");
}

const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}/artifacts/namespaces/${namespace}`;
const stamp = Math.floor(Date.now() / 1000);
const parent = `lfsx-test-b7-${stamp}-parent`;
const fork = `lfsx-test-b7-${stamp}-fork`;

function redact(text: string): string {
  return text.replace(/art_v\d+_[A-Za-z0-9_-]+(\?expires=\d+)?/g, "<redacted>");
}

async function call(label: string, method: string, path: string, body?: unknown) {
  const started = Date.now();
  const response = await fetch(base + path, {
    method,
    headers: {
      authorization: `Bearer ${apiToken}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const ms = Date.now() - started;
  console.log(
    `${label}\n  ${method} ${path} -> ${response.status} (${ms} ms)\n  ${redact(text)}\n`,
  );
  try {
    return { status: response.status, json: JSON.parse(text) };
  } catch {
    return { status: response.status, json: null };
  }
}

await call("namespace", "GET", "");
await call("create parent", "POST", "/repos", { name: parent, default_branch: "main" });
await call("create parent again", "POST", "/repos", { name: parent });
await call("create with invalid name", "POST", "/repos", { name: "-bad/name" });

const minted = await call("mint read token, 600 s", "POST", "/tokens", {
  repo: parent,
  scope: "read",
  ttl: 600,
});
await call("mint with ttl 30 (below minimum)", "POST", "/tokens", { repo: parent, ttl: 30 });
await call("mint for a missing repo", "POST", "/tokens", { repo: `${parent}-missing`, ttl: 600 });
await call("list tokens, state=all", "GET", `/repos/${parent}/tokens?state=all`);

const tokenId: string = minted.json?.result?.id ?? "";
await call("revoke token by id", "DELETE", `/tokens/${tokenId}`);
await call("revoke the same token again", "DELETE", `/tokens/${tokenId}`);
await call("revoke an unknown id", "DELETE", "/tokens/0000000000000000");
await call("list tokens after revoke, state=all", "GET", `/repos/${parent}/tokens?state=all`);
await call("list tokens of a missing repo", "GET", `/repos/${parent}-missing/tokens?state=all`);

await call("fork parent", "POST", `/repos/${parent}/fork`, { name: fork });
await call("fork onto an existing name", "POST", `/repos/${parent}/fork`, { name: fork });
await call("fork a missing repo", "POST", `/repos/${parent}-missing/fork`, { name: `${fork}2` });
await call("get fork", "GET", `/repos/${fork}`);
await call("get missing repo", "GET", `/repos/${parent}-missing`);

await call("delete fork", "DELETE", `/repos/${fork}`);
await call("get fork right after delete", "GET", `/repos/${fork}`);
await call("delete fork again", "DELETE", `/repos/${fork}`);
await call("delete parent", "DELETE", `/repos/${parent}`);
await call("get parent right after delete", "GET", `/repos/${parent}`);
