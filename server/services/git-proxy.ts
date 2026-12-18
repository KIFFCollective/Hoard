// The passthrough: forwards Git smart HTTP requests to Cloudflare Artifacts and streams
// the response back unchanged. hoard does not read or rewrite Git traffic.
// Proven in R3 (docs/archive/FINDINGS.md); production code since B1.

import { checkAccountId, isValidNamespace, isValidRepoName } from "../names.ts";
import { describeAuthorization } from "../redact.ts";
import { hasExpiredLabel } from "./token-expiry.ts";

// The three Git smart HTTP endpoints. Anything else under /git/ is refused, so the proxy
// cannot be used to reach other Artifacts paths.
const GIT_ENDPOINTS = new Set(["info/refs", "git-upload-pack", "git-receive-pack"]);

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

interface GitPath {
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
  if (!isValidNamespace(namespace) || !isValidRepoName(repo)) return null;
  if (!GIT_ENDPOINTS.has(endpoint)) return null;
  return { namespace, repo, endpoint };
}

// The Artifacts URL for a request: same path and query, Artifacts host.
export function upstreamUrl(accountId: string, requestUrl: URL): string {
  const host = `${checkAccountId(accountId)}.artifacts.cloudflare.net`;
  return `https://${host}${requestUrl.pathname}${requestUrl.search}`;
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

// The 401 for an expired token. `WWW-Authenticate` is what makes git treat it as a
// credential problem.
function expiredTokenResponse(): Response {
  return new Response("Token expired. Ask your operator for a new token.\n", {
    status: 401,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "www-authenticate": 'Basic realm="hoard"',
    },
  });
}

// The only query parameter git sends is `service`, on info/refs. Logging just that keeps
// anything else a client puts in the query string out of the logs. A value other than
// the two Git services is logged as "other", so the log never copies caller text.
export function serviceForLog(url: URL): string | null {
  const service = url.searchParams.get("service");
  if (service === null) return null;
  return service === "git-upload-pack" || service === "git-receive-pack" ? service : "other";
}

// Forwards one Git request to Artifacts and returns its response as it came.
export async function proxyGitRequest(request: Request, accountId: string): Promise<Response> {
  const url = new URL(request.url);
  if (!parseGitPath(url.pathname)) {
    return new Response("Not found\n", { status: 404 });
  }

  // An expired token gets 401 here, without calling Artifacts, because Artifacts would
  // answer 403 and git does not ask for a new credential on 403. On 401 git erases the
  // stored credential, so the next attempt asks for a new one. The label never allows
  // anything (see token-expiry.ts).
  const authorization = request.headers.get("authorization");
  if (hasExpiredLabel(authorization)) {
    console.log(
      JSON.stringify({
        at: "git-proxy",
        method: request.method,
        path: url.pathname,
        service: serviceForLog(url),
        auth: await describeAuthorization(authorization),
        status: 401,
        reason: "expired token label",
      }),
    );
    return expiredTokenResponse();
  }

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const upstream = await fetch(upstreamUrl(accountId, url), {
    method: request.method,
    headers: forwardedRequestHeaders(request.headers),
    body: hasBody ? request.body : null,
    // Pass any redirect back to git instead of following it here. Following it would
    // send the caller's Authorization header to wherever the Location points, and
    // hoard is a passthrough. Artifacts answered no 3xx in testing (FINDINGS, security
    // batch C), so this changes nothing today.
    redirect: "manual",
  });

  // Evidence for docs/archive/FINDINGS.md. Never log the credential itself.
  console.log(
    JSON.stringify({
      at: "git-proxy",
      method: request.method,
      path: url.pathname,
      service: serviceForLog(url),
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
