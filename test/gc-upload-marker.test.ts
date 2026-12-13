// The upload marker (gc-scale.md, step 4). The D1 statement runs on Node's own SQLite with
// the real migrations, behind the few methods of the D1 binding that Drizzle calls.

import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { createDb } from "void/db";
import { uploadDueWriter } from "../server/services/gc-state-d1.ts";
import { markUpload } from "../server/services/gc-state.ts";
import { handleBatch } from "../server/services/lfs.ts";

const migrations = new URL("../db/migrations/", import.meta.url);

function freshDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(migrations).filter((name) => name.endsWith(".sql"))) {
    sqlite.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  const d1 = {
    prepare: (query: string) => ({
      bind: (...values: SQLInputValue[]) => ({
        run: async () => sqlite.prepare(query).run(...values),
      }),
    }),
    withSession: () => d1,
  };
  const write = uploadDueWriter(createDb(d1 as never) as never);
  const rows = () => sqlite.prepare("SELECT * FROM gc_repo_state").all();
  return { sqlite, write, rows };
}

const first = new Date("2026-12-01T00:00:00Z");
const later = new Date("2026-12-05T00:00:00Z");

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("markUpload", () => {
  test("the first upload sets the due time to the upload plus 14 days", async () => {
    const { write, rows } = freshDatabase();
    await markUpload(write, "team", "cheese", first);
    expect(rows()).toEqual([
      expect.objectContaining({
        namespace: "team",
        repo: "cheese",
        upload_due_at: "2026-12-15T00:00:00.000Z",
        last_marked_at: null,
        failures: 0,
      }),
    ]);
  });

  test("later uploads do not move it", async () => {
    const { write, rows } = freshDatabase();
    await markUpload(write, "team", "cheese", first);
    await markUpload(write, "team", "cheese", later);
    expect(rows()).toEqual([
      expect.objectContaining({ upload_due_at: "2026-12-15T00:00:00.000Z" }),
    ]);
  });

  test("fills an empty value and leaves the rest of the row alone", async () => {
    const { sqlite, write, rows } = freshDatabase();
    sqlite.exec(
      "INSERT INTO gc_repo_state (namespace, repo, last_result, failures) VALUES ('team', 'cheese', 'failed', 2)",
    );
    await markUpload(write, "team", "cheese", first);
    expect(rows()).toEqual([
      expect.objectContaining({
        upload_due_at: "2026-12-15T00:00:00.000Z",
        last_result: "failed",
        failures: 2,
      }),
    ]);
  });

  test("a D1 error is logged and ignored", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = async () => {
      throw new Error("D1 is down");
    };
    await expect(markUpload(broken, "team", "cheese", first)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledOnce();
  });
});

describe("handleBatch upload hook", () => {
  const oid = "a".repeat(64);
  const settings = {
    accountId: "0123456789abcdef0123456789abcdef",
    r2: {
      accountId: "0123456789abcdef0123456789abcdef",
      accessKeyId: "test-key",
      secretAccessKey: "test-secret",
      bucket: "test-bucket",
    },
  };

  // Artifacts allows every call; R2's HEAD answers with `head`.
  function stubNetwork(head: () => Response) {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      return request.method === "HEAD" ? head() : new Response(null, { status: 200 });
    });
  }

  const missing = () => new Response(null, { status: 404 });
  const storedNow = () =>
    new Response(null, {
      headers: { "content-length": "3", "last-modified": new Date().toUTCString() },
    });

  function batch(operation: "upload" | "download") {
    return new Request("http://h/git/team/cheese.git/info/lfs/objects/batch", {
      method: "POST",
      headers: { authorization: "Bearer test-token" },
      body: JSON.stringify({ operation, objects: [{ oid, size: 3 }] }),
    });
  }

  test("runs when an upload URL is handed out", async () => {
    stubNetwork(missing);
    const onUpload = vi.fn();
    const response = await handleBatch(batch("upload"), settings, onUpload);
    expect(response.status).toBe(200);
    expect(onUpload).toHaveBeenCalledExactlyOnceWith({ namespace: "team", repo: "cheese" });
  });

  test("does not run for a download or an object that is already stored", async () => {
    stubNetwork(storedNow);
    const onUpload = vi.fn();
    expect((await handleBatch(batch("download"), settings, onUpload)).status).toBe(200);
    expect((await handleBatch(batch("upload"), settings, onUpload)).status).toBe(200);
    expect(onUpload).not.toHaveBeenCalled();
  });

  test("a hook that throws does not fail the batch", async () => {
    stubNetwork(missing);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await handleBatch(batch("upload"), settings, () => {
      throw new Error("no execution context");
    });
    expect(response.status).toBe(200);
    expect(log).toHaveBeenCalledWith("gc-upload-marker failed for team/cheese:", expect.any(Error));
  });
});
