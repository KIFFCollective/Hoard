import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { refsHash, type RepoPrefix } from "../server/services/gc.ts";
import {
  BATCH_SIZE,
  instanceId,
  INSTANCE_EXISTS_CODE,
  planAndStart,
  type GcPlanDeps,
  type GcRepoParams,
} from "../server/services/gc-plan.ts";
import type { GcRepoState } from "../server/services/gc-state.ts";

const NOW = Date.parse("2026-12-06T03:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const live = (repo: string): RepoPrefix => ({ namespace: "team", repo, exists: true });

function row(repo: string, fields: Partial<GcRepoState>): GcRepoState {
  return {
    namespace: "team",
    repo,
    lastMarkedAt: null,
    lastResult: null,
    startedAt: null,
    revisitAt: null,
    uploadDueAt: null,
    refsHash: null,
    failures: 0,
    ...fields,
  };
}

function harness(repos: RepoPrefix[], states: GcRepoState[] = []) {
  const h = {
    batches: [] as { id: string; params: GcRepoParams }[][],
    reports: new Map<string, unknown>(),
    pauses: [] as number[],
  };
  const deps: GcPlanDeps = {
    mode: "report",
    discover: async () => ({ repos, unchecked: ["other/flaky"] }),
    loadStates: async () => states,
    createBatch: async ({ instances }) => {
      h.batches.push(instances);
      return { errors: [] };
    },
    putReport: async (key, value) => {
      h.reports.set(key, value);
    },
    now: () => new Date(NOW),
    sleep: async (ms) => {
      h.pauses.push(ms);
    },
  };
  return Object.assign(h, { deps });
}

describe("planAndStart", () => {
  test("starts one instance per repo, due ones first, and skips running ones", async () => {
    const h = harness(
      [
        live("clean"),
        live("due"),
        live("busy"),
        { namespace: "team", repo: "gone", exists: false },
      ],
      [
        row("clean", { lastMarkedAt: new Date(NOW - DAY).toISOString(), lastResult: "marked" }),
        row("due", { lastMarkedAt: new Date(NOW - 31 * DAY).toISOString(), lastResult: "marked" }),
        row("busy", { lastResult: "running", startedAt: new Date(NOW - 60_000).toISOString() }),
      ],
    );
    const report = await planAndStart(h.deps);
    expect(h.batches.flat().map((i) => [i.params.repo, i.params.orphan])).toEqual([
      ["gone", true],
      ["due", false],
      ["clean", false],
    ]);
    expect(report).toMatchObject({
      run: "2026-12-06",
      repos: 3,
      due: 2,
      started: 3,
      running: ["team/busy"],
      unchecked: ["other/flaky"],
      planned: { team: 3 },
    });
    expect(h.reports.get(".gc/last-run.json")).toEqual(report);
    expect(h.reports.get(".gc/runs/2026-12-06/plan.json")).toEqual(report);
  });

  test("instance IDs are stable per repo and date, and fit Cloudflare's limit", async () => {
    const id = await instanceId("2026-12-06", "n".repeat(63), "r".repeat(100));
    expect(id).toMatch(/^gc-2026-12-06-[0-9a-f]{40}$/);
    expect(await instanceId("2026-12-06", "n".repeat(63), "r".repeat(100))).toBe(id);
    expect(await instanceId("2026-12-13", "n".repeat(63), "r".repeat(100))).not.toBe(id);
  });

  test("batches hold at most 100; existing IDs and failures are counted apart", async () => {
    const repos = Array.from({ length: 250 }, (_, i) => live(`r${String(i).padStart(3, "0")}`));
    const h = harness(repos);
    let call = 0;
    h.deps.createBatch = async ({ instances }) => {
      h.batches.push(instances);
      call++;
      if (call === 2) throw new Error("429");
      return {
        errors:
          call === 1
            ? [
                { index: 0, code: INSTANCE_EXISTS_CODE, message: "exists" },
                { index: 1, code: 1, message: "other" },
              ]
            : [],
      };
    };
    const report = await planAndStart(h.deps);
    expect(h.batches.map((batch) => batch.length)).toEqual([BATCH_SIZE, BATCH_SIZE, 50]);
    expect(h.pauses).toEqual([1000, 1000]);
    expect(report).toMatchObject({ repos: 250, started: 148, already_started: 1 });
    expect(report.failed_to_start).toHaveLength(101);
    expect(report.planned).toEqual({ team: 149 });
  });

  test("the summary is saved before the first batch, so a cut off run is visible", async () => {
    const h = harness([live("a")]);
    let saved: unknown;
    h.deps.createBatch = async () => {
      saved = structuredClone(h.reports.get(".gc/last-run.json"));
      return { errors: [] };
    };
    await planAndStart(h.deps);
    expect(saved).toMatchObject({ run: "2026-12-06", repos: 1, started: 0 });
  });

  test("a namespace named like an inherited property is counted from zero", async () => {
    const h = harness([{ namespace: "constructor", repo: "a", exists: true }]);
    const report = await planAndStart(h.deps);
    expect(report.planned.constructor).toBe(1);
  });

  test("unreadable state makes every repo due", async () => {
    const h = harness([live("a")]);
    h.deps.loadStates = async () => {
      throw new Error("D1 down");
    };
    expect(await planAndStart(h.deps)).toMatchObject({ due: 1, started: 1 });
  });
});

describe("refsHash", () => {
  const oid = "a".repeat(40);
  const advertisement = `001e# service=git-upload-pack\n0000003d${oid} refs/heads/main\n0000`;
  const answer = (body: string, status = 200) => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(body, { status }));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };
  const url = "https://artifacts.test/git/team/cheese.git";

  test("hashes the advertisement, sending the token and no Git-Protocol header", async () => {
    const fetch = answer(advertisement);
    const first = await refsHash(url, "secret");
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(fetch.mock.calls[0]?.[0]).toBe(`${url}/info/refs?service=git-upload-pack`);
    expect(fetch.mock.calls[0]?.[1].headers).toEqual({ authorization: "Bearer secret" });

    answer(advertisement.replace(oid, "b".repeat(40)));
    expect(await refsHash(url, "secret")).not.toBe(first);
  });

  const pkt = (line: string) => (line.length + 4).toString(16).padStart(4, "0") + line;
  const service = `${pkt("# service=git-upload-pack\n")}0000`;

  test.each([
    [
      "a protocol v2 capability list",
      `${service}${pkt("version 2\n")}${pkt("ls-refs=unborn\n")}${pkt("fetch=shallow\n")}0000`,
      200,
    ],
    [
      "an empty repo, which lists no refs",
      `${service}${pkt(`${"0".repeat(40)} capabilities^{}\0symref=HEAD:refs/heads/main\n`)}0000`,
      200,
    ],
    ["an error status", advertisement, 500],
    ["an error page", "<html>nope</html>", 200],
    ["a cut off answer", advertisement.slice(0, -10), 200],
  ])("%s is refused, not hashed", async (_, body, status) => {
    answer(body, status);
    await expect(refsHash(url, "secret")).rejects.toThrow();
  });
});
