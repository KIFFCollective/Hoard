import { describe, expect, test } from "vite-plus/test";
import {
  buildBatchResponse,
  handleBatch,
  isBatchBodyTooLarge,
  MAX_BATCH_BODY_BYTES,
  MAX_OBJECTS_PER_BATCH,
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
  });

  test("accepts 100 objects, the git-lfs default batch size, and refuses 101", () => {
    expect(MAX_OBJECTS_PER_BATCH).toBe(100);
    const full = Array.from({ length: 100 }, () => ({ oid, size: 1 }));
    expect(parseBatchRequest({ operation: "upload", objects: full })?.objects).toHaveLength(100);
    const tooMany = Array.from({ length: 101 }, () => ({ oid, size: 1 }));
    expect(parseBatchRequest({ operation: "upload", objects: tooMany })).toBeNull();
  });
});

describe("batch body size", () => {
  test("isBatchBodyTooLarge checks the declared length", () => {
    expect(isBatchBodyTooLarge(null)).toBe(false);
    expect(isBatchBodyTooLarge("10000")).toBe(false);
    expect(isBatchBodyTooLarge(String(MAX_BATCH_BODY_BYTES))).toBe(false);
    expect(isBatchBodyTooLarge(String(MAX_BATCH_BODY_BYTES + 1))).toBe(true);
  });

  test("a full batch of 100 objects fits well under the limit", () => {
    const objects = Array.from({ length: 100 }, () => ({ oid, size: Number.MAX_SAFE_INTEGER }));
    const body = JSON.stringify({
      operation: "upload",
      transfers: ["basic"],
      ref: { name: "refs/heads/" + "x".repeat(200) },
      objects,
      hash_algo: "sha256",
    });
    expect(body.length * 3).toBeLessThan(MAX_BATCH_BODY_BYTES);
  });

  test("handleBatch answers 413 before reading the body or calling anything", async () => {
    const request = new Request("http://h/git/test/cheese.git/info/lfs/objects/batch", {
      method: "POST",
      headers: { "content-length": String(MAX_BATCH_BODY_BYTES + 1) },
      body: "{}",
    });
    const settings = {
      accountId: "0123456789abcdef0123456789abcdef",
      r2: {} as never,
    };
    const response = await handleBatch(request, settings);
    expect(response.status).toBe(413);
    expect(request.bodyUsed).toBe(false);
  });
});

const now = new Date("2026-12-06T12:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

// A fake store: `stored` maps oid to stored size, and `ages` (in days) to how long ago each
// object was written (default: just now).
function fakeStore(stored: Record<string, number>, ages: Record<string, number> = {}): ObjectStore {
  return {
    statOf: async (id) =>
      stored[id] === undefined ? null : { size: stored[id], lastModified: daysAgo(ages[id] ?? 0) },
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
      now,
    );
    expect(response.objects[0]).toEqual({ oid, size: 3, authenticated: true });
  });

  test("an object 13 days old or older is uploaded again; a younger one is deduped", async () => {
    const answer = async (days: number) =>
      (
        await buildBatchResponse(
          { operation: "upload", objects: [{ oid, size: 3 }] },
          fakeStore({ [oid]: 3 }, { [oid]: days }),
          now,
        )
      ).objects[0];
    expect(await answer(12.99)).not.toHaveProperty("actions");
    expect(await answer(13)).toHaveProperty("actions.upload");
    expect(await answer(400)).toHaveProperty("actions.upload");
  });

  test("a stored object with a different size is uploaded again (checksum still enforced)", async () => {
    const response = await buildBatchResponse(
      { operation: "upload", objects: [{ oid, size: 3 }] },
      fakeStore({ [oid]: 2 }),
      now,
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
      fakeStore({ [oid]: 3, [third]: 8 }, { [oid]: 400 }),
      now,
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
