// B8 probe: does R2 CopyObject handle a large LFS object in one call? Copies the largest
// object under `test/test/` (a Phase 1 test repo) to a throwaway key
// `test/lfsx-test-b8-big-<time>/<oid>`, checks its size, and deletes the copy.
//
//   node --env-file=.env scripts/b8-big-copy-probe.ts

import { AwsClient } from "aws4fetch";

const accountId = process.env.ACCOUNT_ID ?? "";
const bucket = process.env.R2_LFS_BUCKET ?? "";
const r2 = new AwsClient({
  accessKeyId: process.env.R2_ACCESS_KEY ?? "",
  secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
  service: "s3",
  region: "auto",
});
const bucketUrl = `https://${accountId}.r2.cloudflarestorage.com/${bucket}`;

const listing = await (await r2.fetch(`${bucketUrl}?list-type=2&prefix=test/test/`)).text();
const objects = [...listing.matchAll(/<Key>([^<]+)<\/Key><Size>(\d+)<\/Size>/g)].map((match) => ({
  key: match[1] ?? "",
  size: Number(match[2]),
}));
objects.sort((a, b) => b.size - a.size);
const largest = objects[0];
if (largest === undefined) throw new Error("no objects under test/test/");
console.log(`largest: ${largest.size} bytes (${(largest.size / 2 ** 20).toFixed(1)} MiB)`);

const destination = `test/lfsx-test-b8-big-${Math.floor(Date.now() / 1000)}/${largest.key.split("/").pop()}`;
const started = Date.now();
const copy = await r2.fetch(`${bucketUrl}/${destination}`, {
  method: "PUT",
  headers: { "x-amz-copy-source": `${bucket}/${largest.key}` },
});
const copyBody = await copy.text();
console.log(`CopyObject -> ${copy.status} in ${Date.now() - started} ms`);
if (!copy.ok) console.log(`  ${copyBody.slice(0, 300)}`);

const head = await r2.fetch(`${bucketUrl}/${destination}`, { method: "HEAD" });
console.log(`HEAD copy -> ${head.status} content-length=${head.headers.get("content-length")}`);
const removed = await r2.fetch(`${bucketUrl}/${destination}`, { method: "DELETE" });
console.log(`DELETE copy -> ${removed.status}`);
