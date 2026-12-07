// Tests of the agents' MCP route (server/services/mcp.ts). The tool list and the auth
// refusals are the security boundary, so they are tested here against the real SDK
// handler, in both protocol revisions hoard serves (2025-11-25 and 2026-07-28).

import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { handleListRepos as handleAdminListRepos } from "../server/services/admin.ts";
import { parseAgentNamespaces, type AgentSettings } from "../server/services/agent-policy.ts";
import { handleListRepos as handleGcListRepos } from "../server/services/gc.ts";
import {
  handleMcp,
  MAX_MCP_BODY_BYTES,
  READ_ONLY_TOOLS,
  WRITE_TOOLS,
} from "../server/services/mcp.ts";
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
    test(`is exactly the read and write tools, with their hints (${protocol})`, async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const response = await handleMcp(mcpRequest("tools/list", {}, { protocol }), agentSettings());
      expect(response.status).toBe(200);
      // 2026-07-28 answers are plain JSON, and the SDK logs no warning per request.
      if (protocol === "2026-07-28") {
        expect(response.headers.get("content-type")).toContain("application/json");
      }
      expect(warn).not.toHaveBeenCalled();
      const { tools } = (await rpcResult(response)) as {
        tools: { name: string; annotations?: Record<string, boolean> }[];
      };
      expect(tools.map((tool) => tool.name).sort()).toEqual(
        [...READ_ONLY_TOOLS, ...WRITE_TOOLS].sort(),
      );
      const hints = Object.fromEntries(tools.map((tool) => [tool.name, tool.annotations]));
      for (const name of READ_ONLY_TOOLS) expect(hints[name], name).toEqual({ readOnlyHint: true });
      expect(hints.create_repo).toEqual({ readOnlyHint: false });
      expect(hints.mint_token).toEqual({ readOnlyHint: false });
      expect(hints.fork_repo).toEqual({ readOnlyHint: false });
      expect(hints.revoke_token).toEqual({ readOnlyHint: false, destructiveHint: true });
      expect(hints.copy_from_parent).toEqual({ readOnlyHint: false, idempotentHint: true });
      // Deleting repos, sweeping and restoring stay with ADMIN_TOKEN and GC_TOKEN.
      expect(tools.map((tool) => tool.name).join(" ")).not.toMatch(/delete|sweep|restore/);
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
      ["gc_last_report", { namespace: "other" }],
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
    // The REST list of the namespace's repos: "gone" is not in it, so it is an orphan.
    r2.other = () =>
      Response.json({ result: [{ name: "cheese" }], success: true, errors: [], result_info: {} });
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

describe("gc_last_report", () => {
  test("returns only the asked namespace's lines from the saved report", async () => {
    const r2 = new FakeR2("lfs-bucket");
    r2.bodies.set(
      ".gc/last-run.json",
      JSON.stringify({
        started_at: "2026-12-13T03:00:00.000Z",
        finished_at: "2026-12-13T03:04:00.000Z",
        mode: "report",
        repos: [
          { repo: "team/cheese", result: "marked", candidates: 2 },
          { repo: "secret-ns/hidden", result: "marked", candidates: 9 },
          { repo: "teamx/other", result: "orphan" },
        ],
        unchecked: ["team/flaky", "secret-ns/x"],
      }),
    );
    r2.install();
    const result = await callTool("gc_last_report", { namespace: "team" });
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.text)).toEqual({
      namespace: "team",
      started_at: "2026-12-13T03:00:00.000Z",
      finished_at: "2026-12-13T03:04:00.000Z",
      mode: "report",
      repos: [{ repo: "team/cheese", result: "marked", candidates: 2 }],
      unchecked: ["team/flaky"],
    });
    expect(result.text).not.toContain("secret-ns");
  });

  test("before the first run it says there is no report yet", async () => {
    new FakeR2("lfs-bucket").install();
    const result = await callTool("gc_last_report", { namespace: "team" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("no garbage collection report yet");
  });

  test("a namespace outside AGENT_NAMESPACES is refused before reading R2", async () => {
    const r2 = new FakeR2("lfs-bucket");
    r2.install();
    const result = await callTool("gc_last_report", { namespace: "other" });
    expect(result.isError).toBe(true);
    expect(r2.log).toEqual([]);
  });

  test("the GC run's saved report is what the tool reads", async () => {
    const r2 = new FakeR2("lfs-bucket");
    r2.install();
    const { putJson } = await import("../server/services/presign.ts");
    const { buildRunReport, LAST_REPORT_KEY } = await import("../server/services/gc-run.ts");
    const at = new Date("2026-12-13T03:00:00.000Z");
    await putJson(
      agentSettings().r2,
      LAST_REPORT_KEY,
      buildRunReport(
        {
          mode: "sweep",
          outcomes: [{ repo: "team/brie", result: "orphan" }],
          unchecked: [],
          running: [],
        },
        at,
        at,
      ),
    );
    const result = await callTool("gc_last_report", { namespace: "team" });
    expect(JSON.parse(result.text)).toMatchObject({
      mode: "sweep",
      repos: [{ repo: "team/brie" }],
    });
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

// --- write tools (M4) -------------------------------------------------------------------

const minted = {
  id: "tok1234567890abc",
  plaintext: "art_v1_mintedsecretvalue0123456789?expires=1999999999",
  scope: "write",
  expires_at: "2026-12-07T12:00:00.000Z",
};

interface ArtifactsCall {
  method: string;
  url: string;
  body: Record<string, unknown> | undefined;
}

// A fake Artifacts for the write tools: `answer` sees each call and returns a result, or a
// Response for an error. Every call is recorded.
function stubWriteArtifacts(answer: (call: ArtifactsCall) => unknown): ArtifactsCall[] {
  const calls: ArtifactsCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const text = await request.text();
      const call = {
        method: request.method,
        url: request.url,
        body: text ? (JSON.parse(text) as Record<string, unknown>) : undefined,
      };
      calls.push(call);
      fetchCalls.push(`${call.method} ${call.url}`);
      const result = answer(call);
      if (result instanceof Response) return result;
      return Response.json({ result, success: true, errors: [], messages: [] });
    }),
  );
  return calls;
}

function recentRepos(count: number, hoursAgo = 1) {
  const created = new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  return Array.from({ length: count }, (_, i) => ({
    name: `r${i}`,
    created_at: created,
    updated_at: created,
    last_push_at: null,
    source: null,
    read_only: false,
  }));
}

describe("write tools go through the agent policy", () => {
  const args: Record<(typeof WRITE_TOOLS)[number], Record<string, unknown>> = {
    create_repo: { name: "cheese" },
    mint_token: { repo: "cheese", scope: "read" },
    revoke_token: { repo: "cheese", token_id: "tok1234567890abc" },
    fork_repo: { repo: "cheese", name: "brie" },
    copy_from_parent: { repo: "brie" },
  };

  test("every write tool refuses a namespace outside AGENT_NAMESPACES without any call", async () => {
    stubWriteArtifacts(() => []);
    for (const tool of WRITE_TOOLS) {
      const result = await callTool(tool, { namespace: "other", ...args[tool] });
      expect(result.isError, tool).toBe(true);
      expect(result.text, tool).toContain("not open to agents");
    }
    expect(fetchCalls).toEqual([]);
  });

  test("every write tool refuses the template repo name without any call", async () => {
    stubWriteArtifacts(() => []);
    for (const tool of WRITE_TOOLS) {
      const named = {
        ...args[tool],
        ...("name" in args[tool] ? { name: "template" } : { repo: "template" }),
      };
      const result = await callTool(tool, { namespace: "team", ...named });
      expect(result.isError, tool).toBe(true);
    }
    expect(fetchCalls).toEqual([]);
  });

  test("a token lifetime over 7 days is refused before any call", async () => {
    stubWriteArtifacts(() => []);
    for (const tool of ["create_repo", "mint_token", "fork_repo"] as const) {
      const result = await callTool(tool, { namespace: "team", ...args[tool], ttl: 604_801 });
      expect(result.isError, tool).toBe(true);
      expect(result.text, tool).toContain("604800");
    }
    expect(fetchCalls).toEqual([]);
  });
});

describe("create_repo", () => {
  test("checks the daily cap, then creates and mints a one-day write token", async () => {
    const calls = stubWriteArtifacts((call) => {
      if (call.url.includes("/repos?limit=10")) return recentRepos(9);
      if (call.url.endsWith("/tokens")) return minted;
      return {};
    });
    const result = await callTool("create_repo", { namespace: "team", name: "cheese" });
    expect(result.isError).toBe(false);
    const answer = JSON.parse(result.text) as Record<string, unknown>;
    expect(answer).toMatchObject({
      namespace: "team",
      name: "cheese",
      remote: "https://hoard.example.workers.dev/git/team/cheese.git",
      created_from: "template",
      token: minted.plaintext,
    });
    expect(calls.map((call) => `${call.method} ${call.url.replace(apiBase, "")}`)).toEqual([
      "GET /team/repos?limit=10",
      "GET /team",
      "POST /team/repos/template/fork",
      "POST /team/tokens",
    ]);
    expect(calls.at(-1)?.body).toEqual({ repo: "cheese", scope: "write", ttl: 86_400 });
    // The minted token is in the answer, never in a log line.
    expect(logs.join("\n")).not.toContain(minted.plaintext);
  });

  test("refuses at 10 repos made in the last day, and creates nothing", async () => {
    const calls = stubWriteArtifacts(() => recentRepos(10));
    const result = await callTool("create_repo", { namespace: "team", name: "cheese" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("10 repos created in the last 24 hours");
    expect(calls).toHaveLength(1);
  });

  test("passes on hoard's readable refusals, such as a missing namespace", async () => {
    stubWriteArtifacts((call) => {
      if (call.url === `${apiBase}/team`) {
        return Response.json(
          { result: null, success: false, errors: [{ message: "Namespace not found" }] },
          { status: 404 },
        );
      }
      return [];
    });
    const result = await callTool("create_repo", { namespace: "team", name: "cheese" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("namespace team does not exist");
  });
});

describe("mint_token", () => {
  test("mints with the asked scope and lifetime when the repo has 4 active tokens", async () => {
    const calls = stubWriteArtifacts((call) =>
      call.method === "GET"
        ? Array.from({ length: 4 }, () => ({ id: "t", scope: "read", state: "active" }))
        : { ...minted, scope: "read" },
    );
    const result = await callTool("mint_token", {
      namespace: "team",
      repo: "cheese",
      scope: "read",
      ttl: 3600,
    });
    expect(result.isError).toBe(false);
    expect(calls.at(-1)?.body).toEqual({ repo: "cheese", scope: "read", ttl: 3600 });
  });

  test("refuses at 5 active tokens, and mints nothing", async () => {
    const calls = stubWriteArtifacts(() =>
      Array.from({ length: 5 }, () => ({ id: "t", scope: "read", state: "active" })),
    );
    const result = await callTool("mint_token", {
      namespace: "team",
      repo: "cheese",
      scope: "write",
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("5 active tokens");
    expect(calls.every((call) => call.method === "GET")).toBe(true);
  });
});

describe("revoke_token", () => {
  test("revokes only a token of that repo", async () => {
    const calls = stubWriteArtifacts((call) =>
      call.method === "GET" ? [{ id: "tok1234567890abc", state: "active" }] : {},
    );
    const ok = await callTool("revoke_token", {
      namespace: "team",
      repo: "cheese",
      token_id: "tok1234567890abc",
    });
    expect(ok.isError).toBe(false);
    expect(calls.at(-1)).toMatchObject({
      method: "DELETE",
      url: `${apiBase}/team/tokens/tok1234567890abc`,
    });

    const other = await callTool("revoke_token", {
      namespace: "team",
      repo: "cheese",
      token_id: "tokotherrepo0000",
    });
    expect(other).toEqual({ text: "no token tokotherrepo0000 on team/cheese", isError: true });
  });

  test("refuses a token id that could change the path", async () => {
    stubWriteArtifacts(() => []);
    const result = await callTool("revoke_token", {
      namespace: "team",
      repo: "cheese",
      token_id: "../repos/x",
    });
    expect(result.isError).toBe(true);
    expect(fetchCalls).toEqual([]);
  });
});

describe("fork_repo and copy_from_parent", () => {
  test("fork_repo checks the cap, forks, copies the parent's LFS files and mints", async () => {
    const now = new Date();
    const r2 = new FakeR2("lfs-bucket");
    r2.put(`team/cheese/${"a".repeat(64)}`, 1, now);
    const artifacts: string[] = [];
    r2.other = (request) => {
      artifacts.push(`${request.method} ${request.url.replace(apiBase, "")}`);
      const result = request.url.includes("/repos?limit=10")
        ? recentRepos(3)
        : request.url.endsWith("/tokens")
          ? minted
          : {};
      return Response.json({ result, success: true, errors: [], messages: [] });
    };
    r2.install();

    const result = await callTool("fork_repo", { namespace: "team", repo: "cheese", name: "brie" });
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.text)).toMatchObject({
      name: "brie",
      parent: "cheese",
      objects_copied: 1,
      more_objects_remaining: false,
    });
    expect(artifacts).toEqual([
      "GET /team/repos?limit=10",
      "POST /team/repos/cheese/fork",
      "POST /team/tokens",
    ]);
    expect(r2.objects.has(`team/brie/${"a".repeat(64)}`)).toBe(true);
  });

  test("fork_repo refuses at the daily cap and forks nothing", async () => {
    const calls = stubWriteArtifacts(() => recentRepos(10));
    const result = await callTool("fork_repo", { namespace: "team", repo: "cheese", name: "brie" });
    expect(result.isError).toBe(true);
    expect(calls).toHaveLength(1);
  });

  test("copy_from_parent refuses a start_after that is not an oid", async () => {
    stubWriteArtifacts(() => ({}));
    const result = await callTool("copy_from_parent", {
      namespace: "team",
      repo: "brie",
      start_after: "../x",
    });
    expect(result.isError).toBe(true);
    expect(fetchCalls).toEqual([]);
  });

  test("copy_from_parent on a repo that is not a fork says so", async () => {
    stubWriteArtifacts(() => ({ name: "brie", source: null }));
    const result = await callTool("copy_from_parent", { namespace: "team", repo: "brie" });
    expect(result).toEqual({ text: "team/brie is not a fork of a repo in team", isError: true });
  });
});
