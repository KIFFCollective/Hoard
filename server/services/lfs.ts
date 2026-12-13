// The Git LFS server side of hoard: the batch API and the lock check that git-lfs calls
// before every push. File bytes never pass through here; the batch API hands out
// presigned R2 URLs (SPEC 3 and 6).

import { checkArtifactsAccess, type Access, type Scope } from "./artifacts-access.ts";
import {
  CHECKSUM_HEADER,
  checksumForOid,
  objectKey,
  presignUrl,
  PRESIGN_SECONDS,
  statObject,
  type ObjectStat,
  type R2Settings,
} from "./presign.ts";
import { isOlderThan, REFRESH_AGE_MS } from "./gc-policy.ts";
import { isValidNamespace, isValidOid, isValidRepoName } from "../names.ts";
import { describeAuthorization } from "../redact.ts";
import { hasExpiredLabel } from "./token-expiry.ts";

const LFS_CONTENT_TYPE = "application/vnd.git-lfs+json";

// git-lfs sends at most 100 objects per batch (its `lfs.transfer.batchSize` default), so
// a larger batch is refused. Each object costs one R2 HEAD, so this bounds the work one
// call can cause.
export const MAX_OBJECTS_PER_BATCH = 100;

// A batch body of 100 objects is about 10 KB (64 characters of OID, a size and some
// JSON for each). This limit leaves plenty of room for the optional fields and is checked
// before the body is parsed, because parsing happens before the access check.
export const MAX_BATCH_BODY_BYTES = 64 * 1024;

export interface LfsSettings {
  accountId: string;
  r2: R2Settings;
}

export interface BatchObject {
  oid: string;
  size: number;
}

export interface BatchRequest {
  operation: "upload" | "download";
  objects: BatchObject[];
}

export interface RepoLocation {
  namespace: string;
  repo: string;
}

// Reads the namespace and repo from "/git/<namespace>/<repo>.git/info/lfs/<endpoint>",
// or returns null when the path does not match or the names are not valid.
export function parseLfsPath(pathname: string, endpoint: string): RepoLocation | null {
  const match = /^\/git\/([^/]+)\/([^/]+)\.git\/info\/lfs\/(.+)$/.exec(pathname);
  if (!match || match[3] !== endpoint) return null;
  const [, namespace, repo] = match;
  if (!namespace || !repo) return null;
  if (!isValidNamespace(namespace) || !isValidRepoName(repo)) return null;
  return { namespace, repo };
}

// Checks the parts of a batch request body hoard relies on. Returns null when the body
// is not a valid batch request.
export function parseBatchRequest(body: unknown): BatchRequest | null {
  if (typeof body !== "object" || body === null) return null;
  const { operation, objects } = body as { operation?: unknown; objects?: unknown };
  if (operation !== "upload" && operation !== "download") return null;
  if (!Array.isArray(objects) || objects.length > MAX_OBJECTS_PER_BATCH) return null;

  const parsed: BatchObject[] = [];
  for (const item of objects) {
    const { oid, size } = (item ?? {}) as { oid?: unknown; size?: unknown };
    if (typeof oid !== "string" || !isValidOid(oid)) return null;
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) return null;
    parsed.push({ oid, size });
  }
  return { operation, objects: parsed };
}

// What buildBatchResponse needs from R2, passed in so tests can use fakes.
export interface ObjectStore {
  statOf(oid: string): Promise<ObjectStat | null>;
  uploadHref(oid: string): Promise<string>;
  downloadHref(oid: string): Promise<string>;
}

// Builds the batch response. `authenticated: true` tells git-lfs the hrefs need no
// credentials of their own, so it never sends credentials to R2.
//
// Upload: an object already stored with the same size, and written less than 13 days ago,
// gets no actions (dedupe). An older copy is uploaded again, which resets its LastModified:
// garbage collection deletes unreferenced objects older than 14 days, and without this a
// push could rely on an old object that a sweep then removes (FINDINGS R8, race 2). The
// upload action carries the checksum header signed into the URL, so R2 accepts only bytes
// that hash to the oid.
// There is no `verify` action: R2's checksum check is stronger than a size check
// (docs/DECISIONS.md, 2026-11-07).
//
// Download: a missing object gets a per-object 404, a size mismatch a 422.
export async function buildBatchResponse(
  batch: BatchRequest,
  store: ObjectStore,
  now: Date = new Date(),
) {
  const objects = [];
  for (const { oid, size } of batch.objects) {
    const stat = await store.statOf(oid);
    const stored = stat === null ? null : stat.size;
    if (batch.operation === "upload") {
      if (
        stat !== null &&
        stat.size === size &&
        !isOlderThan(stat.lastModified, REFRESH_AGE_MS, now)
      ) {
        objects.push({ oid, size, authenticated: true });
        continue;
      }
      const href = await store.uploadHref(oid);
      objects.push({
        oid,
        size,
        authenticated: true,
        actions: {
          upload: {
            href,
            header: { [CHECKSUM_HEADER]: checksumForOid(oid) },
            expires_in: PRESIGN_SECONDS,
          },
        },
      });
    } else if (stored === null) {
      objects.push({ oid, size, error: { code: 404, message: "Object does not exist" } });
    } else if (stored !== size) {
      objects.push({ oid, size, error: { code: 422, message: "Object size does not match" } });
    } else {
      const href = await store.downloadHref(oid);
      objects.push({
        oid,
        size,
        authenticated: true,
        actions: { download: { href, expires_in: PRESIGN_SECONDS } },
      });
    }
  }
  return { transfer: "basic", hash_algo: "sha256", objects };
}

function lfsJson(body: unknown, status: number, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": LFS_CONTENT_TYPE, ...extraHeaders },
  });
}

// The LFS-shaped answer for a refused access check, or null when access is allowed.
function refusal(access: Access): Response | null {
  if (access === "allowed") return null;
  if (access === "unauthenticated") {
    return lfsJson({ message: "Credentials needed" }, 401, {
      "lfs-authenticate": 'Basic realm="hoard"',
    });
  }
  return lfsJson({ message: "Forbidden" }, 403);
}

// Access for an LFS call. A token whose expiry label has passed gets "unauthenticated"
// (401 with LFS-Authenticate) without asking Artifacts, which would answer 403; git-lfs
// then rejects the stored credential and asks for a new one. The label never allows
// anything: every other token is still checked by Artifacts (see token-expiry.ts).
async function checkAccess(
  settings: LfsSettings,
  location: RepoLocation,
  authorization: string | null,
  scope: Scope,
): Promise<Access> {
  if (hasExpiredLabel(authorization)) return "unauthenticated";
  return checkArtifactsAccess(
    settings.accountId,
    location.namespace,
    location.repo,
    authorization,
    scope,
  );
}

function storeFor(settings: LfsSettings, location: RepoLocation): ObjectStore {
  const key = (oid: string) => objectKey(location.namespace, location.repo, oid);
  return {
    statOf: (oid) => statObject(settings.r2, key(oid)),
    uploadHref: (oid) =>
      presignUrl(settings.r2, "PUT", key(oid), { [CHECKSUM_HEADER]: checksumForOid(oid) }),
    downloadHref: (oid) => presignUrl(settings.r2, "GET", key(oid)),
  };
}

// Reads the declared Content-Length of a batch request. A body sent without one (chunked)
// is not checked here; Workers' own request size and CPU limits bound it. Reading the
// body with a running byte count would close that gap but adds a streaming parser for
// little gain, since git-lfs always sends a Content-Length.
export function isBatchBodyTooLarge(contentLength: string | null): boolean {
  if (contentLength === null) return false;
  return Number(contentLength) > MAX_BATCH_BODY_BYTES;
}

// Told when a batch hands out at least one upload URL (garbage collection's upload marker).
export type OnUpload = (location: RepoLocation) => void;

// Calls the upload hook. The batch answer must not depend on it, so a throw is only logged.
function notifyUpload(onUpload: OnUpload, location: RepoLocation): void {
  try {
    onUpload(location);
  } catch (error) {
    // Same wording as markUpload's own log line, so one log search finds both failures.
    console.error(`gc-upload-marker failed for ${location.namespace}/${location.repo}:`, error);
  }
}

// POST /git/<namespace>/<repo>.git/info/lfs/objects/batch
export async function handleBatch(
  request: Request,
  settings: LfsSettings,
  onUpload: OnUpload = () => {},
): Promise<Response> {
  const url = new URL(request.url);
  const location = parseLfsPath(url.pathname, "objects/batch");
  if (location === null) return lfsJson({ message: "Not found" }, 404);
  if (isBatchBodyTooLarge(request.headers.get("content-length"))) {
    return lfsJson({ message: `Batch request over ${MAX_BATCH_BODY_BYTES} bytes` }, 413);
  }

  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    // Leave body as null; parseBatchRequest rejects it below.
  }
  const batch = parseBatchRequest(body);
  if (batch === null) return lfsJson({ message: "Invalid batch request" }, 422);

  const authorization = request.headers.get("authorization");
  const scope: Scope = batch.operation === "upload" ? "write" : "read";
  const access = await checkAccess(settings, location, authorization, scope);

  // One line per batch call for `void project logs`. Credentials appear only as a
  // fingerprint.
  console.log(
    JSON.stringify({
      at: "lfs-batch",
      repo: `${location.namespace}/${location.repo}`,
      operation: batch.operation,
      objects: batch.objects.length,
      auth: await describeAuthorization(authorization),
      access,
    }),
  );

  const refused = refusal(access);
  if (refused) return refused;

  try {
    const response = await buildBatchResponse(batch, storeFor(settings, location));
    if (response.objects.some((object) => object.actions && "upload" in object.actions)) {
      notifyUpload(onUpload, location);
    }
    return lfsJson(response, 200);
  } catch (error) {
    console.error("lfs-batch failed:", error);
    return lfsJson({ message: "Storage is unavailable, try again later" }, 503);
  }
}

// POST /git/<namespace>/<repo>.git/info/lfs/locks/verify
// git-lfs calls this before every push. hoard has no locking (SPEC 2), so it answers
// "no locks" for callers who may push, instead of a 404 that git-lfs warns about.
export async function handleLocksVerify(
  request: Request,
  settings: LfsSettings,
): Promise<Response> {
  const location = parseLfsPath(new URL(request.url).pathname, "locks/verify");
  if (location === null) return lfsJson({ message: "Not found" }, 404);

  const access = await checkAccess(
    settings,
    location,
    request.headers.get("authorization"),
    "write",
  );
  return refusal(access) ?? lfsJson({ ours: [], theirs: [] }, 200);
}
