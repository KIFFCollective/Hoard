import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import {
  chooseGraceMs,
  discoverRepos,
  handleListObjects,
  handleRestore,
  handleSweep,
  parseOidArray,
  parseOidLines,
  restoreObjects,
  selectCandidates,
  sweepRepo,
  compareByOid,
  MAX_MARK_AGE_MS,
  type GcSettings,
} from "../server/services/gc.ts";
import { GRACE_MS, REFRESH_AGE_MS, trashKey, TRASH_PREFIX } from "../server/services/gc-policy.ts";
import { FakeR2 } from "./fake-r2.ts";

const accountId = "0123456789abcdef0123456789abcdef";
const gcToken = "g".repeat(64);
const settings: GcSettings = {
  gcToken,
  api: { accountId, apiToken: "api-token" },
  r2: { accountId, accessKeyId: "AKID", secretAccessKey: "SECRET", bucket: "lfs-bucket" },
};
const now = new Date("2026-12-06T12:00:00Z");
const oid = (n: number) => n.toString(16).padStart(64, "0");
const key = (n: number) => `team/cheese/${oid(n)}`;
const prefix = "team/cheese/";

let r2: FakeR2;
beforeEach(() => {
  r2 = new FakeR2("lfs-bucket");
  r2.copyTime = now;
  r2.install();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const sweepOptions = { graceMs: GRACE_MS, now: () => now };

describe("policy", () => {
  test("the batch refreshes objects one day before the sweep may delete them", () => {
    expect(GRACE_MS - REFRESH_AGE_MS).toBe(24 * 60 * 60 * 1000);
    expect(TRASH_PREFIX).toBe(".trash/");
    expect(trashKey("team", "cheese", oid(1))).toBe(`.trash/${key(1)}`);
  });

  test("a grace below one day is always refused", () => {
    expect(chooseGraceMs(undefined)).toBe(GRACE_MS);
    expect(chooseGraceMs(60)).toBeNull();
    expect(chooseGraceMs(0)).toBeNull();
    expect(chooseGraceMs(86_399)).toBeNull();
    expect(chooseGraceMs("86400")).toBeNull();
    expect(chooseGraceMs(Number.NaN)).toBeNull();
    expect(chooseGraceMs(86_400)).toBe(86_400_000);
    expect(chooseGraceMs(2 * 86_400)).toBe(2 * 86_400_000);
  });
});

describe("parsing", () => {
  test("parseOidLines reads one oid per line and refuses anything else", () => {
    expect(parseOidLines(`${oid(1)}\n\n${oid(2)}\n`)).toEqual([oid(1), oid(2)]);
    expect(parseOidLines("")).toEqual([]);
    expect(() => parseOidLines(`${oid(1)}\nwarning: something`)).toThrow();
    expect(() => parseOidLines("A".repeat(64))).toThrow();
  });

  test("parseOidArray accepts only an array of oids", () => {
    expect(parseOidArray([oid(1)])).toEqual([oid(1)]);
    expect(parseOidArray([])).toEqual([]);
    expect(parseOidArray(undefined)).toBeNull();
    expect(parseOidArray([oid(1), "../x"])).toBeNull();
    expect(parseOidArray("x")).toBeNull();
  });
});

describe("selectCandidates", () => {
  const entry = (k: string, daysOld: number) => ({
    key: k,
    size: 5,
    lastModified: new Date(now.getTime() - daysOld * 86_400_000),
  });

  test("keeps referenced and young objects, skips odd keys, and picks the rest", () => {
    const result = selectCandidates(
      [
        entry(key(1), 100), // referenced
        entry(key(2), 100), // candidate
        entry(key(3), 13.9), // young
        entry(key(4), 14), // exactly the grace: candidate
        entry(`${prefix}not-an-oid`, 100),
        entry(`${prefix}${oid(5)}/nested`, 100),
      ],
      prefix,
      new Set([oid(1)]),
      GRACE_MS,
      now,
    );
    expect(result.candidates.map((c) => c.oid)).toEqual([oid(2), oid(4)]);
    expect(result).toMatchObject({ referenced: 1, young: 1, malformed: 2 });
  });
});

describe("sweepRepo", () => {
  function seed() {
    r2.put(key(1), 100, now); // referenced, old: kept
    r2.put(key(2), 100, now); // unreferenced, old: candidate
    r2.put(key(3), 1, now); // unreferenced, young (unpushed upload): kept
    r2.put(key(4), 40, now); // unreferenced, old: candidate
  }

  test("a report lists the candidates and changes nothing", async () => {
    seed();
    const report = await sweepRepo(settings.r2, "team", "cheese", new Set([oid(1)]), {
      ...sweepOptions,
      mode: "report",
    });
    expect(report.candidates.map((c) => c.oid)).toEqual([oid(2), oid(4)]);
    expect(report).toMatchObject({
      mode: "report",
      objects_listed: 4,
      objects_referenced: 1,
      objects_young: 1,
      candidate_bytes: 20,
      objects_moved: 0,
    });
    expect(r2.objects.size).toBe(4);
    expect(r2.log.every((line) => line.startsWith("LIST"))).toBe(true);
  });

  test("a sweep copies to .trash/ before it deletes, and keeps the rest", async () => {
    seed();
    const report = await sweepRepo(settings.r2, "team", "cheese", new Set([oid(1)]), {
      ...sweepOptions,
      mode: "sweep",
    });
    expect(report.objects_moved).toBe(2);
    expect([...r2.objects.keys()].sort()).toEqual(
      [key(1), key(3), `.trash/${key(2)}`, `.trash/${key(4)}`].sort(),
    );
    const order = r2.log.filter((line) => !line.startsWith("LIST") && !line.startsWith("HEAD"));
    expect(order).toEqual([
      `PUT .trash/${key(2)}`,
      `DELETE ${key(2)}`,
      `PUT .trash/${key(4)}`,
      `DELETE ${key(4)}`,
    ]);
    // Every move is logged with what moved.
    const logged = vi
      .mocked(console.log)
      .mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>)
      .filter((line) => line.at === "gc-move");
    expect(logged.map((line) => line.oid)).toEqual([oid(2), oid(4)]);
    expect(JSON.stringify(logged)).not.toContain("SECRET");
  });

  test("an object that became young after the listing is left alone", async () => {
    seed();
    // A reupload between the listing and the sweep's HEAD resets LastModified.
    r2.beforeHead = (k) => {
      if (k === key(2)) r2.put(key(2), 0, now);
    };
    const report = await sweepRepo(settings.r2, "team", "cheese", new Set([oid(1)]), {
      ...sweepOptions,
      mode: "sweep",
    });
    expect(report).toMatchObject({ objects_moved: 1, objects_skipped_changed: 1 });
    expect(r2.objects.has(key(2))).toBe(true);
    expect(r2.objects.has(`.trash/${key(2)}`)).toBe(false);
  });

  test("a failed copy leaves the original in place and stops the sweep", async () => {
    seed();
    r2.failWhen = (method, k) => method === "PUT" && k === `.trash/${key(2)}`;
    const report = await sweepRepo(settings.r2, "team", "cheese", new Set([oid(1)]), {
      ...sweepOptions,
      mode: "sweep",
    });
    expect(report.failure).toContain("R2 copy failed");
    expect(report).toMatchObject({ objects_moved: 0, more_candidates_remaining: true });
    expect(r2.objects.has(key(2))).toBe(true);
    expect(r2.objects.has(key(4))).toBe(true);
    expect(r2.log.some((line) => line.startsWith("DELETE"))).toBe(false);
  });

  test("stops at the per-call cap and says to call again", async () => {
    seed();
    const report = await sweepRepo(settings.r2, "team", "cheese", new Set([oid(1)]), {
      ...sweepOptions,
      mode: "sweep",
      maxMoves: 1,
    });
    expect(report).toMatchObject({ objects_moved: 1, more_candidates_remaining: true });
    expect(r2.objects.has(key(4))).toBe(true);
  });

  test("stops moving once the listing is more than an hour old", async () => {
    seed();
    let calls = 0;
    const clock = () => new Date(now.getTime() + (calls++ > 1 ? 2 * 3600_000 : 0));
    const report = await sweepRepo(settings.r2, "team", "cheese", new Set([oid(1)]), {
      graceMs: GRACE_MS,
      now: clock,
      mode: "sweep",
    });
    expect(report.more_candidates_remaining).toBe(true);
    expect(report.objects_moved).toBeLessThan(2);
  });

  test("an empty reference list makes every old object a candidate, never a young one", async () => {
    seed();
    const report = await sweepRepo(settings.r2, "team", "cheese", new Set(), {
      ...sweepOptions,
      mode: "report",
    });
    expect(report.candidates.map((c) => c.oid)).toEqual([oid(1), oid(2), oid(4)]);
  });

  test("an unpushed upload is kept inside the grace and becomes a candidate after it", async () => {
    r2.put(key(7), 3, now);
    const early = await sweepRepo(settings.r2, "team", "cheese", new Set(), {
      ...sweepOptions,
      mode: "report",
    });
    expect(early.candidates).toEqual([]);
    const later = await sweepRepo(settings.r2, "team", "cheese", new Set(), {
      graceMs: GRACE_MS,
      now: () => new Date(now.getTime() + 12 * 86_400_000),
      mode: "report",
    });
    expect(later.candidates.map((c) => c.oid)).toEqual([oid(7)]);
  });

  test("pages through a listing longer than one page", async () => {
    r2.pageSize = 2;
    for (let n = 1; n <= 5; n++) r2.put(key(n), 100, now);
    const report = await sweepRepo(settings.r2, "team", "cheese", new Set(), {
      ...sweepOptions,
      mode: "report",
    });
    expect(report.candidates).toHaveLength(5);
  });
});

describe("restoreObjects", () => {
  test("copies from .trash/ back, reports missing ones, and resets the age", async () => {
    r2.put(`.trash/${key(1)}`, 3, now);
    const result = await restoreObjects(settings.r2, "team", "cheese", [oid(1), oid(2)]);
    expect(result).toEqual({ restored: [oid(1)], missing: [oid(2)] });
    expect(r2.objects.get(key(1))?.lastModified).toEqual(now);
    expect(r2.objects.has(`.trash/${key(1)}`)).toBe(true);
  });
});

// Answers Artifacts' list repos route from a map of namespace to repo names, in pages of
// `pageSize`. A namespace mapped to a status number fails with that status.
function fakeRepoList(
  namespaces: Record<string, string[] | number>,
  pageSize = 200,
): (request: Request) => Response {
  return (request) => {
    const url = new URL(request.url);
    const namespace = url.pathname.split("/").at(-2) ?? "";
    const answer = namespaces[namespace] ?? [];
    if (typeof answer === "number") {
      return Response.json({ success: false, errors: [{ message: "nope" }] }, { status: answer });
    }
    const start = Number(url.searchParams.get("cursor") ?? "0");
    const page = answer.slice(start, start + pageSize).map((name) => ({ name }));
    const full = page.length === pageSize;
    return Response.json({
      success: true,
      result: page,
      result_info: full ? { cursor: String(start + pageSize) } : {},
    });
  };
}

describe("discoverRepos", () => {
  test("finds repos from R2 prefixes and checks them against the REST list", async () => {
    r2.put(key(1), 1, now);
    r2.put(`team/gone/${oid(1)}`, 1, now);
    r2.put(`.trash/team/cheese/${oid(1)}`, 1, now);
    r2.other = fakeRepoList({ team: ["cheese", "never-uploaded"] });
    const { repos, unchecked } = await discoverRepos(settings.r2, settings.api);
    expect(repos).toEqual([
      { namespace: "team", repo: "cheese", exists: true },
      { namespace: "team", repo: "gone", exists: false },
    ]);
    expect(unchecked).toEqual([]);
  });

  test("follows the list's pages before deciding a repo is an orphan", async () => {
    r2.put(`team/r3/${oid(1)}`, 1, now);
    r2.put(`team/r9/${oid(1)}`, 1, now);
    const names = Array.from({ length: 5 }, (_, i) => `r${i}`);
    r2.other = fakeRepoList({ team: names }, 2);
    const { repos } = await discoverRepos(settings.r2, settings.api);
    expect(repos).toEqual([
      { namespace: "team", repo: "r3", exists: true },
      { namespace: "team", repo: "r9", exists: false },
    ]);
  });

  test("a failed list leaves that namespace's repos unchecked, never orphaned", async () => {
    r2.put(key(1), 1, now);
    r2.put(`flaky/one/${oid(1)}`, 1, now);
    r2.put(`flaky/two/${oid(1)}`, 1, now);
    r2.other = fakeRepoList({ team: ["cheese"], flaky: 500 });
    const { repos, unchecked } = await discoverRepos(settings.r2, settings.api);
    expect(repos).toEqual([{ namespace: "team", repo: "cheese", exists: true }]);
    expect(unchecked).toEqual(["flaky/one", "flaky/two"]);
  });

  test("onlyNamespace lists and checks one namespace", async () => {
    r2.put(key(1), 1, now);
    r2.put(`other/x/${oid(1)}`, 1, now);
    r2.other = fakeRepoList({ team: ["cheese"], other: 500 });
    const { repos, unchecked } = await discoverRepos(settings.r2, settings.api, "team");
    expect(repos).toEqual([{ namespace: "team", repo: "cheese", exists: true }]);
    expect(unchecked).toEqual([]);
  });
});

describe("mark age and young objects", () => {
  test("a sweep refuses a reference list made more than 1 hour ago", async () => {
    r2.put(key(1), 20, now);
    const old = new Date(now.getTime() - MAX_MARK_AGE_MS - 1);
    await expect(
      sweepRepo(settings.r2, "team", "cheese", new Set(), {
        ...sweepOptions,
        mode: "sweep",
        markedAt: old,
      }),
    ).rejects.toThrow("more than 1 hour old");
    expect(r2.objects.has(key(1))).toBe(true);

    const fresh = new Date(now.getTime() - MAX_MARK_AGE_MS);
    const report = await sweepRepo(settings.r2, "team", "cheese", new Set(), {
      ...sweepOptions,
      mode: "sweep",
      markedAt: fresh,
    });
    expect(report.objects_moved).toBe(1);
  });

  test("the report names the oldest young unreferenced object", async () => {
    const day = 24 * 60 * 60 * 1000;
    r2.put(key(1), 3, now);
    r2.put(key(2), 5, now);
    r2.put(key(3), 9, now);
    const report = await sweepRepo(settings.r2, "team", "cheese", new Set([oid(3)]), {
      ...sweepOptions,
      mode: "report",
    });
    expect(report.objects_young).toBe(2);
    expect(report.oldest_young_last_modified).toBe(new Date(now.getTime() - 5 * day).toISOString());

    const none = await sweepRepo(settings.r2, "team", "cheese", new Set([oid(1), oid(2), oid(3)]), {
      ...sweepOptions,
      mode: "report",
    });
    expect(none.oldest_young_last_modified).toBeNull();
  });
});

const post = (path: string, body: unknown, token: string | null = gcToken) =>
  new Request(`https://hoard.test${path}`, {
    method: "POST",
    headers: token === null ? {} : { authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });

describe("GC routes", () => {
  test("they need GC_TOKEN, and ADMIN_TOKEN-like or missing tokens get nothing", async () => {
    const wrong = await handleSweep(
      post("/x", { referenced: [] }, "a".repeat(64)),
      settings,
      "team",
      "cheese",
      "report",
    );
    expect(wrong.status).toBe(401);
    const none = await handleSweep(
      post("/x", { referenced: [] }, null),
      settings,
      "team",
      "cheese",
      "sweep",
    );
    expect(none.status).toBe(401);
    expect(r2.log).toEqual([]);
    const disabled = await handleSweep(
      post("/x", { referenced: [] }),
      { ...settings, gcToken: "short" },
      "team",
      "cheese",
      "report",
    );
    expect(disabled.status).toBe(503);
  });

  test("report never moves anything; sweep does; both need an explicit reference list", async () => {
    r2.put(key(1), 100, now);
    r2.put(key(2), 100, now);
    const missingList = await handleSweep(post("/x", {}), settings, "team", "cheese", "sweep");
    expect(missingList.status).toBe(400);
    expect(r2.objects.size).toBe(2);

    const report = await handleSweep(
      post("/x", { referenced: [oid(1)] }),
      settings,
      "team",
      "cheese",
      "report",
    );
    expect(report.status).toBe(200);
    expect(((await report.json()) as { candidates: unknown[] }).candidates).toHaveLength(1);
    expect(r2.objects.size).toBe(2);

    const swept = await handleSweep(
      post("/x", { referenced: [oid(1)] }),
      settings,
      "team",
      "cheese",
      "sweep",
    );
    expect(((await swept.json()) as { objects_moved: number }).objects_moved).toBe(1);
    expect([...r2.objects.keys()].sort()).toEqual([`.trash/${key(2)}`, key(1)]);
  });

  test("a short grace is refused on both routes, even with allow_short_grace", async () => {
    r2.put(key(1), 0.01, now);
    for (const mode of ["report", "sweep"] as const) {
      for (const body of [
        { referenced: [], grace_seconds: 5 },
        { referenced: [], grace_seconds: 5, allow_short_grace: true },
        { referenced: [], grace_seconds: 86_399, allow_short_grace: true },
      ]) {
        const response = await handleSweep(post("/x", body), settings, "team", "cheese", mode);
        expect(response.status).toBe(400);
      }
    }
    expect([...r2.objects.keys()]).toEqual([key(1)]);
    const oneDay = await handleSweep(
      post("/x", { referenced: [], grace_seconds: 86_400, allow_short_grace: true }),
      settings,
      "team",
      "cheese",
      "report",
    );
    expect(oneDay.status).toBe(200);
  });

  test("bad names are refused before R2 is touched", async () => {
    const response = await handleSweep(
      post("/x", { referenced: [] }),
      settings,
      "team",
      "../x",
      "sweep",
    );
    expect(response.status).toBe(400);
    expect(r2.log).toEqual([]);
  });

  test("restore copies objects back from the trash", async () => {
    r2.put(`.trash/${key(1)}`, 5, now);
    const response = await handleRestore(
      post("/x", { oids: [oid(1)] }),
      settings,
      "team",
      "cheese",
    );
    expect(await response.json()).toEqual({
      namespace: "team",
      repo: "cheese",
      restored: [oid(1)],
      missing: [],
    });
    expect(r2.objects.has(key(1))).toBe(true);
    const empty = await handleRestore(post("/x", { oids: [] }), settings, "team", "cheese");
    expect(empty.status).toBe(400);
  });

  test("the object list is a page with sizes and times", async () => {
    r2.put(key(1), 3, now, 42);
    const response = await handleListObjects(
      new Request("https://hoard.test/x", { headers: { authorization: `Bearer ${gcToken}` } }),
      settings,
      "team",
      "cheese",
    );
    expect(await response.json()).toMatchObject({
      objects: [{ oid: oid(1), size: 42, last_modified: "2026-12-03T12:00:00.000Z" }],
      more: false,
    });
  });
});

describe("compareByOid", () => {
  test("orders by OID and returns 0 for equal OIDs", () => {
    expect(compareByOid({ oid: "a" }, { oid: "b" })).toBe(-1);
    expect(compareByOid({ oid: "b" }, { oid: "a" })).toBe(1);
    expect(compareByOid({ oid: "a" }, { oid: "a" })).toBe(0);
  });
});
