// B7 probe: can hoard's R2 key pair list a prefix and delete objects? Repo deletion
// needs both (FINDINGS B7). Writes two small objects under a throwaway prefix
// `test/lfsx-test-b7-r2-<time>/`, lists them, deletes them and lists again.
//
//   node --env-file=.env scripts/b7-r2-probe.ts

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
const prefix = `test/lfsx-test-b7-r2-${Math.floor(Date.now() / 1000)}/`;

async function show(label: string, response: Response) {
  const text = await response.text();
  console.log(`${label} -> ${response.status}\n  ${text.slice(0, 600)}\n`);
}

for (const name of ["a", "b"]) {
  await show(
    `PUT ${prefix}${name}`,
    await r2.fetch(`${bucketUrl}/${prefix}${name}`, {
      method: "PUT",
      body: `probe ${name}`,
    }),
  );
}

const listUrl = `${bucketUrl}?list-type=2&prefix=${encodeURIComponent(prefix)}&max-keys=1`;
await show("ListObjectsV2, max-keys=1", await r2.fetch(listUrl));

await show(`DELETE ${prefix}a`, await r2.fetch(`${bucketUrl}/${prefix}a`, { method: "DELETE" }));
await show(
  `DELETE ${prefix}a again`,
  await r2.fetch(`${bucketUrl}/${prefix}a`, { method: "DELETE" }),
);
await show(`DELETE ${prefix}b`, await r2.fetch(`${bucketUrl}/${prefix}b`, { method: "DELETE" }));

await show("ListObjectsV2 after deletes", await r2.fetch(listUrl));
