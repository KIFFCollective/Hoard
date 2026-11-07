// Presigned R2 URLs for LFS objects. The git-lfs client uploads and downloads file bytes
// with these URLs directly, so the bytes never pass through the Worker.
// Roadmap milestone R4 (docs/roadmap/v1.md).

import { AwsClient } from "aws4fetch";
import { checkAccountId, checkBucketName } from "../names.ts";

// How long a presigned URL stays valid, in seconds. Long enough for a slow upload of a
// large file to start, short enough that a leaked URL is soon useless (SPEC 6).
export const PRESIGN_SECONDS = 15 * 60;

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

// Signs a URL for one request. Only the `host` header is signed, because the request we
// sign carries no other headers. So whatever Content-Type the client sends on its PUT
// cannot break the signature.
export async function presignUrl(
  settings: R2Settings,
  method: "GET" | "PUT" | "HEAD",
  key: string,
  expiresIn: number = PRESIGN_SECONDS,
): Promise<string> {
  const client = new AwsClient({
    accessKeyId: settings.accessKeyId,
    secretAccessKey: settings.secretAccessKey,
    service: "s3",
    region: "auto",
  });
  const url = objectUrl(settings, key);
  url.searchParams.set("X-Amz-Expires", String(expiresIn));
  const signed = await client.sign(new Request(url, { method }), { aws: { signQuery: true } });
  return signed.url;
}
