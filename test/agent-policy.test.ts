import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import {
  AGENT_DEFAULT_TOKEN_TTL,
  AGENT_MAX_TOKEN_TTL,
  agentTokenTtl,
  checkActiveTokenCap,
  checkAgentNamespace,
  checkDailyCreateCap,
  parseAgentNamespaces,
  PolicyRefusal,
  type AgentSettings,
} from "../server/services/agent-policy.ts";

const accountId = "0123456789abcdef0123456789abcdef";
const apiBase = `https://api.cloudflare.com/client/v4/accounts/${accountId}/artifacts/namespaces/team`;

function settings(namespaces = "team"): AgentSettings {
  return {
    agentToken: "c".repeat(64),
    others: { adminToken: "a".repeat(64), gcToken: "d".repeat(64) },
    namespaces: parseAgentNamespaces(namespaces),
    api: { accountId, apiToken: "cf-api-token" },
    r2: { accountId, accessKeyId: "AKID", secretAccessKey: "SECRET", bucket: "lfs-bucket" },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

// Answers every Artifacts call with `result` and records the URLs asked for.
function stubArtifacts(result: unknown): string[] {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      urls.push(new Request(input).url);
      return Response.json({ result, success: true, errors: [], messages: [] });
    }),
  );
  return urls;
}

const now = new Date("2026-12-06T12:00:00.000Z");
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();

function repo(createdAt: string) {
  return { name: "r", created_at: createdAt, updated_at: createdAt, source: null };
}

function token(state: string) {
  return { id: "t", scope: "read", state, created_at: "", expires_at: "" };
}

describe("namespaces", () => {
  test("parseAgentNamespaces trims, drops invalid names, and empty means none", () => {
    expect([...parseAgentNamespaces(" team , lfsx-test-mcp,")]).toEqual(["team", "lfsx-test-mcp"]);
    expect([...parseAgentNamespaces("team,-bad,a/b")]).toEqual(["team"]);
    expect(parseAgentNamespaces("").size).toBe(0);
  });

  test("a namespace not listed is refused", () => {
    expect(() => checkAgentNamespace(settings(), "team")).not.toThrow();
    expect(() => checkAgentNamespace(settings(), "other")).toThrow(PolicyRefusal);
    expect(() => checkAgentNamespace(settings(""), "team")).toThrow(/not open to agents/);
  });
});

describe("token lifetime", () => {
  test("defaults to one day and allows up to seven", () => {
    expect(agentTokenTtl(undefined)).toBe(AGENT_DEFAULT_TOKEN_TTL);
    expect(AGENT_DEFAULT_TOKEN_TTL).toBe(86_400);
    expect(agentTokenTtl(60)).toBe(60);
    expect(agentTokenTtl(AGENT_MAX_TOKEN_TTL)).toBe(604_800);
  });

  test("refuses anything outside 60 seconds to seven days", () => {
    for (const ttl of [59, AGENT_MAX_TOKEN_TTL + 1, 31_536_000, 1.5, Number.NaN]) {
      expect(() => agentTokenTtl(ttl), String(ttl)).toThrow(PolicyRefusal);
    }
  });
});

describe("daily create cap", () => {
  test("asks Artifacts for the 10 newest repos only", async () => {
    const urls = stubArtifacts([]);
    await checkDailyCreateCap(settings(), "team", now);
    expect(urls).toEqual([`${apiBase}/repos?limit=10`]);
  });

  test("allows 9 repos made today", async () => {
    stubArtifacts([...Array.from({ length: 9 }, () => repo(hoursAgo(1))), repo(hoursAgo(25))]);
    await expect(checkDailyCreateCap(settings(), "team", now)).resolves.toBeUndefined();
  });

  test("refuses at 10 repos made in the last 24 hours", async () => {
    stubArtifacts(Array.from({ length: 10 }, (_, i) => repo(hoursAgo(i * 2.3))));
    await expect(checkDailyCreateCap(settings(), "team", now)).rejects.toThrow(
      /10 repos created in the last 24 hours/,
    );
  });

  test("a repo exactly 24 hours old no longer counts", async () => {
    stubArtifacts([...Array.from({ length: 9 }, () => repo(hoursAgo(1))), repo(hoursAgo(24))]);
    await expect(checkDailyCreateCap(settings(), "team", now)).resolves.toBeUndefined();
  });
});

describe("active token cap", () => {
  test("allows 4 active tokens, whatever else the repo has", async () => {
    stubArtifacts([
      ...Array.from({ length: 4 }, () => token("active")),
      token("expired"),
      token("revoked"),
      token("revoked"),
    ]);
    await expect(checkActiveTokenCap(settings(), "team", "cheese")).resolves.toBeUndefined();
  });

  test("refuses at 5 active tokens", async () => {
    const urls = stubArtifacts(Array.from({ length: 5 }, () => token("active")));
    await expect(checkActiveTokenCap(settings(), "team", "cheese")).rejects.toThrow(
      /5 active tokens/,
    );
    expect(urls[0]).toContain("/repos/cheese/tokens?state=all");
  });
});
