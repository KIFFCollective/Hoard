import { describe, expect, test } from "vite-plus/test";
import {
  forwardedRequestHeaders,
  parseGitPath,
  upstreamUrl,
} from "../server/services/git-proxy.ts";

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
