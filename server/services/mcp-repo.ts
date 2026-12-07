// The MCP route for repo-token holders, POST /mcp/<namespace>/<repo> (docs/roadmap/mcp.md,
// M7). A developer who holds only an Artifacts repo token can read metadata about that
// one repo: its details, when its tokens expire, and how much LFS storage it uses. The
// tools only read; nothing on this route changes a repo, a token or a stored file.
//
// Why a route per repo, and not /mcp itself: a repo token does not say which repo it is
// for, and Artifacts has no API that tells us (artifacts-access.ts). So the repo comes
// from the URL, and the token is checked against that repo with the same Git endpoint
// check the LFS routes use. /mcp stays the agent token's only door, and the agent token
// opens nothing here (each credential keeps one door, plan section 3).
//
// Order of checks, cheapest first: method, Origin, the repo names in the URL, the token's
// shape, its expiry label, body size, and only then one call to Artifacts for the token.

import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { constantTimeEqual, MIN_ADMIN_TOKEN_LENGTH } from "./admin-auth.ts";
import { checkArtifactsAccess } from "./artifacts-access.ts";
import { getRepoDetails, listTokens, type ArtifactsApiSettings } from "./artifacts-api.ts";
import {
  logLine,
  MAX_MCP_BODY_BYTES,
  readAgentLabel,
  runTool,
  textResponse,
  type Caller,
} from "./mcp.ts";
import { listObjectEntries, repoPrefix, type R2Settings } from "./presign.ts";
import { hasExpiredLabel, labelledExpiry, tokenFromAuthorization } from "./token-expiry.ts";
import { isValidNamespace, isValidRepoName } from "../names.ts";
import { describeAuthorization } from "../redact.ts";

export interface RepoMcpSettings {
  accountId: string;
  api: ArtifactsApiSettings;
  r2: R2Settings;
  // hoard's own secrets: ADMIN_TOKEN, GC_TOKEN and AGENT_ADMIN_TOKEN. A request carrying
  // one of them is refused before anything is sent to Artifacts, so hoard never hands its
  // own secrets to another service as if they were repo tokens.
  ownSecrets: string[];
}

// The tools this route offers. A test checks tools/list against this list, so a tool
// cannot appear by accident, and that every one is read-only.
export const REPO_TOOLS = ["repo_info", "token_expiry", "lfs_usage"] as const;

// lfs_usage lists at most this many pages of 1,000 objects. Each page is one R2 Class A
// operation, and a repo token holder can call the tool as often as they like, so the cost
// of one call has a ceiling. A larger repo gets `complete: false` and counts that are a
// lower bound.
//
// Flagged tradeoff: an exact total for very large repos would need a stored counter that
// the LFS routes keep up to date, which is new state and a design change. The cap is
// simple and its answer says plainly when it is partial.
export const LFS_USAGE_MAX_PAGES = 10;

// --- the route -------------------------------------------------------------------------

export async function handleRepoMcp(
  request: Request,
  settings: RepoMcpSettings,
  namespace: string,
  repo: string,
): Promise<Response> {
  const caller: Caller = {
    agent: readAgentLabel(request.headers.get("x-hoard-agent")),
    auth: await describeAuthorization(request.headers.get("authorization")),
  };
  const response = await answerRepoMcp(request, settings, namespace, repo, caller);
  logLine({
    at: "mcp-repo",
    method: request.method,
    status: response.status,
    namespace: isValidNamespace(namespace) ? namespace : "invalid",
    repo: isValidRepoName(repo) ? repo : "invalid",
    ...caller,
  });
  return response;
}

async function answerRepoMcp(
  request: Request,
  settings: RepoMcpSettings,
  namespace: string,
  repo: string,
  caller: Caller,
): Promise<Response> {
  if (request.method !== "POST") {
    return textResponse(405, "method not allowed; MCP clients POST to this URL", {
      allow: "POST",
    });
  }
  // As on /mcp: any Origin means a browser, and a web page must not use a stored token.
  if (request.headers.get("origin") !== null) {
    return textResponse(403, "browser requests are not accepted on /mcp");
  }
  if (!isValidNamespace(namespace) || !isValidRepoName(repo)) {
    return textResponse(404, "no such repo route; the URL is /mcp/<namespace>/<repo>");
  }

  const authorization = request.headers.get("authorization");
  const refusal = await checkRepoToken(settings, namespace, repo, authorization);
  if (refusal !== null) return refusal;

  // Checked again by the SDK for a body sent without a Content-Length.
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (declaredLength > MAX_MCP_BODY_BYTES) {
    return textResponse(413, `request body over ${MAX_MCP_BODY_BYTES} bytes`);
  }

  const handler = createMcpHandler(
    () => createRepoMcpServer(settings, namespace, repo, authorization ?? "", caller),
    { legacy: "stateless", maxRequestBodySize: MAX_MCP_BODY_BYTES },
  );
  return handler.fetch(request);
}

const UNAUTHENTICATED_HEADERS = { "www-authenticate": 'Bearer realm="hoard repo"' };

// Decides whether the request's token may read this repo. Returns the refusal to send, or
// null when the token is accepted.
//
// - No token, an unknown header shape, or one of hoard's own secrets: 401, with no call to
//   Artifacts.
// - A token whose expiry label has passed: 401, with no call (token-expiry.ts; the label
//   can only refuse, never allow).
// - Otherwise Artifacts decides, through the Git endpoint check the LFS routes use. Read
//   is enough: a write token can also clone (FINDINGS R5), so both kinds are accepted.
async function checkRepoToken(
  settings: RepoMcpSettings,
  namespace: string,
  repo: string,
  authorization: string | null,
): Promise<Response | null> {
  const token = authorization === null ? null : tokenFromAuthorization(authorization);
  if (token === null || token === "") {
    return textResponse(401, "repo token required", UNAUTHENTICATED_HEADERS);
  }
  if (await isOwnSecret(settings, token)) {
    return textResponse(
      401,
      "this route takes a repo token, not one of hoard's own tokens",
      UNAUTHENTICATED_HEADERS,
    );
  }
  if (hasExpiredLabel(authorization)) {
    return textResponse(
      401,
      "the repo token has expired; ask for a new one",
      UNAUTHENTICATED_HEADERS,
    );
  }
  const access = await checkArtifactsAccess(
    settings.accountId,
    namespace,
    repo,
    authorization,
    "read",
  );
  if (access === "allowed") return null;
  if (access === "unauthenticated") {
    return textResponse(401, "the repo token was not accepted", UNAUTHENTICATED_HEADERS);
  }
  // 403 from Artifacts: a real token, but not for this repo (or the repo does not exist).
  return textResponse(403, `the repo token does not open ${namespace}/${repo}`);
}

async function isOwnSecret(settings: RepoMcpSettings, token: string): Promise<boolean> {
  // Short or empty settings are skipped: they are not real secrets, and an empty one
  // must not match an empty token.
  const secrets = settings.ownSecrets.filter((secret) => secret.length >= MIN_ADMIN_TOKEN_LENGTH);
  const matches = await Promise.all(secrets.map((secret) => constantTimeEqual(token, secret)));
  return matches.includes(true);
}

// --- the tools -------------------------------------------------------------------------

export function createRepoMcpServer(
  settings: RepoMcpSettings,
  namespace: string,
  repo: string,
  authorization: string,
  caller: Caller,
): McpServer {
  const server = new McpServer({ name: "hoard-repo", version: "0.1.0" });
  const target = { namespace, repo };
  const run = (tool: string, work: () => Promise<unknown>) => runTool(tool, target, caller, work);
  const noInput = z.object({});

  server.registerTool(
    "repo_info",
    {
      description:
        `Details of the repo ${namespace}/${repo}: when it was created, last updated and ` +
        "last pushed, its default branch, whether it is read-only, and the repo it was " +
        "forked from, if any.",
      inputSchema: noInput,
      annotations: { readOnlyHint: true },
    },
    () =>
      run("repo_info", async () => {
        const details = await getRepoDetails(settings.api, namespace, repo);
        return { namespace, ...details };
      }),
  );

  server.registerTool(
    "token_expiry",
    {
      description:
        `When the tokens for ${namespace}/${repo} expire. Lists the repo's active tokens ` +
        "(scope, created, expires; never the token values or ids) and the expiry written " +
        "on your own token, if it has one.",
      inputSchema: noInput,
      annotations: { readOnlyHint: true },
    },
    () =>
      run("token_expiry", async () => {
        const tokens = await listTokens(settings.api, namespace, repo);
        const active = tokens
          .filter((token) => token.state === "active")
          .map(({ scope, created_at, expires_at }) => ({ scope, created_at, expires_at }));
        return {
          namespace,
          repo,
          your_token_expires_at: ownTokenExpiry(authorization),
          active_tokens: active,
        };
      }),
  );

  server.registerTool(
    "lfs_usage",
    {
      description:
        `How many LFS files ${namespace}/${repo} keeps in storage and their total size. ` +
        `Counts up to ${LFS_USAGE_MAX_PAGES * 1000} files; beyond that \`complete\` is ` +
        "false and the numbers are a lower bound.",
      inputSchema: noInput,
      annotations: { readOnlyHint: true },
    },
    () =>
      run("lfs_usage", async () => {
        const usage = await countLfsUsage(settings.r2, repoPrefix(namespace, repo));
        return { namespace, repo, ...usage };
      }),
  );

  return server;
}

// The expiry written on the caller's own token, as an ISO time, or null when it has
// none. It is the label Artifacts puts on the token: a hint, not a promise
// (token-expiry.ts), so the tool names it as "written on your token".
function ownTokenExpiry(authorization: string): string | null {
  const token = tokenFromAuthorization(authorization);
  const seconds = token === null ? null : labelledExpiry(token);
  return seconds === null ? null : new Date(seconds * 1000).toISOString();
}

export interface LfsUsage {
  files: number;
  bytes: number;
  complete: boolean;
}

// Counts the objects under a repo's prefix, at most LFS_USAGE_MAX_PAGES pages.
export async function countLfsUsage(r2: R2Settings, prefix: string): Promise<LfsUsage> {
  let files = 0;
  let bytes = 0;
  let continuationToken: string | null = null;
  for (let page = 0; page < LFS_USAGE_MAX_PAGES; page++) {
    const listed = await listObjectEntries(r2, prefix, { continuationToken });
    files += listed.entries.length;
    bytes += listed.entries.reduce((sum, entry) => sum + entry.size, 0);
    continuationToken = listed.nextContinuationToken;
    if (continuationToken === null) return { files, bytes, complete: true };
  }
  return { files, bytes, complete: false };
}
