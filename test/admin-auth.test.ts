import { describe, expect, test } from "vite-plus/test";
import { checkAdminAuth, constantTimeEqual } from "../server/services/admin-auth.ts";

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
