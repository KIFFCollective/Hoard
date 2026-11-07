import { describe, expect, test } from "vite-plus/test";
import {
  buildBatchResponse,
  parseBatchRequest,
  parseLfsPath,
  type ObjectStore,
} from "../server/services/lfs.ts";

const oid = "a".repeat(64);
const other = "b".repeat(64);

describe("parseLfsPath", () => {
  test("reads the namespace and repo for the given endpoint", () => {
    expect(parseLfsPath("/git/test/cheese.git/info/lfs/objects/batch", "objects/batch")).toEqual({
      namespace: "test",
      repo: "cheese",
    });
    expect(parseLfsPath("/git/test/cheese.git/info/lfs/locks/verify", "locks/verify")).toEqual({
      namespace: "test",
      repo: "cheese",
    });
  });

  test("refuses other endpoints and bad names", () => {
    expect(
      parseLfsPath("/git/test/cheese.git/info/lfs/objects/verify", "objects/batch"),
    ).toBeNull();
    expect(parseLfsPath("/git/../cheese.git/info/lfs/objects/batch", "objects/batch")).toBeNull();
    expect(parseLfsPath("/git/t/cheese.git/info/lfs/objects/batch", "objects/batch")).toBeNull();
  });
});

describe("parseBatchRequest", () => {
  test("accepts a valid upload request", () => {
    expect(
      parseBatchRequest({ operation: "upload", objects: [{ oid, size: 3 }], transfers: ["basic"] }),
    ).toEqual({ operation: "upload", objects: [{ oid, size: 3 }] });
  });

  test("rejects bad oids, sizes, operations and oversized batches", () => {
    expect(
      parseBatchRequest({ operation: "upload", objects: [{ oid: "../x", size: 1 }] }),
    ).toBeNull();
    expect(parseBatchRequest({ operation: "upload", objects: [{ oid, size: -1 }] })).toBeNull();
    expect(parseBatchRequest({ operation: "delete", objects: [] })).toBeNull();
    expect(parseBatchRequest(null)).toBeNull();
    const tooMany = Array.from({ length: 1001 }, () => ({ oid, size: 1 }));
    expect(parseBatchRequest({ operation: "upload", objects: tooMany })).toBeNull();
  });
});

// A fake store: `stored` maps oid to stored size.
function fakeStore(stored: Record<string, number>): ObjectStore {
  return {
    sizeOf: async (id) => stored[id] ?? null,
    uploadHref: async (id) => `https://r2.test/PUT/${id}`,
    downloadHref: async (id) => `https://r2.test/GET/${id}`,
  };
}

describe("buildBatchResponse, upload", () => {
  test("a new object gets a PUT href with the checksum header, valid 15 minutes", async () => {
    const response = await buildBatchResponse(
      { operation: "upload", objects: [{ oid, size: 3 }] },
      fakeStore({}),
    );
    expect(response.objects[0]).toEqual({
      oid,
      size: 3,
      authenticated: true,
      actions: {
        upload: {
          href: `https://r2.test/PUT/${oid}`,
          header: { "x-amz-checksum-sha256": "qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqo=" },
          expires_in: 900,
        },
      },
    });
  });

  test("an object already stored with the same size gets no actions (dedupe)", async () => {
    const response = await buildBatchResponse(
      { operation: "upload", objects: [{ oid, size: 3 }] },
      fakeStore({ [oid]: 3 }),
    );
    expect(response.objects[0]).toEqual({ oid, size: 3, authenticated: true });
  });

  test("a stored object with a different size is uploaded again (checksum still enforced)", async () => {
    const response = await buildBatchResponse(
      { operation: "upload", objects: [{ oid, size: 3 }] },
      fakeStore({ [oid]: 2 }),
    );
    expect(response.objects[0]).toHaveProperty("actions.upload");
  });
});

describe("buildBatchResponse, download", () => {
  test("stored objects get a GET href; missing ones a 404; size mismatches a 422", async () => {
    const third = "c".repeat(64);
    const response = await buildBatchResponse(
      {
        operation: "download",
        objects: [
          { oid, size: 3 },
          { oid: other, size: 5 },
          { oid: third, size: 9 },
        ],
      },
      fakeStore({ [oid]: 3, [third]: 8 }),
    );
    expect(response.objects[0]).toEqual({
      oid,
      size: 3,
      authenticated: true,
      actions: { download: { href: `https://r2.test/GET/${oid}`, expires_in: 900 } },
    });
    expect(response.objects[1]).toMatchObject({ error: { code: 404 } });
    expect(response.objects[2]).toMatchObject({ error: { code: 422 } });
  });
});
