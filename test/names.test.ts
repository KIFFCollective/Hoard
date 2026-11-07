import { describe, expect, test } from "vite-plus/test";
import { isValidNamespace, isValidOid, isValidRepoName } from "../server/names.ts";

describe("isValidNamespace", () => {
  test("follows the Artifacts rules: letter or digit first, 2 to 63 characters", () => {
    expect(isValidNamespace("test")).toBe(true);
    expect(isValidNamespace("prod-eu_1.a")).toBe(true);
    expect(isValidNamespace("ab")).toBe(true);
    expect(isValidNamespace("a".repeat(63))).toBe(true);

    expect(isValidNamespace("a")).toBe(false);
    expect(isValidNamespace("a".repeat(64))).toBe(false);
    expect(isValidNamespace("-test")).toBe(false);
    expect(isValidNamespace(".test")).toBe(false);
    expect(isValidNamespace("te st")).toBe(false);
    expect(isValidNamespace("te/st")).toBe(false);
  });
});

describe("isValidRepoName", () => {
  test("follows the Artifacts character rules, with our own 100 character cap", () => {
    expect(isValidRepoName("cheese")).toBe(true);
    expect(isValidRepoName("c")).toBe(true);
    expect(isValidRepoName("Cheese_v2.0-final")).toBe(true);
    expect(isValidRepoName("a".repeat(100))).toBe(true);

    expect(isValidRepoName("a".repeat(101))).toBe(false);
    expect(isValidRepoName("..")).toBe(false);
    expect(isValidRepoName("_cheese")).toBe(false);
    expect(isValidRepoName("chee%73e")).toBe(false);
    expect(isValidRepoName("")).toBe(false);
  });
});

describe("isValidOid", () => {
  test("accepts 64 lowercase hex characters only", () => {
    expect(isValidOid("a".repeat(64))).toBe(true);
    expect(isValidOid("A".repeat(64))).toBe(false);
    expect(isValidOid("a".repeat(63))).toBe(false);
  });
});
