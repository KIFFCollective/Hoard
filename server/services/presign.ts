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
  const accountId = checkAccountId(settings.accountId);
  const bucket = checkBucketName(settings.bucket);
  return new URL(`https://${accountId}.r2.cloudflarestorage.com/${bucket}/${key}`);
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
