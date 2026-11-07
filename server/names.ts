// Shared input checks. Values from URLs and env are checked here before they are used to
// build hostnames, URLs or R2 keys.

// Provisional rule for Artifacts namespace and repo names until the Artifacts naming
// rules are recorded (roadmap R0).
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export function isValidName(name: string): boolean {
  return NAME_PATTERN.test(name) && name !== "." && name !== "..";
}

// A Cloudflare account ID is 32 lowercase hex characters. Checked before it becomes part
// of a hostname, so a bad value cannot point requests at another host.
export function checkAccountId(accountId: string): string {
  if (!/^[0-9a-f]{32}$/.test(accountId)) {
    throw new Error("ACCOUNT_ID must be a 32 character hex Cloudflare account ID");
  }
  return accountId;
}

// R2 bucket names: 3 to 63 lowercase letters, digits and hyphens.
export function checkBucketName(bucket: string): string {
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new Error("R2_LFS_BUCKET must be a valid R2 bucket name");
  }
  return bucket;
}

// An LFS object ID is a SHA-256 hash: 64 lowercase hex characters.
export function isValidOid(oid: string): boolean {
  return /^[0-9a-f]{64}$/.test(oid);
}
