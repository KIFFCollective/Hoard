import { describe, expect, test } from "vite-plus/test";
import { redactArtifactsTokens, redactHeaders } from "../server/redact.ts";

describe("redactHeaders", () => {
  test("hides secret headers and keeps the rest", () => {
    const headers = new Headers({
      Authorization: "Bearer secret",
      Cookie: "a=b",
      "Content-Type": "application/vnd.git-lfs+json",
    });
    expect(redactHeaders(headers)).toEqual({
      authorization: "<redacted>",
      cookie: "<redacted>",
      "content-type": "application/vnd.git-lfs+json",
    });
  });
});

describe("redactArtifactsTokens", () => {
  test("hides the token and its expiry suffix", () => {
    const line = "Authorization: Bearer art_v2_x_AbC-123_def?expires=1794112405 sent";
    expect(redactArtifactsTokens(line)).toBe("Authorization: Bearer <redacted> sent");
  });

  test("leaves text without a token alone", () => {
    expect(redactArtifactsTokens("GET /git/ns/repo.git/info/refs")).toBe(
      "GET /git/ns/repo.git/info/refs",
    );
  });
});
