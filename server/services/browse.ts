// The server half of the repository browser: Cloudflare's Artifacts SDK handler mounted
// at /api/artifacts, with an access rule that allows reads and nothing else.
//
// The handler holds the Artifacts API token and calls the Artifacts REST API. The browser
// only ever calls this Worker, so no Artifacts token reaches it (the SDK requires this:
// Artifacts has no CORS and its tokens must stay on the server).

import { createArtifactsHandler } from "@cloudflare/artifacts/server";
import type {
  ArtifactsHandlerOptions,
  ArtifactsHandlerUpstream,
  AuthorizeResult,
  AuthorizeRules,
} from "@cloudflare/artifacts/server";
import { browseDeniedResponse, checkBrowseAuth } from "./browse-auth.ts";

import { BROWSE_API_PATH } from "./browse-path.ts";

export interface BrowseSettings {
  adminToken: string;
  api: { accountId: string; apiToken: string };
}

type Upstream = ArtifactsHandlerUpstream;

// The one access check, shared by every read rule. It runs before the SDK forwards the
// request upstream with the Artifacts API token.
function readAccess(adminToken: string) {
  return async (request: Request): Promise<AuthorizeResult> => {
    const auth = await checkBrowseAuth(request.headers.get("authorization"), adminToken);
    return auth === "allowed" ? true : browseDeniedResponse(auth);
  };
}

// Reads are allowed for signed-in callers. Every write and every token route is `false`
// (403). Spelled out one by one because the SDK makes a new route a type error until it
// is listed, so an SDK upgrade can never open a route silently.
export function readOnlyRules(
  canRead: (request: Request) => Promise<AuthorizeResult>,
): AuthorizeRules {
  return {
    namespaces: { GET: canRead, POST: false },
    namespace: { GET: canRead, DELETE: false },
    repos: { GET: canRead, POST: false },
    repo: { GET: canRead, DELETE: false },
    tokens: false,
    fork: false,
    import: false,
    "from-template": false,
    log: { GET: canRead },
    refs: { GET: canRead },
    paths: { GET: canRead },
    commit: { GET: canRead },
    tree: { GET: canRead },
    blob: { GET: canRead },
    file: { GET: canRead },
    raw: { GET: canRead },
  };
}

export function createBrowseHandler(settings: BrowseSettings, upstream?: Upstream) {
  return createArtifactsHandler({
    ...(upstream ?? settings.api),
    basePath: BROWSE_API_PATH,
    authorize: readOnlyRules(readAccess(settings.adminToken)),
    // Lists the namespaces for the repo list page. Hoard has one admin credential that
    // already reaches every namespace, so this shows nothing new to a signed-in caller.
    allowAccountRoutes: true,
  });
}

type BrowseHandler = ReturnType<typeof createBrowseHandler>;

// The SDK keeps caches inside the handler (each tree's file list, repo info), so build it
// once per Worker instance and rebuild only if the credentials change.
let cached: { key: string; handler: BrowseHandler } | undefined;

export function serveBrowseApi(request: Request, settings: BrowseSettings): Promise<Response> {
  const key = `${settings.api.accountId}:${settings.api.apiToken}:${settings.adminToken}`;
  if (cached?.key !== key) cached = { key, handler: createBrowseHandler(settings) };
  return cached.handler(request);
}

// Pages use the same check as the API: 401 with a sign-in prompt, or null when allowed.
export async function browseGate(request: Request, adminToken: string): Promise<Response | null> {
  const auth = await checkBrowseAuth(request.headers.get("authorization"), adminToken);
  return auth === "allowed" ? null : browseDeniedResponse(auth);
}
