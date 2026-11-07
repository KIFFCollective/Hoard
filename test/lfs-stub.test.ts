import { describe, expect, test } from "vite-plus/test";
import { parseBatchRequest, stubBatchResponse } from "../server/services/lfs-stub.ts";

const oid = "a".repeat(64);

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

describe("stubBatchResponse", () => {
  test("uploads get no actions, downloads get a 404 error", () => {
    const upload = stubBatchResponse({ operation: "upload", objects: [{ oid, size: 3 }] });
    expect(upload.objects[0]).toEqual({ oid, size: 3, authenticated: true });

    const download = stubBatchResponse({ operation: "download", objects: [{ oid, size: 3 }] });
    expect(download.objects[0]).toMatchObject({ error: { code: 404 } });
  });
});
