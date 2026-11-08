// Shared input checks. Values from URLs and env are checked here before they are used to
// build hostnames, URLs or R2 keys.

// Artifacts naming rules (Artifacts limits page, read 2026-11-07): names start with a
// letter or digit, and the remaining characters may be letters, digits, ".", "_" and
// "-". Namespace names are 2 to 63 characters.
const NAMESPACE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{1,62}$/;

// The docs give no length limit for repo names. 100 characters is our own cap, so an
// absurdly long name never reaches Artifacts or R2. Not an Artifacts rule.
const REPO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export function isValidNamespace(name: string): boolean {
  return NAMESPACE_PATTERN.test(name);
}

export function isValidRepoName(name: string): boolean {
  return REPO_PATTERN.test(name);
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

// An Artifacts token id, as returned when a token is minted or listed. Observed ids are 16
// lowercase letters and digits (B7 probe); this allows a little more, but never "/" or
// anything else that could change the REST path it is put into.
export function isValidTokenId(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

// An LFS object ID is a SHA-256 hash: 64 lowercase hex characters.
export function isValidOid(oid: string): boolean {
  return /^[0-9a-f]{64}$/.test(oid);
}
