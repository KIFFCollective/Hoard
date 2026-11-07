import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import {
  accessCheckUrl,
  checkArtifactsAccess,
  decideAccess,
} from "../server/services/artifacts-access.ts";

const accountId = "0123456789abcdef0123456789abcdef";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("decideAccess", () => {
  test("only an exact 200 allows", () => {
    expect(decideAccess(200)).toBe("allowed");
    expect(decideAccess(401)).toBe("unauthenticated");
    for (const status of [201, 204, 301, 302, 403, 404, 429, 500, 503]) {
      expect(decideAccess(status)).toBe("forbidden");
    }
  });
});

describe("accessCheckUrl", () => {
  test("read asks upload-pack, write asks receive-pack", () => {
    const base = `https://${accountId}.artifacts.cloudflare.net/git/test/cheese.git/info/refs`;
    expect(accessCheckUrl(accountId, "test", "cheese", "read")).toBe(
      `${base}?service=git-upload-pack`,
    );
    expect(accessCheckUrl(accountId, "test", "cheese", "write")).toBe(
      `${base}?service=git-receive-pack`,
    );
  });
});

describe("checkArtifactsAccess", () => {
  test("no Authorization header: unauthenticated, without calling Artifacts", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await checkArtifactsAccess(accountId, "test", "cheese", null, "read")).toBe(
      "unauthenticated",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("forwards the caller's Authorization and maps the status", async () => {
    const fetchMock = vi.fn(async () => new Response("advert", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await checkArtifactsAccess(accountId, "test", "cheese", "Bearer t", "write")).toBe(
      "allowed",
    );
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("service=git-receive-pack");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer t");

    fetchMock.mockImplementation(async () => new Response("", { status: 403 }));
    expect(await checkArtifactsAccess(accountId, "test", "cheese", "Bearer t", "write")).toBe(
      "forbidden",
    );
  });

  test("a network error refuses (fail closed)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );
    expect(await checkArtifactsAccess(accountId, "test", "cheese", "Bearer t", "read")).toBe(
      "forbidden",
    );
  });
});
