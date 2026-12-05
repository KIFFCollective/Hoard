// B1 VERIFY probe: does R2 enforce a SHA-256 checksum header that is signed into a
// presigned PUT? Manual only, never run in CI. Writes and deletes one tiny object under
// `probe/` in the R2 bucket from the environment.
//
//   bash -c 'set -a; . ./.env; set +a; pnpm dlx tsx scripts/b1-checksum-probe.ts'

import { AwsClient } from "aws4fetch";

const accountId = required("ACCOUNT_ID");
const bucket = required("R2_LFS_BUCKET");
const client = new AwsClient({
  accessKeyId: required("R2_ACCESS_KEY"),
  secretAccessKey: required("R2_SECRET_ACCESS_KEY"),
  service: "s3",
  region: "auto",
});

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function base64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

const content = new TextEncoder().encode(`hoard checksum probe ${Date.now()}\n`);
const wrong = new TextEncoder().encode(`hoard checksum probe ${Date.now() + 1}\n`);
const digest = await sha256(content);
const oid = hex(digest);
const checksum = base64(digest);
const url = new URL(`https://${accountId}.r2.cloudflarestorage.com/${bucket}/probe/${oid}`);
url.searchParams.set("X-Amz-Expires", "300");

// Sign a PUT that carries the checksum header, so the header is part of the signature.
const signed = await client.sign(
  new Request(url, { method: "PUT", headers: { "x-amz-checksum-sha256": checksum } }),
  { aws: { signQuery: true } },
);
const presigned = signed.url;
console.log("SignedHeaders:", new URL(presigned).searchParams.get("X-Amz-SignedHeaders"));

async function put(label: string, body: Uint8Array<ArrayBuffer>, headers: Record<string, string>) {
  const response = await fetch(presigned, { method: "PUT", body, headers });
  const text = await response.text();
  const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1] ?? "";
  console.log(`${label.padEnd(52)} ${response.status} ${code}`);
}

await put("wrong bytes, correct checksum header", wrong, { "x-amz-checksum-sha256": checksum });
await put("right bytes, no checksum header", content, {});
await put("right bytes, different checksum header", content, {
  "x-amz-checksum-sha256": base64(await sha256(wrong)),
});
await put("right bytes, correct checksum header", content, { "x-amz-checksum-sha256": checksum });

// Clean up (DeleteObject is a free R2 operation).
const deleted = await client.fetch(url.origin + url.pathname, { method: "DELETE" });
console.log(`${"cleanup DELETE".padEnd(52)} ${deleted.status}`);
