import { describe, expect, test } from "vite-plus/test";
import {
  checksumForOid,
  objectKey,
  presignUrl,
  type R2Settings,
} from "../server/services/presign.ts";

const settings: R2Settings = {
  accountId: "0123456789abcdef0123456789abcdef",
  accessKeyId: "test-access-key",
  secretAccessKey: "test-secret-key",
  bucket: "lfsx-test",
};
const oid = "b".repeat(64);

describe("presignUrl", () => {
  test("signs only the host header, for 15 minutes, on the S3 API domain", async () => {
    const url = new URL(await presignUrl(settings, "PUT", objectKey("test", "cheese", oid)));

    expect(url.host).toBe(`${settings.accountId}.r2.cloudflarestorage.com`);
    expect(url.pathname).toBe(`/lfsx-test/test/cheese/${oid}`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    // The secret never appears in the URL; only the access key ID does, in the credential.
    expect(url.toString()).not.toContain(settings.secretAccessKey);
  });

  test("signs extra headers when asked, such as the upload checksum", async () => {
    const key = objectKey("test", "cheese", oid);
    const url = new URL(
      await presignUrl(settings, "PUT", key, { "x-amz-checksum-sha256": checksumForOid(oid) }),
    );
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host;x-amz-checksum-sha256");
  });

  test("rejects settings that could change the host or path", async () => {
    await expect(
      presignUrl({ ...settings, accountId: "evil.example.com/x" }, "GET", "k"),
    ).rejects.toThrow();
    await expect(presignUrl({ ...settings, bucket: "../other" }, "GET", "k")).rejects.toThrow();
  });
});

describe("checksumForOid", () => {
  test("turns a hex SHA-256 into base64 of the raw bytes", () => {
    // SHA-256 of the empty string, in hex and in base64.
    const emptyHex = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
    expect(checksumForOid(emptyHex)).toBe("47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=");
  });
});
