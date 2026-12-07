// Tests of the repo-token MCP route, POST /mcp/<namespace>/<repo>
// (server/services/mcp-repo.ts). Who gets in, and that the tools only read and only see
// the one repo in the URL, are the security boundary, so they are tested against the real
// SDK handler with a fake Artifacts and a fake R2.

import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import {
  countLfsUsage,
  handleRepoMcp,
  LFS_USAGE_MAX_PAGES,
  REPO_TOOLS,
  type RepoMcpSettings,
} from "../server/services/mcp-repo.ts";
import { FakeR2 } from "./fake-r2.ts";

const accountId = "0123456789abcdef0123456789abcdef";
const adminToken = "a".repeat(64);
const gcToken = "d".repeat(64);
const agentToken = "c".repeat(64);
const apiToken = "cf-api-token-secret";
// A repo token for team/cheese, with the expiry label Artifacts writes on its tokens.
const repoToken = "art_v1_0123456789abcdef0123456789abcdef?expires=1999999999";
// A real token, but for another repo: Artifacts answers 403 for team/cheese.
const otherRepoToken = "art_v1_ffffffffffffffffffffffffffffffff?expires=1999999999";
const expiredToken = "art_v1_0123456789abcdef0123456789abcdef?expires=1000000000";
const oid = (char: string) => char.repeat(64);

function settings(): RepoMcpSettings {
  return {
    accountId,
    api: { accountId, apiToken },
    r2: { accountId, accessKeyId: "AKID", secretAccessKey: "r2-secret", bucket: "lfs-bucket" },
    ownSecrets: [adminToken, gcToken, agentToken],
  };
}

let logs: string[];
let r2: FakeR2;
// Every request that went to Artifacts, Git endpoint or REST API, as "METHOD url".
let artifactsCalls: string[];

beforeEach(() => {
  logs = [];
  artifactsCalls = [];
  vi.spyOn(console, "log").mockImplementation((line: unknown) => void logs.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line: unknown) => void logs.push(String(line)));
  r2 = new FakeR2("lfs-bucket");
  r2.other = fakeArtifacts;
  r2.install();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Artifacts as hoard sees it: the Git endpoint check (artifacts-access.ts) and the REST
// API for repo details and tokens.
function fakeArtifacts(request: Request): Response {
  const url = new URL(request.url);
  artifactsCalls.push(`${request.method} ${url.pathname}`);
  if (url.hostname.endsWith(".artifacts.cloudflare.net")) {
    const token = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    const basic = request.headers.get("authorization")?.startsWith("Basic ")
      ? atob(request.headers.get("authorization")!.slice(6)).split(":")[1]
      : null;
    const presented = basic ?? token;
    if (presented === otherRepoToken) return new Response("", { status: 403 });
    if (presented === repoToken && url.pathname === "/git/team/cheese.git/info/refs") {
      return new Response("advertisement");
    }
    return new Response("", { status: 401 });
  }
  if (url.pathname.endsWith("/namespaces/team/repos/cheese")) {
    return Response.json({
      result: {
        id: "repo-id",
        name: "cheese",
        description: null,
        default_branch: "main",
        created_at: "2026-11-01T00:00:00.000Z",
        updated_at: "2026-12-01T00:00:00.000Z",
        last_push_at: "2026-12-01T00:00:00.000Z",
        source: "artifacts:team/template",
        read_only: false,
        remote: "https://example.invalid/remote-with-credentials",
      },
      success: true,
      errors: [],
    });
  }
  if (url.pathname.endsWith("/namespaces/team/repos/cheese/tokens")) {
    return Response.json({
      result: [
        tokenInfo("tok-1", "write", "active", "2026-12-07T00:00:00.000Z"),
        tokenInfo("tok-2", "read", "expired", "2026-11-02T00:00:00.000Z"),
        tokenInfo("tok-3", "read", "revoked", "2026-12-20T00:00:00.000Z"),
      ],
      success: true,
      errors: [],
    });
  }
  return new Response("unexpected request", { status: 500 });
}

function tokenInfo(id: string, scope: string, state: string, expires_at: string) {
  return { id, scope, state, created_at: "2026-11-01T00:00:00.000Z", expires_at };
}

type Protocol = "2025-11-25" | "2026-07-28";

interface RequestOptions {
  protocol?: Protocol;
  authorization?: string | null;
  headers?: Record<string, string>;
  method?: string;
}

// One JSON-RPC request to /mcp/<namespace>/<repo>, shaped as each protocol revision needs
// (see test/mcp.test.ts).
function repoRequest(
  method: string,
  params: Record<string, unknown> = {},
  options: RequestOptions = {},
): Request {
  const protocol = options.protocol ?? "2025-11-25";
  const authorization =
    options.authorization === undefined ? `Bearer ${repoToken}` : options.authorization;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": protocol,
    ...options.headers,
  };
  if (authorization !== null) headers.authorization = authorization;
  let body = params;
  if (protocol === "2026-07-28") {
    headers["mcp-method"] = method;
    if (typeof params.name === "string") headers["mcp-name"] = params.name;
    body = {
      ...params,
      _meta: {
        "io.modelcontextprotocol/protocolVersion": protocol,
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    };
  }
  const requestMethod = options.method ?? "POST";
  return new Request("https://hoard.example.workers.dev/mcp/team/cheese", {
    method: requestMethod,
    headers,
    body:
      requestMethod === "POST"
        ? JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: body })
        : null,
  });
}

function send(request: Request, namespace = "team", repo = "cheese"): Promise<Response> {
  return handleRepoMcp(request, settings(), namespace, repo);
}

// Reads a JSON-RPC answer, whether it came as JSON or as a one-message event stream.
async function rpcResult(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  const json = response.headers.get("content-type")?.startsWith("text/event-stream")
    ? (text.split("\n").find((line) => line.startsWith("data: ")) ?? "").slice(6)
    : text;
  const message = JSON.parse(json) as { result?: Record<string, unknown> };
  if (message.result === undefined) throw new Error(`no result: ${json}`);
  return message.result;
}

async function callTool(name: string, protocol: Protocol = "2025-11-25") {
  const response = await send(repoRequest("tools/call", { name, arguments: {} }, { protocol }));
  expect(response.status).toBe(200);
  const result = (await rpcResult(response)) as { content: { text: string }[]; isError?: boolean };
  return { text: result.content[0]?.text ?? "", isError: result.isError === true };
}

describe("who may call /mcp/<namespace>/<repo>", () => {
  test("no token, an unknown shape, or one of hoard's own tokens gets 401 without asking Artifacts", async () => {
    for (const authorization of [
      null,
      "Bearer ",
      "Token abc",
      `Bearer ${adminToken}`,
      `Bearer ${gcToken}`,
      `Bearer ${agentToken}`,
      `Basic ${btoa(`x:${adminToken}`)}`,
    ]) {
      const response = await send(repoRequest("tools/list", {}, { authorization }));
      expect(response.status, String(authorization)).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe('Bearer realm="hoard repo"');
    }
    expect(artifactsCalls).toEqual([]);
  });

  test("a token whose expiry label has passed gets 401 without asking Artifacts", async () => {
    const response = await send(
      repoRequest("tools/list", {}, { authorization: `Bearer ${expiredToken}` }),
    );
    expect(response.status).toBe(401);
    expect(await response.text()).toContain("expired");
    expect(artifactsCalls).toEqual([]);
  });

  test("Artifacts decides the rest: unknown 401, another repo's token 403", async () => {
    const unknown = await send(repoRequest("tools/list", {}, { authorization: "Bearer art_x" }));
    expect(unknown.status).toBe(401);
    const other = await send(
      repoRequest("tools/list", {}, { authorization: `Bearer ${otherRepoToken}` }),
    );
    expect(other.status).toBe(403);
    // One read check per request, against the repo in the URL.
    expect(artifactsCalls).toEqual([
      "GET /git/team/cheese.git/info/refs",
      "GET /git/team/cheese.git/info/refs",
    ]);
  });

  test("the token only opens the repo it is for", async () => {
    const response = await handleRepoMcp(repoRequest("tools/list"), settings(), "team", "brie");
    expect(response.status).toBe(401);
    expect(artifactsCalls).toEqual(["GET /git/team/brie.git/info/refs"]);
  });

  test("a repo token sent as Basic, the way git's credential helpers send it, is accepted", async () => {
    const response = await send(
      repoRequest("tools/list", {}, { authorization: `Basic ${btoa(`x:${repoToken}`)}` }),
    );
    expect(response.status).toBe(200);
  });

  test("browsers, other methods and bad names are refused before any check", async () => {
    const origin = await send(
      repoRequest("tools/list", {}, { headers: { origin: "https://x.example" } }),
    );
    expect(origin.status).toBe(403);
    const get = await send(repoRequest("tools/list", {}, { method: "GET" }));
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
    const badName = await send(repoRequest("tools/list"), "team", "../admin");
    expect(badName.status).toBe(404);
    expect(artifactsCalls).toEqual([]);
  });
});

describe("the tools", () => {
  for (const protocol of ["2025-11-25", "2026-07-28"] as const) {
    test(`tools/list offers exactly the read-only repo tools (${protocol})`, async () => {
      const response = await send(repoRequest("tools/list", {}, { protocol }));
      expect(response.status).toBe(200);
      const result = (await rpcResult(response)) as {
        tools: { name: string; annotations?: { readOnlyHint?: boolean } }[];
      };
      expect(result.tools.map((tool) => tool.name).sort()).toEqual([...REPO_TOOLS].sort());
      for (const tool of result.tools) expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
    });
  }

  test("repo_info returns the repo's details and nothing from the remote URL", async () => {
    const result = await callTool("repo_info", "2026-07-28");
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.text)).toEqual({
      namespace: "team",
      name: "cheese",
      created_at: "2026-11-01T00:00:00.000Z",
      updated_at: "2026-12-01T00:00:00.000Z",
      last_push_at: "2026-12-01T00:00:00.000Z",
      source: "artifacts:team/template",
      read_only: false,
      default_branch: "main",
    });
    expect(result.text).not.toContain("remote");
  });

  test("token_expiry lists active tokens without ids, and the label on the caller's token", async () => {
    const result = await callTool("token_expiry");
    expect(JSON.parse(result.text)).toEqual({
      namespace: "team",
      repo: "cheese",
      your_token_expires_at: new Date(1999999999 * 1000).toISOString(),
      active_tokens: [
        {
          scope: "write",
          created_at: "2026-11-01T00:00:00.000Z",
          expires_at: "2026-12-07T00:00:00.000Z",
        },
      ],
    });
    expect(result.text).not.toContain("tok-");
    expect(result.text).not.toContain(repoToken);
  });

  test("lfs_usage counts only this repo's files", async () => {
    const now = new Date();
    r2.put(`team/cheese/${oid("a")}`, 1, now, 100);
    r2.put(`team/cheese/${oid("b")}`, 1, now, 250);
    r2.put(`team/cheese-2/${oid("c")}`, 1, now, 999);
    r2.put(`team/brie/${oid("d")}`, 1, now, 999);
    const result = await callTool("lfs_usage");
    expect(JSON.parse(result.text)).toEqual({
      namespace: "team",
      repo: "cheese",
      files: 2,
      bytes: 350,
      complete: true,
    });
  });

  test("lfs_usage stops after its page limit and says the count is partial", async () => {
    const now = new Date();
    r2.pageSize = 2;
    for (let i = 0; i < LFS_USAGE_MAX_PAGES * 2 + 3; i++) {
      r2.put(`team/cheese/${i.toString(16).padStart(64, "0")}`, 1, now, 10);
    }
    const usage = await countLfsUsage(settings().r2, "team/cheese/");
    expect(usage).toEqual({
      files: LFS_USAGE_MAX_PAGES * 2,
      bytes: LFS_USAGE_MAX_PAGES * 20,
      complete: false,
    });
    expect(r2.log.filter((line) => line.startsWith("LIST")).length).toBe(LFS_USAGE_MAX_PAGES);
  });

  test("the audit lines name the repo and the tool, never the token", async () => {
    await callTool("repo_info");
    const route = logs.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(route).toContainEqual(
      expect.objectContaining({
        at: "mcp-tool",
        tool: "repo_info",
        namespace: "team",
        repo: "cheese",
        result: "ok",
      }),
    );
    expect(route).toContainEqual(
      expect.objectContaining({ at: "mcp-repo", status: 200, namespace: "team", repo: "cheese" }),
    );
    expect(logs.join("\n")).not.toContain("art_v1_");
  });
});
