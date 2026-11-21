// R2 access for LFS objects through the S3 API: presigned URLs for the git-lfs client, and
// a signed HEAD for the Worker's own existence checks. The client moves file bytes with
// the presigned URLs directly, so the bytes never pass through the Worker.

import { AwsClient } from "aws4fetch";
import { checkAccountId, checkBucketName } from "../names.ts";

// How long a presigned URL stays valid, in seconds. Long enough for a slow upload of a
// large file to start, short enough that a leaked URL is soon useless (SPEC 6).
export const PRESIGN_SECONDS = 15 * 60;

// The header that makes R2 check an upload's SHA-256 (FINDINGS, B1 verify).
export const CHECKSUM_HEADER = "x-amz-checksum-sha256";

export interface R2Settings {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

// Objects are stored per repo, so one repo can never read another repo's objects.
export function objectKey(namespace: string, repo: string, oid: string): string {
  return `${namespace}/${repo}/${oid}`;
}

// The S3 API URL of an object. Presigned URLs only work on this domain, not on custom
// domains (SPEC 5.2).
export function objectUrl(settings: R2Settings, key: string): URL {
  return new URL(`${bucketUrl(settings)}/${key}`);
}

// The S3 API URL of the bucket itself, used for listing.
export function bucketUrl(settings: R2Settings): string {
  const accountId = checkAccountId(settings.accountId);
  const bucket = checkBucketName(settings.bucket);
  return `https://${accountId}.r2.cloudflarestorage.com/${bucket}`;
}

// An LFS oid is the hex SHA-256 of the content. S3 checksum headers want the same hash as
// base64 of the raw bytes.
export function checksumForOid(oid: string): string {
  const bytes = oid.match(/../g)?.map((pair) => Number.parseInt(pair, 16)) ?? [];
  return btoa(String.fromCharCode(...bytes));
}

function awsClient(settings: R2Settings): AwsClient {
  return new AwsClient({
    accessKeyId: settings.accessKeyId,
    secretAccessKey: settings.secretAccessKey,
    service: "s3",
    region: "auto",
  });
}

// Signs a URL for one request. Only `host` and the headers passed in are signed, so the
// client's own Content-Type cannot break the signature. A signed header must be sent by
// the client with exactly the signed value.
export async function presignUrl(
  settings: R2Settings,
  method: "GET" | "PUT" | "HEAD",
  key: string,
  signedHeaders: Record<string, string> = {},
  expiresIn: number = PRESIGN_SECONDS,
): Promise<string> {
  const url = objectUrl(settings, key);
  url.searchParams.set("X-Amz-Expires", String(expiresIn));
  const request = new Request(url, { method, headers: signedHeaders });
  const signed = await awsClient(settings).sign(request, { aws: { signQuery: true } });
  return signed.url;
}

// The prefix that holds every object of one repo, ending with "/" so that repo "cheese"
// never matches the objects of repo "cheese.old".
export function repoPrefix(namespace: string, repo: string): string {
  return `${namespace}/${repo}/`;
}

export interface ObjectListPage {
  keys: string[];
  // Pass to the next call to continue the listing; null when this was the last page.
  nextContinuationToken: string | null;
}

// Pulls the text of every <tag>...</tag> out of an S3 XML answer. Workers have no
// DOMParser, and the two tags hoard reads never contain nested elements.
function xmlValues(xml: string, tag: string): string[] {
  const values: string[] = [];
  const pattern = new RegExp(`<${tag}>([^<]*)</${tag}>`, "g");
  for (const match of xml.matchAll(pattern)) values.push(match[1] ?? "");
  return values;
}

// Lists up to 1,000 object keys under a prefix (S3 ListObjectsV2), in key order. Keys come
// back as XML text, so `&`, `<` and the like would be escaped; hoard's own keys only ever
// contain names checked by names.ts, "/" and hex oids, and callers skip anything else.
//
// `startAfter` (a full key) starts the listing after that key, so a caller can resume a
// listing in a later request; `continuationToken` continues one within a request. R2
// honours both (FINDINGS B8).
export async function listObjectKeys(
  settings: R2Settings,
  prefix: string,
  continuationToken: string | null = null,
  startAfter: string | null = null,
): Promise<ObjectListPage> {
  const url = new URL(bucketUrl(settings));
  url.searchParams.set("list-type", "2");
  url.searchParams.set("prefix", prefix);
  if (continuationToken !== null) url.searchParams.set("continuation-token", continuationToken);
  if (startAfter !== null) url.searchParams.set("start-after", startAfter);

  const response = await awsClient(settings).fetch(url.toString());
  if (!response.ok) throw new Error(`R2 list failed with status ${response.status}`);
  const xml = await response.text();
  const truncated = xmlValues(xml, "IsTruncated")[0] === "true";
  return {
    keys: xmlValues(xml, "Key"),
    nextContinuationToken: truncated ? (xmlValues(xml, "NextContinuationToken")[0] ?? null) : null,
  };
}

// Deletes one object. R2 answers 204 whether or not the object existed (B7 probe), and
// deletes are free operations.
export async function deleteObject(settings: R2Settings, key: string): Promise<void> {
  const response = await awsClient(settings).fetch(objectUrl(settings, key).toString(), {
    method: "DELETE",
  });
  if (!response.ok) throw new Error(`R2 DELETE failed with status ${response.status}`);
}

// Copies one object to another key inside the bucket (S3 CopyObject). R2 copies the bytes
// itself; nothing passes through the Worker. Copying onto an existing key replaces it,
// which is harmless here because LFS keys end in the content's SHA-256. A missing source
// answers 404 and throws like any other failure (FINDINGS B8).
export async function copyObject(
  settings: R2Settings,
  sourceKey: string,
  destinationKey: string,
): Promise<void> {
  const bucket = checkBucketName(settings.bucket);
  const response = await awsClient(settings).fetch(objectUrl(settings, destinationKey).toString(), {
    method: "PUT",
    headers: { "x-amz-copy-source": `${bucket}/${sourceKey}` },
  });
  // Release the small CopyObjectResult XML body; only the status matters.
  await response.body?.cancel();
  if (!response.ok) throw new Error(`R2 copy failed with status ${response.status}`);
}

// Returns the stored size of an object in bytes, or null when it does not exist.
// Any other answer from R2 throws, so callers never mistake an outage for "missing".
export async function storedSize(settings: R2Settings, key: string): Promise<number | null> {
  const response = await awsClient(settings).fetch(objectUrl(settings, key).toString(), {
    method: "HEAD",
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`R2 HEAD failed with status ${response.status}`);
  return Number(response.headers.get("content-length"));
}
