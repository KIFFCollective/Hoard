// B8 probe: can hoard's R2 key pair copy objects inside the bucket (S3 CopyObject), and
// does ListObjectsV2 honour `start-after`? Fork support copies a parent repo's LFS objects
// to the fork's prefix (FINDINGS B8). Works under a throwaway prefix
// `test/lfsx-test-b8-r2-<time>/` and deletes everything it wrote.
//
//   node --env-file=.env scripts/b8-copy-probe.ts

import { createHash } from "node:crypto";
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
const base = `test/lfsx-test-b8-r2-${Math.floor(Date.now() / 1000)}`;
const parent = `${base}/parent/`;
const fork = `${base}/fork/`;

async function show(label: string, response: Response, headers: string[] = []) {
  const text = await response.text();
  const picked = headers.map((name) => `${name}=${response.headers.get(name)}`).join(" ");
  console.log(`${label} -> ${response.status} ${picked}\n  ${text.slice(0, 500)}\n`);
}

// Two small objects stored under their real sha256, uploaded with the checksum header
// the way git-lfs uploads through hoard's presigned URLs.
const bodies = ["probe a", "probe b"];
const oids: string[] = [];
for (const body of bodies) {
  const digest = createHash("sha256").update(body).digest();
  const oid = digest.toString("hex");
  oids.push(oid);
  await show(
    `PUT parent/${oid.slice(0, 8)}`,
    await r2.fetch(`${bucketUrl}/${parent}${oid}`, {
      method: "PUT",
      body,
      headers: { "x-amz-checksum-sha256": digest.toString("base64") },
    }),
  );
}
const [first, second] = oids as [string, string];

await show(
  "CopyObject parent -> fork (first)",
  await r2.fetch(`${bucketUrl}/${fork}${first}`, {
    method: "PUT",
    headers: { "x-amz-copy-source": `${bucket}/${parent}${first}` },
  }),
);
await show(
  "CopyObject again onto the existing destination",
  await r2.fetch(`${bucketUrl}/${fork}${first}`, {
    method: "PUT",
    headers: { "x-amz-copy-source": `${bucket}/${parent}${first}` },
  }),
);
await show(
  "CopyObject with a leading slash in the copy source",
  await r2.fetch(`${bucketUrl}/${fork}${second}`, {
    method: "PUT",
    headers: { "x-amz-copy-source": `/${bucket}/${parent}${second}` },
  }),
);
await show(
  "CopyObject of a missing source",
  await r2.fetch(`${bucketUrl}/${fork}${"0".repeat(64)}`, {
    method: "PUT",
    headers: { "x-amz-copy-source": `${bucket}/${parent}${"0".repeat(64)}` },
  }),
);

await show(
  "HEAD fork copy with checksum mode",
  await r2.fetch(`${bucketUrl}/${fork}${first}`, {
    method: "HEAD",
    headers: { "x-amz-checksum-mode": "ENABLED" },
  }),
  ["content-length", "x-amz-checksum-sha256"],
);
await show("GET fork copy", await r2.fetch(`${bucketUrl}/${fork}${first}`), ["content-length"]);

const sorted = [...oids].sort();
const listUrl = new URL(bucketUrl);
listUrl.searchParams.set("list-type", "2");
listUrl.searchParams.set("prefix", parent);
listUrl.searchParams.set("start-after", `${parent}${sorted[0]}`);
await show(
  `ListObjectsV2 start-after the smaller oid (${sorted[0]?.slice(0, 8)})`,
  await r2.fetch(listUrl.toString()),
);

for (const prefix of [parent, fork]) {
  for (const oid of oids) {
    const response = await r2.fetch(`${bucketUrl}/${prefix}${oid}`, { method: "DELETE" });
    console.log(`DELETE ${prefix.slice(base.length)}${oid.slice(0, 8)} -> ${response.status}`);
  }
}
