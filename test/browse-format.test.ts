import { describe, expect, test } from "vite-plus/test";
import {
  branchRef,
  breadcrumbs,
  commitSubject,
  describeFile,
  formatBytes,
  joinPath,
  MAX_PREVIEW_BYTES,
  MB,
  parseLocation,
  patchLines,
  refLabel,
  repoHref,
  shortHash,
  sortEntries,
  tagRef,
} from "../client/format.ts";

describe("text helpers", () => {
  test("shortHash and commitSubject", () => {
    expect(shortHash("0123456789abcdef")).toBe("0123456");
    expect(commitSubject("Fix the bug\n\nLonger explanation")).toBe("Fix the bug");
    expect(commitSubject("")).toBe("");
  });

  test("formatBytes uses B, KB and MB", () => {
    expect(formatBytes(12)).toBe("12 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(3 * MB)).toBe("3.0 MB");
  });

  test("refs keep their full name so a tag cannot stand in for a branch", () => {
    expect(branchRef("main")).toBe("refs/heads/main");
    expect(tagRef("v1")).toBe("refs/tags/v1");
    expect(refLabel("refs/heads/main")).toBe("main");
    expect(refLabel("refs/tags/v1")).toBe("v1 (tag)");
    expect(refLabel("HEAD")).toBe("default branch");
  });
});

describe("paths", () => {
  test("breadcrumbs link each part to its folder", () => {
    expect(breadcrumbs("src/lib/a.ts")).toEqual([
      { name: "src", path: "src" },
      { name: "lib", path: "src/lib" },
      { name: "a.ts", path: "src/lib/a.ts" },
    ]);
    expect(breadcrumbs("")).toEqual([]);
  });

  test("joinPath and sortEntries put folders first", () => {
    expect(joinPath("", "a")).toBe("a");
    expect(joinPath("src", "a")).toBe("src/a");
    const sorted = sortEntries([
      { name: "b.txt", type: "blob" },
      { name: "z", type: "tree" },
      { name: "a.txt", type: "blob" },
    ]);
    expect(sorted.map((entry) => entry.name)).toEqual(["z", "a.txt", "b.txt"]);
  });
});

describe("links", () => {
  test("repoHref leaves defaults out and encodes the rest", () => {
    expect(repoHref("ns", "repo")).toBe("/browse/ns/repo");
    expect(
      repoHref("ns", "repo", { ref: "refs/heads/dev", path: "src/a b.ts", isFile: true }),
    ).toBe("/browse/ns/repo?ref=refs%2Fheads%2Fdev&path=src%2Fa+b.ts&file=1");
    expect(repoHref("ns", "repo", { tab: "commits" })).toBe("/browse/ns/repo?tab=commits");
  });

  test("parseLocation reads what repoHref wrote, and defaults when empty", () => {
    expect(parseLocation(new URLSearchParams(""))).toEqual({
      ref: "HEAD",
      path: "",
      isFile: false,
      tab: "files",
      commit: "",
    });
    const href = repoHref("ns", "repo", { ref: "refs/tags/v1", path: "x/y", isFile: true });
    const query = new URL(href, "https://hoard.test").searchParams;
    expect(parseLocation(query)).toMatchObject({ ref: "refs/tags/v1", path: "x/y", isFile: true });
  });
});

describe("describeFile", () => {
  const text = { isBinary: false, size: 5, file: { contents: "hello" } };

  test("text, binary and too-large each get their own view", () => {
    expect(describeFile(text, null)).toEqual({ kind: "text", text: "hello", size: 5 });
    expect(describeFile({ ...text, isBinary: true }, null)).toEqual({ kind: "binary", size: 5 });
    expect(describeFile(undefined, { status: 413 })).toEqual({
      kind: "too-large",
      limit: MAX_PREVIEW_BYTES,
    });
  });

  test("nothing yet, or another error, shows no file view", () => {
    expect(describeFile(undefined, null)).toBeUndefined();
    expect(describeFile(undefined, { status: 500 })).toBeUndefined();
  });
});

describe("patchLines", () => {
  test("sorts file headers, hunks, additions, removals and context", () => {
    const kinds = patchLines("--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new\n same").map(
      (line) => line.kind,
    );
    expect(kinds).toEqual(["header", "header", "hunk", "removed", "added", "context"]);
  });
});
