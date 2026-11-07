import { describe, expect, test } from "vite-plus/test";
import {
  buildBatchResponse,
  parseBatchPath,
  parseBatchRequest,
} from "../server/services/lfs-stub.ts";

const oid = "a".repeat(64);

describe("parseBatchPath", () => {
  test("reads the namespace and repo", () => {
    expect(parseBatchPath("/git/test/cheese.git/info/lfs/objects/batch")).toEqual({
      namespace: "test",
      repo: "cheese",
    });
  });

  test("refuses other paths and bad names", () => {
    expect(parseBatchPath("/git/test/cheese.git/info/lfs/objects/verify")).toBeNull();
    expect(parseBatchPath("/git/../cheese.git/info/lfs/objects/batch")).toBeNull();
    expect(parseBatchPath("/git/test/cheese/info/lfs/objects/batch")).toBeNull();
  });
});

describe("parseBatchRequest", () => {
  test("accepts a valid upload request", () => {
    expect(
      parseBatchRequest({ operation: "upload", objects: [{ oid, size: 3 }], transfers: ["basic"] }),
    ).toEqual({ operation: "upload", objects: [{ oid, size: 3 }] });
  });

  test("rejects bad oids, sizes and operations", () => {
    expect(
      parseBatchRequest({ operation: "upload", objects: [{ oid: "../x", size: 1 }] }),
    ).toBeNull();
    expect(parseBatchRequest({ operation: "upload", objects: [{ oid, size: -1 }] })).toBeNull();
    expect(parseBatchRequest({ operation: "delete", objects: [] })).toBeNull();
    expect(parseBatchRequest(null)).toBeNull();
  });
});

describe("buildBatchResponse", () => {
  const fakeHref = async (method: string, objectId: string) =>
    `https://r2.test/${method}/${objectId}`;

  test("uploads get a PUT href, downloads get a GET href, both valid 15 minutes", async () => {
    const upload = await buildBatchResponse(
      { operation: "upload", objects: [{ oid, size: 3 }] },
      fakeHref,
    );
    expect(upload).toEqual({
      transfer: "basic",
      hash_algo: "sha256",
      objects: [
        {
          oid,
          size: 3,
          authenticated: true,
          actions: { upload: { href: `https://r2.test/PUT/${oid}`, expires_in: 900 } },
        },
      ],
    });

    const download = await buildBatchResponse(
      { operation: "download", objects: [{ oid, size: 3 }] },
      fakeHref,
    );
    expect(download.objects[0]?.actions).toEqual({
      download: { href: `https://r2.test/GET/${oid}`, expires_in: 900 },
    });
  });
});
