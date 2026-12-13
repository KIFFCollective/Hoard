// The MCP route for agents, POST /mcp (docs/roadmap/mcp.md). Agents manage hoard repos
// through it with AGENT_ADMIN_TOKEN, and never hold ADMIN_TOKEN or GC_TOKEN.
//
// Transport: streamable HTTP, stateless, with the official SDK's createMcpHandler. Each
// request gets a fresh MCP server, so nothing is kept between requests and no Durable
// Object is needed (plan section 2). `legacy: "stateless"` also serves clients still on
// the 2025 protocol (postarella DECISIONS 2026-10-23).
//
// Order of checks, cheapest first, so a stranger costs one Worker request and nothing
// else: method, Origin, token, body size, and only then the SDK parses the body.
//
// Tools stay thin: check the input, run the agent policy (agent-policy.ts), call the same
// services the admin and GC routes use, and return JSON text. Deleting repos and garbage
// collection sweeps and restores are not tools at all: they stay with ADMIN_TOKEN and
// GC_TOKEN (plan section 4).

import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { checkAgentAuth } from "./admin-auth.ts";
import {
  AdminRequestError,
  checkRepoNames,
  copyFromParent,
  createRepoWithToken,
  forkRepoWithToken,
  listRepoPage,
  mintRepoToken,
  parseRepoCursor,
  parseStartAfter,
  revokeRepoToken,
} from "./admin.ts";
import {
  agentTokenTtl,
  checkActiveTokenCap,
  checkAgentNamespace,
  checkDailyCreateCap,
  PolicyRefusal,
  type AgentSettings,
} from "./agent-policy.ts";
import { ArtifactsApiError, listTokens } from "./artifacts-api.ts";
import { discoverRepos } from "./gc.ts";
import {
  LAST_REPORT_KEY,
  repoReportPrefix,
  type GcPlanReport,
  type GcRepoReport,
} from "./gc-report.ts";
import { plannedCount } from "./gc-plan.ts";
import { getJson, listObjectKeys, type R2Settings } from "./presign.ts";
import { isValidNamespace, isValidRepoName, isValidTokenId } from "../names.ts";
import { describeAuthorization } from "../redact.ts";

// Largest request body accepted, in bytes. MCP requests from agents are small JSON-RPC
// messages; the SDK's own default is 4 MiB (plan section 5).
export const MAX_MCP_BODY_BYTES = 64 * 1024;

// Repos per list_repos page: the plan's page size, which is also the most an agent may
// ask for (plan section 4).
export const AGENT_REPO_PAGE_SIZE = 100;

// The names of the tools M3 offers. A test checks tools/list against this list, so a tool
// cannot appear by accident.
export const READ_ONLY_TOOLS = [
  "list_repos",
  "list_tokens",
  "gc_status",
  "gc_last_report",
] as const;

// The tools that change something. Each one runs the agent policy before it acts; a test
// checks that each refuses a namespace outside AGENT_NAMESPACES without calling anything.
export const WRITE_TOOLS = [
  "create_repo",
  "mint_token",
  "revoke_token",
  "fork_repo",
  "copy_from_parent",
] as const;

// What the audit lines say about the caller. Never the token itself.
export interface Caller {
  // The X-Hoard-Agent header, a self-declared label for the logs only, never authority.
  agent: string | null;
  // The Authorization header's scheme and fingerprint (redact.ts).
  auth: string;
}

// --- the route -------------------------------------------------------------------------

export async function handleMcp(request: Request, settings: AgentSettings): Promise<Response> {
  const caller: Caller = {
    agent: readAgentLabel(request.headers.get("x-hoard-agent")),
    auth: await describeAuthorization(request.headers.get("authorization")),
  };
  const response = await answerMcp(request, settings, caller);
  logLine({ at: "mcp", method: request.method, status: response.status, ...caller });
  return response;
}

async function answerMcp(request: Request, settings: AgentSettings, caller: Caller) {
  // Stateless: no server-to-client stream (GET) and no session to end (DELETE). The MCP
  // specification allows 405 for both.
  if (request.method !== "POST") {
    return textResponse(405, "method not allowed; MCP clients POST to /mcp", { allow: "POST" });
  }
  // The MCP specification asks servers to check Origin. CLI agents send none, so any
  // Origin means a browser, and a web page must not be able to use a stored token.
  if (request.headers.get("origin") !== null) {
    return textResponse(403, "browser requests are not accepted on /mcp");
  }
  const auth = await checkAgentAuth(
    request.headers.get("authorization"),
    settings.agentToken,
    settings.others,
  );
  if (auth === "misconfigured") {
    return textResponse(503, "the agent route is disabled: AGENT_ADMIN_TOKEN is not set up");
  }
  if (auth === "unauthenticated") {
    return textResponse(401, "agent token required", {
      "www-authenticate": 'Bearer realm="hoard agents"',
    });
  }
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (declaredLength > MAX_MCP_BODY_BYTES) {
    return textResponse(413, `request body over ${MAX_MCP_BODY_BYTES} bytes`);
  }

  // One handler per request, so the tools can see this request's origin (for remotes)
  // and caller (for the audit line). The SDK also enforces the body limit itself, for a
  // body sent without a Content-Length.
  //
  // `responseMode` stays at the SDK default, "auto": a 2026-07-28 answer is plain JSON
  // unless a tool sends a notification before its result, and hoard's tools send none.
  // "json" gave the same answers but logged a warning on every request (FINDINGS M5).
  const handler = createMcpHandler(() => createHoardMcpServer(settings, request.url, caller), {
    legacy: "stateless",
    maxRequestBodySize: MAX_MCP_BODY_BYTES,
  });
  return handler.fetch(request);
}

// Accepts a short label made of plain characters. Anything else is logged as "invalid"
// rather than copied into the logs as is.
export function readAgentLabel(value: string | null): string | null {
  if (value === null || value === "") return null;
  return /^[A-Za-z0-9._@:-]{1,64}$/.test(value) ? value : "invalid";
}

export function textResponse(
  status: number,
  message: string,
  headers: Record<string, string> = {},
) {
  return new Response(message + "\n", {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

export function logLine(fields: Record<string, unknown>): void {
  console.log(JSON.stringify(fields));
}

// --- the tools -------------------------------------------------------------------------

const namespaceInput = z
  .string()
  .describe("The hoard namespace, for example the team's namespace. Agents may use only some.");
const repoInput = z.string().describe("The repo name inside the namespace.");

export function createHoardMcpServer(
  settings: AgentSettings,
  requestUrl: string,
  caller: Caller,
): McpServer {
  const server = new McpServer({ name: "hoard", version: "0.1.0" });
  const run = (tool: string, target: Target, work: () => Promise<unknown>) =>
    runTool(tool, target, caller, work);

  server.registerTool(
    "list_repos",
    {
      description:
        "List one page of a namespace's repos, newest first, with each repo's clone URL " +
        "(remote), its parent if it is a fork, and its dates. When next_cursor is not null, " +
        "call again with it as cursor for the next page.",
      inputSchema: z.object({
        namespace: namespaceInput,
        limit: z
          .number()
          .int()
          .min(1)
          .max(AGENT_REPO_PAGE_SIZE)
          .optional()
          .describe(
            `Repos per page, 1 to ${AGENT_REPO_PAGE_SIZE}. Default ${AGENT_REPO_PAGE_SIZE}.`,
          ),
        cursor: z
          .string()
          .optional()
          .describe("next_cursor from the previous answer. Any other value restarts at page 1."),
      }),
      annotations: { readOnlyHint: true },
    },
    ({ namespace, limit, cursor }) =>
      run("list_repos", { namespace }, async () => {
        checkNamespaceInput(settings, namespace);
        const pageCursor = parseRepoCursor(cursor ?? null);
        if (pageCursor === undefined) {
          throw new PolicyRefusal("cursor must be a next_cursor value from list_repos");
        }
        const page = await listRepoPage(
          settings.api,
          requestUrl,
          namespace,
          limit ?? AGENT_REPO_PAGE_SIZE,
          pageCursor,
        );
        if (page === null) throw new PolicyRefusal(`namespace ${namespace} does not exist`);
        return page;
      }),
  );

  server.registerTool(
    "list_tokens",
    {
      description:
        "List a repo's tokens in every state (active, expired, revoked) with id, scope and " +
        "dates. Token values are never shown after they are minted.",
      inputSchema: z.object({ namespace: namespaceInput, repo: repoInput }),
      annotations: { readOnlyHint: true },
    },
    ({ namespace, repo }) =>
      run("list_tokens", { namespace, repo }, async () => {
        checkNamespaceInput(settings, namespace);
        checkRepoInput(repo);
        return { namespace, repo, tokens: await listTokens(settings.api, namespace, repo) };
      }),
  );

  server.registerTool(
    "gc_status",
    {
      description:
        "List the repos in a namespace that have LFS files in storage, and whether each repo " +
        "still exists. A repo that no longer exists has orphaned files that garbage " +
        "collection removes. `unchecked` names repos that could not be checked this time.",
      inputSchema: z.object({ namespace: namespaceInput }),
      annotations: { readOnlyHint: true },
    },
    ({ namespace }) =>
      run("gc_status", { namespace }, async () => {
        checkNamespaceInput(settings, namespace);
        const found = await discoverRepos(settings.r2, settings.api, namespace);
        return { namespace, ...found };
      }),
  );

  server.registerTool(
    "gc_last_report",
    {
      description:
        "Summarise the last weekly garbage collection run for a namespace: when it " +
        "started, whether it only reports or sweeps, and per repo how many LFS files were " +
        "listed, referenced, too young to touch, candidates for removal, and moved. A repo " +
        'with result "unchanged" had nothing new to collect. Runs start on Sundays at ' +
        "03:00 UTC; repos still waiting their turn count in `planned` but have no line yet.",
      inputSchema: z.object({ namespace: namespaceInput }),
      annotations: { readOnlyHint: true },
    },
    ({ namespace }) =>
      run("gc_last_report", { namespace }, async () => {
        checkNamespaceInput(settings, namespace);
        return lastGcReport(settings.r2, namespace);
      }),
  );

  registerWriteTools(server, settings, requestUrl, run);
  return server;
}

const ttlInput = z
  .number()
  .int()
  .optional()
  .describe("Token lifetime in seconds, 60 to 604800 (7 days). Default 86400 (1 day).");

// Said in every tool that returns a repo token: the agent needs it to push, so it gets
// it, but it should not end up in a chat or a file.
const TOKEN_ADVICE =
  "The answer holds a repo token (`token`), shown only this once. Give it to git's " +
  "credential helper (for example `git credential approve`) and do not repeat it in " +
  "chat, files or commits.";

type RunTool = (
  tool: string,
  target: Target,
  work: () => Promise<unknown>,
) => ReturnType<typeof runTool>;

function registerWriteTools(
  server: McpServer,
  settings: AgentSettings,
  requestUrl: string,
  run: RunTool,
): void {
  server.registerTool(
    "create_repo",
    {
      description:
        "Create a repo and get its clone URL and a write token. Without `template`, the " +
        "repo is a fork of the namespace's template repo when there is one, otherwise " +
        "blank; true or false chooses. At most 10 repos per namespace per day. " +
        TOKEN_ADVICE,
      inputSchema: z.object({
        namespace: namespaceInput,
        name: z.string().describe("The new repo's name."),
        ttl: ttlInput,
        template: z.boolean().optional().describe("true: from the template; false: blank."),
      }),
      annotations: { readOnlyHint: false },
    },
    ({ namespace, name, ttl, template }) =>
      run("create_repo", { namespace, repo: name }, async () => {
        checkNamespaceInput(settings, namespace);
        checkWriteNames(namespace, name);
        const lifetime = agentTokenTtl(ttl);
        await checkDailyCreateCap(settings, namespace);
        const choice = template === undefined ? "auto" : template ? "template" : "blank";
        return createRepoWithToken(settings.api, requestUrl, namespace, name, lifetime, choice);
      }),
  );

  server.registerTool(
    "mint_token",
    {
      description:
        "Mint another token for a repo: `read` to clone and download, `write` to push too. " +
        "At most 5 active tokens per repo. " +
        TOKEN_ADVICE,
      inputSchema: z.object({
        namespace: namespaceInput,
        repo: repoInput,
        scope: z.enum(["read", "write"]).describe("read, or write (push)."),
        ttl: ttlInput,
      }),
      annotations: { readOnlyHint: false },
    },
    ({ namespace, repo, scope, ttl }) =>
      run("mint_token", { namespace, repo }, async () => {
        checkNamespaceInput(settings, namespace);
        checkWriteNames(namespace, repo);
        const lifetime = agentTokenTtl(ttl);
        await checkActiveTokenCap(settings, namespace, repo);
        return mintRepoToken(settings.api, requestUrl, namespace, repo, scope, lifetime);
      }),
  );

  server.registerTool(
    "revoke_token",
    {
      description:
        "Revoke one of a repo's tokens by id (from list_tokens). It stops working at once. " +
        "A token revoked by mistake cannot come back; mint a new one instead.",
      inputSchema: z.object({
        namespace: namespaceInput,
        repo: repoInput,
        token_id: z.string().describe("The token's id from list_tokens or a mint answer."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    ({ namespace, repo, token_id }) =>
      run("revoke_token", { namespace, repo }, async () => {
        checkNamespaceInput(settings, namespace);
        checkWriteNames(namespace, repo);
        if (!isValidTokenId(token_id)) throw new PolicyRefusal("token_id is not a token id");
        return revokeRepoToken(settings.api, namespace, repo, token_id);
      }),
  );

  server.registerTool(
    "fork_repo",
    {
      description:
        "Fork a repo into a new repo in the same namespace, copy its LFS files (up to " +
        "1,000 per call; continue with copy_from_parent while more_objects_remaining is " +
        "true), and get the fork's clone URL and a write token. Each copied file is stored " +
        "again, which costs storage. Counts toward 10 new repos per namespace per day. " +
        TOKEN_ADVICE,
      inputSchema: z.object({
        namespace: namespaceInput,
        repo: z.string().describe("The repo to fork."),
        name: z.string().describe("The new fork's name."),
        ttl: ttlInput,
      }),
      annotations: { readOnlyHint: false },
    },
    ({ namespace, repo, name, ttl }) =>
      run("fork_repo", { namespace, repo: name }, async () => {
        checkNamespaceInput(settings, namespace);
        checkWriteNames(namespace, repo);
        checkWriteNames(namespace, name);
        const lifetime = agentTokenTtl(ttl);
        await checkDailyCreateCap(settings, namespace);
        return forkRepoWithToken(settings, requestUrl, namespace, repo, name, lifetime);
      }),
  );

  server.registerTool(
    "copy_from_parent",
    {
      description:
        "Copy a fork's LFS files from its parent repo, up to 1,000 per call. Use it to " +
        "finish a fork_repo whose answer said more_objects_remaining, passing " +
        "next_start_after as start_after. Safe to repeat.",
      inputSchema: z.object({
        namespace: namespaceInput,
        repo: z.string().describe("The fork to copy into."),
        start_after: z
          .string()
          .optional()
          .describe("next_start_after from the previous answer, to continue."),
      }),
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    ({ namespace, repo, start_after }) =>
      run("copy_from_parent", { namespace, repo }, async () => {
        checkNamespaceInput(settings, namespace);
        checkWriteNames(namespace, repo);
        const startAfter = parseStartAfter(start_after);
        if (startAfter === undefined) {
          throw new PolicyRefusal("start_after must be an oid (64 lowercase hex characters)");
        }
        return copyFromParent(settings, namespace, repo, startAfter);
      }),
  );
}

// The admin routes' name rules, which also keep the template repo out of reach: agents
// can create from it, but not mint tokens for it, fork it by name, or overwrite it.
function checkWriteNames(namespace: string, name: string): void {
  const error = checkRepoNames(namespace, name);
  if (error !== null) throw new PolicyRefusal(error);
}

// At most this many repo lines are read per call: each one is an R2 read.
export const MAX_REPORT_LINES = 200;

// The planner's summary and the namespace's per-repo lines from the last run. Only this
// namespace's names leave here: the summary covers every namespace in the bucket.
async function lastGcReport(r2: R2Settings, namespace: string) {
  const plan = await getJson(r2, LAST_REPORT_KEY);
  if (!isPlanReport(plan)) {
    throw new PolicyRefusal(
      "no garbage collection report yet; the weekly run starts on Sundays at 03:00 UTC",
    );
  }
  const page = await listObjectKeys(r2, repoReportPrefix(plan.run, namespace));
  const keys = page.keys.slice(0, MAX_REPORT_LINES);
  const repos: GcRepoReport[] = [];
  // A few at a time, to keep the call quick without a burst of requests.
  for (let first = 0; first < keys.length; first += 10) {
    const lines = await Promise.all(keys.slice(first, first + 10).map((key) => getJson(r2, key)));
    for (const line of lines) if (line !== null) repos.push(line as GcRepoReport);
  }
  const inNamespace = (repo: string) => repo.startsWith(`${namespace}/`);
  return {
    namespace,
    run: plan.run,
    started_at: plan.started_at,
    mode: plan.mode,
    planned: plannedCount(plan.planned, namespace),
    repos,
    complete: page.keys.length <= MAX_REPORT_LINES && page.nextContinuationToken === null,
    unchecked: plan.unchecked.filter(inNamespace),
    failed_to_start: plan.failed_to_start.filter(inNamespace),
  };
}

// The report is hoard's own file, but a missing or older shape must not crash the tool.
function isPlanReport(value: unknown): value is GcPlanReport {
  if (typeof value !== "object" || value === null) return false;
  const report = value as Partial<GcPlanReport>;
  return (
    typeof report.run === "string" &&
    typeof report.planned === "object" &&
    report.planned !== null &&
    Array.isArray(report.unchecked) &&
    Array.isArray(report.failed_to_start)
  );
}

function checkNamespaceInput(settings: AgentSettings, namespace: string): void {
  if (!isValidNamespace(namespace)) {
    throw new PolicyRefusal(
      "namespace must be 2 to 63 characters: a letter or digit, then letters, digits, . _ -",
    );
  }
  checkAgentNamespace(settings, namespace);
}

function checkRepoInput(repo: string): void {
  if (!isValidRepoName(repo)) {
    throw new PolicyRefusal(
      "repo must be 1 to 100 characters: a letter or digit, then letters, digits, . _ -",
    );
  }
}

// What a tool call acted on, for the audit line.
export interface Target {
  namespace?: string;
  repo?: string;
}

// Runs one tool and writes its audit line. A PolicyRefusal, or an Artifacts answer that
// names the caller's mistake (400, 404, 409), becomes a tool error the agent can read and
// explain. Anything else is a server error: the SDK answers with a generic error, and the
// log keeps the message, which never holds a credential (artifacts-api.ts, presign.ts).
export async function runTool(
  tool: string,
  target: Target,
  caller: Caller,
  work: () => Promise<unknown>,
) {
  let result: "ok" | "refused" | "error" = "error";
  try {
    const answer = await work();
    result = "ok";
    return { content: [{ type: "text" as const, text: JSON.stringify(answer, null, 2) }] };
  } catch (error) {
    const message = readableError(error);
    if (message === null) {
      console.error(`mcp ${tool}: ${error instanceof Error ? error.message : "error"}`);
      throw error;
    }
    result = "refused";
    return { content: [{ type: "text" as const, text: message }], isError: true };
  } finally {
    logLine({ at: "mcp-tool", tool, ...target, ...caller, result });
  }
}

function readableError(error: unknown): string | null {
  if (error instanceof PolicyRefusal || error instanceof AdminRequestError) return error.message;
  if (error instanceof ArtifactsApiError && [400, 404, 409].includes(error.status)) {
    return `Artifacts: ${error.message}`;
  }
  return null;
}
