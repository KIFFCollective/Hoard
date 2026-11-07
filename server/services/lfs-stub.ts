// A stand-in for the LFS batch API, for roadmap milestones R3 and R4. It logs what the
// git-lfs client sends and answers with presigned R2 URLs, so file bytes go straight
// between the client and R2. It does not validate credentials (R5) and does not check
// whether an object already exists (B1). Replaced by the real handler in B1.

import { describeAuthorization } from "../redact.ts";
import { isValidNamespace, isValidOid, isValidRepoName } from "../names.ts";
import { objectKey, presignUrl, PRESIGN_SECONDS, type R2Settings } from "./presign.ts";

const LFS_CONTENT_TYPE = "application/vnd.git-lfs+json";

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

// Reads the namespace and repo from "/git/<namespace>/<repo>.git/info/lfs/objects/batch",
// or returns null when the path does not match or the names are not valid.
export function parseBatchPath(pathname: string): RepoLocation | null {
  const match = /^\/git\/([^/]+)\/([^/]+)\.git\/info\/lfs\/objects\/batch$/.exec(pathname);
  if (!match) return null;
  const [, namespace, repo] = match;
  if (!namespace || !repo) return null;
  if (!isValidNamespace(namespace) || !isValidRepoName(repo)) return null;
  return { namespace, repo };
}

// Checks the parts of a batch request body the stub relies on. Returns null when the
// body is not a valid batch request.
export function parseBatchRequest(body: unknown): BatchRequest | null {
  if (typeof body !== "object" || body === null) return null;
  const { operation, objects } = body as { operation?: unknown; objects?: unknown };
  if (operation !== "upload" && operation !== "download") return null;
  if (!Array.isArray(objects)) return null;

  const parsed: BatchObject[] = [];
  for (const item of objects) {
    const { oid, size } = (item ?? {}) as { oid?: unknown; size?: unknown };
    if (typeof oid !== "string" || !isValidOid(oid)) return null;
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) return null;
    parsed.push({ oid, size });
  }
  return { operation, objects: parsed };
}

// Builds the batch response. Each object gets one action: a presigned PUT for uploads, a
// presigned GET for downloads. `authenticated: true` tells the client the href needs no
// credentials of its own. `hrefFor` is passed in so tests can supply fake URLs.
export async function buildBatchResponse(
  batch: BatchRequest,
  hrefFor: (method: "GET" | "PUT", oid: string) => Promise<string>,
) {
  const actionName = batch.operation === "upload" ? "upload" : "download";
  const method = batch.operation === "upload" ? "PUT" : "GET";
  const objects = [];
  for (const { oid, size } of batch.objects) {
    const href = await hrefFor(method, oid);
    objects.push({
      oid,
      size,
      authenticated: true,
      actions: { [actionName]: { href, expires_in: PRESIGN_SECONDS } },
    });
  }
  return { transfer: "basic", hash_algo: "sha256", objects };
}

function lfsJson(body: unknown, status: number, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": LFS_CONTENT_TYPE, ...extraHeaders },
  });
}

export async function handleBatch(request: Request, r2: R2Settings): Promise<Response> {
  const authorization = request.headers.get("authorization");
  const url = new URL(request.url);
  const location = parseBatchPath(url.pathname);
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    // Leave body as null; parseBatchRequest rejects it below.
  }
  const batch = parseBatchRequest(body);

  // Evidence for docs/FINDINGS.md. Logs the credential's fingerprint, never its value.
  console.log(
    JSON.stringify({
      at: "lfs-stub",
      path: url.pathname,
      auth: await describeAuthorization(authorization),
      accept: request.headers.get("accept"),
      contentType: request.headers.get("content-type"),
      operation: batch?.operation ?? null,
      objects: batch?.objects.map((o) => `${o.oid.slice(0, 8)}... ${o.size}`) ?? null,
    }),
  );

  // The stub does not validate credentials (that is R5). It only asks for some, so the
  // client behaves as it would against a real server.
  if (authorization === null) {
    return lfsJson({ message: "Credentials needed" }, 401, {
      "lfs-authenticate": 'Basic realm="hoard"',
    });
  }
  if (location === null) {
    return lfsJson({ message: "Not found" }, 404);
  }
  if (batch === null) {
    return lfsJson({ message: "Invalid batch request" }, 422);
  }

  const response = await buildBatchResponse(batch, (method, oid) =>
    presignUrl(r2, method, objectKey(location.namespace, location.repo, oid)),
  );
  return lfsJson(response, 200);
}
