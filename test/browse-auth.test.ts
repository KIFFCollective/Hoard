import { describe, expect, test } from "vite-plus/test";
import {
  basicToBearer,
  browseDeniedResponse,
  checkBrowseAuth,
} from "../server/services/browse-auth.ts";

const adminToken = "a".repeat(64);
const basic = (user: string, password: string) => `Basic ${btoa(`${user}:${password}`)}`;

describe("basicToBearer", () => {
  test("takes the password of a Basic header and ignores the user name", () => {
    expect(basicToBearer(basic("anyone", "secret"))).toBe("Bearer secret");
    expect(basicToBearer(basic("", "secret"))).toBe("Bearer secret");
  });

  test("keeps colons that are part of the password", () => {
    expect(basicToBearer(basic("u", "a:b:c"))).toBe("Bearer a:b:c");
  });

  test("passes other schemes and a missing header through", () => {
    expect(basicToBearer("Bearer abc")).toBe("Bearer abc");
    expect(basicToBearer(null)).toBeNull();
  });

  test("a Basic header that is not valid base64, or has no colon, becomes no credential", () => {
    expect(basicToBearer("Basic !!!not-base64!!!")).toBeNull();
    expect(basicToBearer(`Basic ${btoa("no-colon")}`)).toBeNull();
  });
});

describe("checkBrowseAuth", () => {
  test("allows the admin token as a Basic password or as a Bearer token", async () => {
    expect(await checkBrowseAuth(basic("me", adminToken), adminToken)).toBe("allowed");
    expect(await checkBrowseAuth(`Bearer ${adminToken}`, adminToken)).toBe("allowed");
  });

  test("refuses a wrong password and a missing header", async () => {
    expect(await checkBrowseAuth(basic("me", "wrong"), adminToken)).toBe("unauthenticated");
    expect(await checkBrowseAuth(null, adminToken)).toBe("unauthenticated");
  });

  test("a short ADMIN_TOKEN disables the browser for everyone", async () => {
    expect(await checkBrowseAuth(basic("me", "short"), "short")).toBe("misconfigured");
  });
});

describe("browseDeniedResponse", () => {
  test("unauthenticated asks the browser to show its sign-in dialog", () => {
    const response = browseDeniedResponse("unauthenticated");
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toMatch(/^Basic /);
  });

  test("misconfigured is a 503 with no sign-in prompt", () => {
    const response = browseDeniedResponse("misconfigured");
    expect(response.status).toBe(503);
    expect(response.headers.get("www-authenticate")).toBeNull();
  });
});
