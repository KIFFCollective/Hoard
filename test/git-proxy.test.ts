import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import {
  forwardedRequestHeaders,
  parseGitPath,
  proxyGitRequest,
  serviceForLog,
  upstreamUrl,
} from "../server/services/git-proxy.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("parseGitPath", () => {
  test("accepts the three smart HTTP endpoints", () => {
    expect(parseGitPath("/git/test/cheese.git/info/refs")).toEqual({
      namespace: "test",
      repo: "cheese",
      endpoint: "info/refs",
    });
    expect(parseGitPath("/git/test/cheese.git/git-upload-pack")?.endpoint).toBe("git-upload-pack");
    expect(parseGitPath("/git/test/cheese.git/git-receive-pack")?.endpoint).toBe(
      "git-receive-pack",
    );
  });

  test("refuses other paths", () => {
    expect(parseGitPath("/git/test/cheese.git/objects/info/packs")).toBeNull();
    expect(parseGitPath("/git/test/cheese/info/refs")).toBeNull();
    expect(parseGitPath("/git/../cheese.git/info/refs")).toBeNull();
    expect(parseGitPath("/api/health")).toBeNull();
  });
});

describe("upstreamUrl", () => {
  const accountId = "0123456789abcdef0123456789abcdef";

  test("keeps the path and query and swaps the host", () => {
    const url = new URL("http://localhost:5199/git/t/r.git/info/refs?service=git-upload-pack");
    expect(upstreamUrl(accountId, url)).toBe(
      `https://${accountId}.artifacts.cloudflare.net/git/t/r.git/info/refs?service=git-upload-pack`,
    );
  });

  test("rejects an account ID that could change the host", () => {
    expect(() => upstreamUrl("evil.example.com/x", new URL("http://h/git"))).toThrow();
  });
});

describe("forwardedRequestHeaders", () => {
  test("keeps Git headers and drops the rest", () => {
    const result = forwardedRequestHeaders(
      new Headers({
        Authorization: "Bearer x",
        "Git-Protocol": "version=2",
        "Content-Type": "application/x-git-upload-pack-request",
        Cookie: "a=b",
        Host: "localhost:5199",
      }),
    );
    expect([...result.keys()].sort()).toEqual(["authorization", "content-type", "git-protocol"]);
  });
});

describe("serviceForLog", () => {
  test("keeps the two Git services", () => {
    expect(serviceForLog(new URL("http://h/x?service=git-upload-pack"))).toBe("git-upload-pack");
    expect(serviceForLog(new URL("http://h/x?service=git-receive-pack"))).toBe("git-receive-pack");
  });

  test("never copies other query text", () => {
    expect(serviceForLog(new URL("http://h/x"))).toBeNull();
    expect(serviceForLog(new URL("http://h/x?service=secret-value"))).toBe("other");
    expect(serviceForLog(new URL("http://h/x?token=secret-value"))).toBeNull();
  });
});

describe("proxyGitRequest", () => {
  const accountId = "0123456789abcdef0123456789abcdef";
  const refsUrl = "http://localhost:5199/git/test/cheese.git/info/refs?service=git-upload-pack";

  test("passes a redirect back unchanged instead of following it", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(null, { status: 302, headers: { location: "https://elsewhere.test/" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});

    const response = await proxyGitRequest(new Request(refsUrl), accountId);

    expect(fetchMock).toHaveBeenCalledOnce();
    const init = (fetchMock.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(init.redirect).toBe("manual");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://elsewhere.test/");
  });

  test("logs the service but not the rest of the query string", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("advert", { status: 200 })),
    );
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await proxyGitRequest(new Request(`${refsUrl}&token=secret-value`), accountId);

    const line = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(line.service).toBe("git-upload-pack");
    expect(JSON.stringify(line)).not.toContain("secret-value");
  });
});
