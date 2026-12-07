// Tests of the agents' MCP route (server/services/mcp.ts). The tool list and the auth
// refusals are the security boundary, so they are tested here against the real SDK
// handler, in both protocol revisions hoard serves (2025-11-25 and 2026-07-28).

import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { handleListRepos as handleAdminListRepos } from "../server/services/admin.ts";
import { parseAgentNamespaces, type AgentSettings } from "../server/services/agent-policy.ts";
import { handleListRepos as handleGcListRepos } from "../server/services/gc.ts";
import { handleMcp, MAX_MCP_BODY_BYTES, READ_ONLY_TOOLS } from "../server/services/mcp.ts";
import { FakeR2 } from "./fake-r2.ts";

const accountId = "0123456789abcdef0123456789abcdef";
const agentToken = "c".repeat(64);
const adminToken = "a".repeat(64);
const gcToken = "d".repeat(64);
const apiToken = "cf-api-token-secret";
const r2Secret = "r2-secret-access-key";
const repoToken = "art_v1_0123456789abcdef0123456789abcdef?expires=1999999999";
const apiBase = `https://api.cloudflare.com/client/v4/accounts/${accountId}/artifacts/namespaces`;

function agentSettings(overrides: Partial<AgentSettings> = {}): AgentSettings {
  return {
    agentToken,
    others: { adminToken, gcToken },
    namespaces: parseAgentNamespaces("team,lfsx-test-mcp"),
    api: { accountId, apiToken },
    r2: { accountId, accessKeyId: "AKID", secretAccessKey: r2Secret, bucket: "lfs-bucket" },
    ...overrides,
  };
}

let logs: string[];
let fetchCalls: string[];

beforeEach(() => {
  logs = [];
  fetchCalls = [];
  vi.spyOn(console, "log").mockImplementation((line: unknown) => void logs.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line: unknown) => void logs.push(String(line)));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Answers Artifacts REST calls with `answer(url)`, and records every URL fetched.
function stubArtifacts(answer: (url: string) => unknown): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new Request(input, init).url;
      fetchCalls.push(url);
      return Response.json({ result: answer(url), success: true, errors: [], messages: [] });
    }),
  );
}

type Protocol = "2025-11-25" | "2026-07-28";

// One JSON-RPC request to /mcp, shaped as each protocol revision needs: 2026-07-28 carries
// a per-request `_meta` envelope and an Mcp-Method header (FINDINGS M3).
function mcpRequest(
  method: string,
  params: Record<string, unknown> = {},
  options: { protocol?: Protocol; token?: string | null; headers?: Record<string, string> } = {},
): Request {
  const protocol = options.protocol ?? "2025-11-25";
  const token = options.token === undefined ? agentToken : options.token;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": protocol,
    "x-hoard-agent": "test-agent",
    ...options.headers,
  };
  if (token !== null) headers.authorization = `Bearer ${token}`;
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
  return new Request("https://hoard.example.workers.dev/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: body }),
  });
}

// Reads a JSON-RPC answer, whether it came as JSON or as a one-message event stream (the
// SDK's 2025 path streams; see DECISIONS).
async function rpcResult(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  const json = response.headers.get("content-type")?.startsWith("text/event-stream")
    ? (text.split("\n").find((line) => line.startsWith("data: ")) ?? "").slice(6)
    : text;
  const message = JSON.parse(json) as { result?: Record<string, unknown>; error?: unknown };
  if (message.result === undefined) throw new Error(`no result: ${json}`);
  return message.result;
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
  protocol: Protocol = "2025-11-25",
): Promise<{ text: string; isError: boolean }> {
  const response = await handleMcp(
    mcpRequest("tools/call", { name, arguments: args }, { protocol }),
    agentSettings(),
  );
  expect(response.status).toBe(200);
  const result = (await rpcResult(response)) as {
    content: { text: string }[];
    isError?: boolean;
  };
  return { text: result.content[0]?.text ?? "", isError: result.isError === true };
}

describe("who may call /mcp", () => {
  test("no token, a wrong token, and every other credential get 401", async () => {
    stubArtifacts(() => []);
    for (const token of [null, "x".repeat(64), adminToken, gcToken, repoToken]) {
      const response = await handleMcp(mcpRequest("tools/list", {}, { token }), agentSettings());
      expect(response.status, String(token)).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe('Bearer realm="hoard agents"');
    }
    expect(fetchCalls).toEqual([]);
  });

  test("AGENT_ADMIN_TOKEN opens no admin or garbage collection route", async () => {
    stubArtifacts(() => []);
    const headers = { authorization: `Bearer ${agentToken}` };
    const admin = await handleAdminListRepos(
      new Request("https://hoard.example.workers.dev/admin/repos?namespace=team", { headers }),
      { adminToken, api: { accountId, apiToken }, r2: agentSettings().r2 },
    );
    const gc = await handleGcListRepos(
      new Request("https://hoard.example.workers.dev/gc/repos", { headers }),
      { gcToken, api: { accountId, apiToken }, r2: agentSettings().r2 },
    );
    expect(admin.status).toBe(401);
    expect(gc.status).toBe(401);
    expect(fetchCalls).toEqual([]);
  });

  test("an unset agent token, or one equal to ADMIN_TOKEN, closes the route with 503", async () => {
    for (const settings of [
      agentSettings({ agentToken: "" }),
      agentSettings({ agentToken: adminToken }),
    ]) {
      const response = await handleMcp(
        mcpRequest("tools/list", {}, { token: settings.agentToken }),
        settings,
      );
      expect(response.status).toBe(503);
    }
  });

  test("a browser request (any Origin) gets 403, even with the right token", async () => {
    stubArtifacts(() => []);
    const response = await handleMcp(
      mcpRequest("tools/list", {}, { headers: { origin: "https://evil.example" } }),
      agentSettings(),
    );
    expect(response.status).toBe(403);
    expect(fetchCalls).toEqual([]);
  });

  test("GET and DELETE get 405 with Allow: POST", async () => {
    for (const method of ["GET", "DELETE"]) {
      const response = await handleMcp(
        new Request("https://hoard.example.workers.dev/mcp", {
          method,
          headers: { authorization: `Bearer ${agentToken}` },
        }),
        agentSettings(),
      );
      expect(response.status, method).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
    }
  });

  test("a body over 64 KB gets 413, with or without a Content-Length", async () => {
    const big = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      pad: "x".repeat(MAX_MCP_BODY_BYTES),
    });
    const headers = {
      authorization: `Bearer ${agentToken}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    };
    const declared = await handleMcp(
      new Request("https://hoard.example.workers.dev/mcp", {
        method: "POST",
        headers: { ...headers, "content-length": String(big.length) },
        body: big,
      }),
      agentSettings(),
    );
    const undeclared = await handleMcp(
      new Request("https://hoard.example.workers.dev/mcp", { method: "POST", headers, body: big }),
      agentSettings(),
    );
    expect(declared.status).toBe(413);
    expect(undeclared.status).toBe(413);
  });
});

describe("tools/list", () => {
  for (const protocol of ["2025-11-25", "2026-07-28"] as const) {
    test(`is exactly the read-only tools, each marked read-only (${protocol})`, async () => {
      const response = await handleMcp(mcpRequest("tools/list", {}, { protocol }), agentSettings());
      expect(response.status).toBe(200);
      const { tools } = (await rpcResult(response)) as {
        tools: { name: string; annotations?: { readOnlyHint?: boolean } }[];
      };
      expect(tools.map((tool) => tool.name).sort()).toEqual([...READ_ONLY_TOOLS].sort());
      for (const tool of tools) expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
      const names = tools.map((tool) => tool.name).join(" ");
      expect(names).not.toMatch(/delete|sweep|restore/);
    });
  }
});

describe("tools", () => {
  test("a namespace not in AGENT_NAMESPACES is refused without any Artifacts call", async () => {
    stubArtifacts(() => []);
    for (const [tool, args] of [
      ["list_repos", { namespace: "other" }],
      ["list_tokens", { namespace: "other", repo: "cheese" }],
      ["gc_status", { namespace: "other" }],
    ] as const) {
      const result = await callTool(tool, args);
      expect(result.isError, tool).toBe(true);
      expect(result.text).toContain("not open to agents");
    }
    expect(fetchCalls).toEqual([]);
  });

  for (const protocol of ["2025-11-25", "2026-07-28"] as const) {
    test(`list_repos returns hoard remotes and the cursor (${protocol})`, async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          fetchCalls.push(new Request(input).url);
          return Response.json({
            result: [
              {
                name: "cheese",
                created_at: "2026-12-01T10:00:00.000Z",
                updated_at: "2026-12-01T10:00:00.000Z",
                last_push_at: null,
                source: null,
                read_only: false,
                remote: "https://artifacts.example/cheese.git",
              },
            ],
            success: true,
            errors: [],
            messages: [],
            result_info: { cursor: "eyJ2Ijox", per_page: 1, count: 1 },
          });
        }),
      );
      const result = await callTool("list_repos", { namespace: "team", limit: 1 }, protocol);
      expect(result.isError).toBe(false);
      const page = JSON.parse(result.text) as { repos: { remote: string }[]; next_cursor: string };
      expect(page.repos[0]?.remote).toBe("https://hoard.example.workers.dev/git/team/cheese.git");
      expect(page.next_cursor).toBe("eyJ2Ijox");
      expect(fetchCalls).toEqual([`${apiBase}/team/repos?limit=1`]);
    });
  }

  test("list_repos refuses a page over 100 and a cursor with odd characters", async () => {
    stubArtifacts(() => []);
    expect((await callTool("list_repos", { namespace: "team", limit: 101 })).isError).toBe(true);
    expect((await callTool("list_repos", { namespace: "team", cursor: "a&b" })).isError).toBe(true);
    expect(fetchCalls).toEqual([]);
  });

  test("list_repos on a missing namespace says so", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new Request(input).url;
        if (url === `${apiBase}/team`) {
          return Response.json(
            { result: null, success: false, errors: [{ message: "Namespace not found" }] },
            { status: 404 },
          );
        }
        return Response.json({ result: [], success: true, errors: [], messages: [] });
      }),
    );
    const result = await callTool("list_repos", { namespace: "team" });
    expect(result).toEqual({ text: "namespace team does not exist", isError: true });
  });

  test("list_tokens lists the repo's tokens", async () => {
    stubArtifacts(() => [
      { id: "tok1", scope: "read", state: "active", created_at: "x", expires_at: "y" },
    ]);
    const result = await callTool("list_tokens", { namespace: "team", repo: "cheese" });
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.text)).toMatchObject({
      namespace: "team",
      repo: "cheese",
      tokens: [{ id: "tok1", state: "active" }],
    });
    expect(fetchCalls[0]).toContain(`${apiBase}/team/repos/cheese/tokens?state=all`);
  });

  test("list_tokens refuses a repo name that could change the path", async () => {
    stubArtifacts(() => []);
    const result = await callTool("list_tokens", { namespace: "team", repo: "../other" });
    expect(result.isError).toBe(true);
    expect(fetchCalls).toEqual([]);
  });

  test("gc_status looks only at the asked namespace", async () => {
    const now = new Date();
    const r2 = new FakeR2("lfs-bucket");
    r2.put(`team/cheese/${"a".repeat(64)}`, 1, now);
    r2.put(`team/gone/${"b".repeat(64)}`, 1, now);
    r2.put(`secret-ns/hidden/${"c".repeat(64)}`, 1, now);
    r2.other = (request) =>
      request.url.endsWith("/repos/gone")
        ? Response.json({ result: null, success: false, errors: [] }, { status: 404 })
        : Response.json({ result: { name: "cheese" }, success: true, errors: [] });
    r2.install();

    const result = await callTool("gc_status", { namespace: "team" });
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.text)).toEqual({
      namespace: "team",
      repos: [
        { namespace: "team", repo: "cheese", exists: true },
        { namespace: "team", repo: "gone", exists: false },
      ],
      unchecked: [],
    });
    expect(r2.log.join(" ")).not.toContain("secret-ns");
  });
});

describe("audit lines", () => {
  test("each call logs the tool, target, agent label and token fingerprint, never a secret", async () => {
    stubArtifacts(() => []);
    await callTool("list_tokens", { namespace: "team", repo: "cheese" });
    await callTool("list_repos", { namespace: "other" });

    const toolLines = logs
      .filter((line) => line.includes('"at":"mcp-tool"'))
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(toolLines).toEqual([
      expect.objectContaining({
        tool: "list_tokens",
        namespace: "team",
        repo: "cheese",
        agent: "test-agent",
        auth: expect.stringMatching(/^Bearer #[0-9a-f]{8}$/),
        result: "ok",
      }),
      expect.objectContaining({ tool: "list_repos", namespace: "other", result: "refused" }),
    ]);
    const everything = logs.join("\n");
    for (const secret of [agentToken, adminToken, gcToken, apiToken, r2Secret]) {
      expect(everything).not.toContain(secret);
    }
  });

  test("a label with odd characters is logged as invalid", async () => {
    await handleMcp(
      mcpRequest("tools/list", {}, { headers: { "x-hoard-agent": 'bad"label\n' } }),
      agentSettings(),
    ).catch(() => null);
    const line = logs.find((entry) => entry.includes('"at":"mcp"'));
    expect(line).toContain('"agent":"invalid"');
  });
});
