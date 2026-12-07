import { describe, expect, test } from "vite-plus/test";
import {
  checkAdminAuth,
  checkAgentAuth,
  constantTimeEqual,
} from "../server/services/admin-auth.ts";

const adminToken = "a".repeat(64);

describe("constantTimeEqual", () => {
  test("equal strings match, different ones do not", async () => {
    expect(await constantTimeEqual("secret", "secret")).toBe(true);
    expect(await constantTimeEqual("secret", "secreT")).toBe(false);
    expect(await constantTimeEqual("secret", "secret-longer")).toBe(false);
    expect(await constantTimeEqual("", "x")).toBe(false);
  });
});

describe("checkAdminAuth", () => {
  test("the right Bearer token is allowed", async () => {
    expect(await checkAdminAuth(`Bearer ${adminToken}`, adminToken)).toBe("allowed");
    expect(await checkAdminAuth(`bearer ${adminToken}`, adminToken)).toBe("allowed");
  });

  test("missing, wrong or non-Bearer credentials are unauthenticated", async () => {
    expect(await checkAdminAuth(null, adminToken)).toBe("unauthenticated");
    expect(await checkAdminAuth("Bearer wrong", adminToken)).toBe("unauthenticated");
    expect(await checkAdminAuth(`Bearer ${adminToken}x`, adminToken)).toBe("unauthenticated");
    expect(await checkAdminAuth("Bearer ", adminToken)).toBe("unauthenticated");
    const basic = `Basic ${btoa(`x:${adminToken}`)}`;
    expect(await checkAdminAuth(basic, adminToken)).toBe("unauthenticated");
  });

  test("a missing or short ADMIN_TOKEN disables the routes, even for a matching header", async () => {
    expect(await checkAdminAuth("Bearer ", "")).toBe("misconfigured");
    expect(await checkAdminAuth("Bearer short", "short")).toBe("misconfigured");
    const almost = "b".repeat(31);
    expect(await checkAdminAuth(`Bearer ${almost}`, almost)).toBe("misconfigured");
  });
});

describe("checkAgentAuth", () => {
  const agentToken = "c".repeat(64);
  const gcToken = "d".repeat(64);
  const others = { adminToken, gcToken };

  test("only AGENT_ADMIN_TOKEN is allowed", async () => {
    expect(await checkAgentAuth(`Bearer ${agentToken}`, agentToken, others)).toBe("allowed");
    expect(await checkAgentAuth(`Bearer ${adminToken}`, agentToken, others)).toBe(
      "unauthenticated",
    );
    expect(await checkAgentAuth(`Bearer ${gcToken}`, agentToken, others)).toBe("unauthenticated");
    expect(await checkAgentAuth(null, agentToken, others)).toBe("unauthenticated");
  });

  test("the agent token does not open the admin routes", async () => {
    expect(await checkAdminAuth(`Bearer ${agentToken}`, adminToken)).toBe("unauthenticated");
  });

  test("an empty or short agent token keeps the route closed", async () => {
    expect(await checkAgentAuth("Bearer ", "", others)).toBe("misconfigured");
    const almost = "e".repeat(31);
    expect(await checkAgentAuth(`Bearer ${almost}`, almost, others)).toBe("misconfigured");
  });

  test("an agent token equal to ADMIN_TOKEN or GC_TOKEN keeps the route closed", async () => {
    expect(await checkAgentAuth(`Bearer ${adminToken}`, adminToken, others)).toBe("misconfigured");
    expect(await checkAgentAuth(`Bearer ${gcToken}`, gcToken, others)).toBe("misconfigured");
  });
});
