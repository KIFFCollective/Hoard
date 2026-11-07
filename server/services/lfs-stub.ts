// A stand-in for the LFS batch API, for roadmap milestone R3. It logs what the git-lfs
// client sends and answers as if every uploaded object is already stored, so pushes can
// complete without R2. It stores nothing. Replaced by the real handler in B1.

import { describeAuthorization } from "../redact.ts";

const LFS_CONTENT_TYPE = "application/vnd.git-lfs+json";

export interface BatchObject {
  oid: string;
  size: number;
}

export interface BatchRequest {
  operation: "upload" | "download";
  objects: BatchObject[];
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
    if (typeof oid !== "string" || !/^[0-9a-f]{64}$/.test(oid)) return null;
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) return null;
    parsed.push({ oid, size });
  }
  return { operation, objects: parsed };
}

// Uploads: no actions, which tells the client the server already has the object.
// Downloads: a per-object 404, because the stub stores nothing.
export function stubBatchResponse(batch: BatchRequest) {
  return {
    transfer: "basic",
    hash_algo: "sha256",
    objects: batch.objects.map(({ oid, size }) =>
      batch.operation === "upload"
        ? { oid, size, authenticated: true }
        : { oid, size, error: { code: 404, message: "Object does not exist (R3 stub)" } },
    ),
  };
}

function lfsJson(body: unknown, status: number, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": LFS_CONTENT_TYPE, ...extraHeaders },
  });
}

export async function handleBatch(request: Request): Promise<Response> {
  const authorization = request.headers.get("authorization");
  const url = new URL(request.url);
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
  // test shows whether the client sends them and how it reacts to a 401.
  if (authorization === null) {
    return lfsJson({ message: "Credentials needed" }, 401, {
      "lfs-authenticate": 'Basic realm="hoard"',
    });
  }
  if (batch === null) {
    return lfsJson({ message: "Invalid batch request" }, 422);
  }
  return lfsJson(stubBatchResponse(batch), 200);
}
