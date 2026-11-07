import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import {
  hasExpiredLabel,
  labelledExpiry,
  tokenFromAuthorization,
} from "../server/services/token-expiry.ts";
import { proxyGitRequest } from "../server/services/git-proxy.ts";
import { handleBatch, handleLocksVerify, type LfsSettings } from "../server/services/lfs.ts";

// Fake tokens in the Artifacts shape. Not real credentials.
const NOW = 1_800_000_000;
const past = `art_v2_x_fakefakefake?expires=${NOW - 1}`;
const future = `art_v2_x_fakefakefake?expires=${NOW + 3600}`;
const unlabelled = "art_v2_x_fakefakefake";

const basic = (token: string) => `Basic ${btoa(`x:${token}`)}`;

const accountId = "0123456789abcdef0123456789abcdef";
const settings: LfsSettings = {
  accountId,
  r2: { accountId, accessKeyId: "key", secretAccessKey: "secret", bucket: "bucket" },
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("tokenFromAuthorization", () => {
  test("reads Bearer tokens", () => {
    expect(tokenFromAuthorization(`Bearer ${future}`)).toBe(future);
    expect(tokenFromAuthorization(`bearer ${future}`)).toBe(future);
  });

  test("reads Basic credentials, where the token is the password", () => {
    expect(tokenFromAuthorization(basic(future))).toBe(future);
    // A password may itself contain a colon; only the first one splits.
    expect(tokenFromAuthorization(`Basic ${btoa("x:a:b")}`)).toBe("a:b");
  });

  test("returns null for other shapes", () => {
    expect(tokenFromAuthorization("Bearer")).toBeNull();
    expect(tokenFromAuthorization("Digest abc")).toBeNull();
    expect(tokenFromAuthorization("Basic !!!not-base64!!!")).toBeNull();
    expect(tokenFromAuthorization(`Basic ${btoa("no-colon")}`)).toBeNull();
  });
});

describe("labelledExpiry", () => {
  test("reads the unix time at the end of the token", () => {
    expect(labelledExpiry(future)).toBe(NOW + 3600);
  });

  test("no label, or a label that is not at the end, gives null", () => {
    expect(labelledExpiry(unlabelled)).toBeNull();
    expect(labelledExpiry("art_v2_x_abc?expires=")).toBeNull();
    expect(labelledExpiry("art_v2_x_abc?expires=123&x=1")).toBeNull();
    expect(labelledExpiry("art_v2_x_abc?expires=12a")).toBeNull();
  });
});

describe("hasExpiredLabel", () => {
  test("true only for a past (or exactly current) label, in both header forms", () => {
    expect(hasExpiredLabel(`Bearer ${past}`, NOW)).toBe(true);
    expect(hasExpiredLabel(basic(past), NOW)).toBe(true);
    expect(hasExpiredLabel(`Bearer art_v2_x_abc?expires=${NOW}`, NOW)).toBe(true);
  });

  test("false for no header, no label, a future label or an unknown shape", () => {
    expect(hasExpiredLabel(null, NOW)).toBe(false);
    expect(hasExpiredLabel(`Bearer ${unlabelled}`, NOW)).toBe(false);
    expect(hasExpiredLabel(basic(unlabelled), NOW)).toBe(false);
    expect(hasExpiredLabel(`Bearer ${future}`, NOW)).toBe(false);
    expect(hasExpiredLabel(basic(future), NOW)).toBe(false);
    expect(hasExpiredLabel("Digest abc", NOW)).toBe(false);
  });
});

describe("Git passthrough with an expired label", () => {
  const url = "https://hoard.example/git/test/cheese.git/info/refs?service=git-upload-pack";

  test("answers 401 with WWW-Authenticate, without calling Artifacts", async () => {
    vi.useFakeTimers({ now: NOW * 1000, toFake: ["Date"] });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const authorization of [`Bearer ${past}`, basic(past)]) {
      const response = await proxyGitRequest(
        new Request(url, { headers: { authorization } }),
        accountId,
      );
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe('Basic realm="hoard"');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("a future or missing label is forwarded as before", async () => {
    vi.useFakeTimers({ now: NOW * 1000, toFake: ["Date"] });
    const fetchMock = vi.fn(async () => new Response("advert", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    for (const authorization of [`Bearer ${future}`, basic(unlabelled)]) {
      const response = await proxyGitRequest(
        new Request(url, { headers: { authorization } }),
        accountId,
      );
      expect(response.status).toBe(200);
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("LFS routes with an expired label", () => {
  const base = "https://hoard.example/git/test/cheese.git/info/lfs";
  const batchBody = JSON.stringify({
    operation: "download",
    objects: [{ oid: "a".repeat(64), size: 1 }],
  });

  test("batch answers 401 with LFS-Authenticate, without calling Artifacts", async () => {
    vi.useFakeTimers({ now: NOW * 1000, toFake: ["Date"] });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await handleBatch(
      new Request(`${base}/objects/batch`, {
        method: "POST",
        headers: { authorization: basic(past) },
        body: batchBody,
      }),
      settings,
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("lfs-authenticate")).toBe('Basic realm="hoard"');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("locks/verify answers 401 too", async () => {
    vi.useFakeTimers({ now: NOW * 1000, toFake: ["Date"] });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await handleLocksVerify(
      new Request(`${base}/locks/verify`, {
        method: "POST",
        headers: { authorization: `Bearer ${past}` },
        body: "{}",
      }),
      settings,
    );
    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("a future label still goes to Artifacts, which decides", async () => {
    vi.useFakeTimers({ now: NOW * 1000, toFake: ["Date"] });
    const fetchMock = vi.fn(async () => new Response("", { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await handleBatch(
      new Request(`${base}/objects/batch`, {
        method: "POST",
        headers: { authorization: `Bearer ${future}` },
        body: batchBody,
      }),
      settings,
    );
    expect(response.status).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
