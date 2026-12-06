// B9 probe: does R2 honour a conditional DeleteObject (`If-Unmodified-Since`, `If-Match`)?
// If it does, the sweep can close the HEAD-to-DELETE window of race 3 (FINDINGS R8).
// Writes one throwaway object under `.trash/lfsx-test-b9-probe-<time>/`, tries deletes that
// must be refused, then deletes it. Prints no credentials.
//
//   node --env-file=.env scripts/b9-conditional-delete-probe.ts

import { AwsClient } from "aws4fetch";

const accountId = process.env.ACCOUNT_ID ?? "";
const bucket = process.env.R2_LFS_BUCKET ?? "";
const r2 = new AwsClient({
  accessKeyId: process.env.R2_ACCESS_KEY ?? "",
  secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
  service: "s3",
  region: "auto",
});
const url = `https://${accountId}.r2.cloudflarestorage.com/${bucket}/.trash/lfsx-test-b9-probe-${Math.floor(Date.now() / 1000)}/object`;

async function exists(): Promise<boolean> {
  return (await r2.fetch(url, { method: "HEAD" })).status === 200;
}

async function attempt(label: string, headers: Record<string, string>) {
  const response = await r2.fetch(url, { method: "DELETE", headers });
  const text = (await response.text()).slice(0, 200);
  console.log(`${label} -> ${response.status}; object still there: ${await exists()}; ${text}`);
}

const put = await r2.fetch(url, { method: "PUT", body: "probe" });
console.log(`PUT -> ${put.status}`);
const head = await r2.fetch(url, { method: "HEAD" });
const lastModified = head.headers.get("last-modified") ?? "";
console.log(
  `HEAD -> ${head.status}, Last-Modified: ${lastModified}, has ETag: ${head.headers.has("etag")}`,
);

const before = new Date(Date.parse(lastModified) - 24 * 3600 * 1000).toUTCString();
const after = new Date(Date.parse(lastModified) + 24 * 3600 * 1000).toUTCString();
await attempt("DELETE If-Match a wrong ETag (must be refused if honoured)", {
  "if-match": '"00000000000000000000000000000000"',
});
await attempt("DELETE If-Unmodified-Since a day BEFORE the object (must be refused if honoured)", {
  "if-unmodified-since": before,
});
await attempt("DELETE If-Unmodified-Since a day AFTER the object (must delete)", {
  "if-unmodified-since": after,
});
