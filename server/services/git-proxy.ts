// The passthrough: forwards Git smart HTTP requests to Cloudflare Artifacts and streams
// the response back unchanged. hoard does not read or rewrite Git traffic.
// Spike code for roadmap milestone R3 (docs/roadmap/v1.md).

import { describeAuthorization } from "../redact.ts";

// The three Git smart HTTP endpoints. Anything else under /git/ is refused, so the proxy
// cannot be used to reach other Artifacts paths.
const GIT_ENDPOINTS = new Set(["info/refs", "git-upload-pack", "git-receive-pack"]);

// Provisional name rule until the Artifacts naming rules are recorded (roadmap R0).
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

// Request headers that Git needs Artifacts to see. Everything else (cookies, the Host
// header, Cloudflare's own headers) is dropped.
const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "authorization",
  "content-type",
  "content-encoding",
  "git-protocol",
  "user-agent",
];

export interface GitPath {
  namespace: string;
  repo: string;
  endpoint: string;
}

// Splits "/git/<namespace>/<repo>.git/<endpoint>" into its parts, or returns null when
// the path is not one the passthrough serves.
export function parseGitPath(pathname: string): GitPath | null {
  const match = /^\/git\/([^/]+)\/([^/]+)\.git\/(.+)$/.exec(pathname);
  if (!match) return null;
  const [, namespace, repo, endpoint] = match;
  if (!namespace || !repo || !endpoint) return null;
  if (!NAME_PATTERN.test(namespace) || !NAME_PATTERN.test(repo)) return null;
  if (!GIT_ENDPOINTS.has(endpoint)) return null;
  return { namespace, repo, endpoint };
}

// The Artifacts URL for a request: same path and query, Artifacts host.
export function upstreamUrl(accountId: string, requestUrl: URL): string {
  if (!/^[0-9a-f]{32}$/.test(accountId)) {
    throw new Error("ACCOUNT_ID must be a 32 character hex Cloudflare account ID");
  }
  return `https://${accountId}.artifacts.cloudflare.net${requestUrl.pathname}${requestUrl.search}`;
}

// Copies only the request headers listed in FORWARDED_REQUEST_HEADERS.
export function forwardedRequestHeaders(incoming: Headers): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = incoming.get(name);
    if (value !== null) headers.set(name, value);
  }
  return headers;
}

// Forwards one Git request to Artifacts and returns its response as it came.
export async function proxyGitRequest(request: Request, accountId: string): Promise<Response> {
  const url = new URL(request.url);
  if (!parseGitPath(url.pathname)) {
    return new Response("Not found\n", { status: 404 });
  }

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const upstream = await fetch(upstreamUrl(accountId, url), {
    method: request.method,
    headers: forwardedRequestHeaders(request.headers),
    body: hasBody ? request.body : null,
  });

  // Evidence for docs/FINDINGS.md. Never log the credential itself.
  console.log(
    JSON.stringify({
      at: "git-proxy",
      method: request.method,
      path: url.pathname,
      query: url.search,
      auth: await describeAuthorization(request.headers.get("authorization")),
      requestContentEncoding: request.headers.get("content-encoding"),
      requestTransferEncoding: request.headers.get("transfer-encoding"),
      requestContentLength: request.headers.get("content-length"),
      status: upstream.status,
      responseContentType: upstream.headers.get("content-type"),
      responseContentEncoding: upstream.headers.get("content-encoding"),
    }),
  );

  // Pass the response through, including 401 and WWW-Authenticate, so git prompts or
  // asks its credential helper exactly as it would against Artifacts directly.
  const headers = new Headers(upstream.headers);
  headers.delete("set-cookie");
  return new Response(upstream.body, { status: upstream.status, headers });
}
