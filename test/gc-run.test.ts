import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import type { GcMode, SweepReport } from "../server/services/gc.ts";
import type { GcRepoParams } from "../server/services/gc-plan.ts";
import type { GcRepoReport } from "../server/services/gc-report.ts";
import {
  EMPTY_MARK_REFUSAL,
  MARK_STEP,
  runGcRepo,
  sandboxId,
  type GcRunDeps,
  type SandboxLike,
  type StepLike,
} from "../server/services/gc-run.ts";
import type { GcRepoState, GcStateStore, RepoResult } from "../server/services/gc-state.ts";

const oid = (n: number) => n.toString(16).padStart(64, "0");
const encode = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-06T03:00:00Z");

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

function emptyReport(namespace: string, repo: string, mode: GcMode): SweepReport {
  return {
    namespace,
    repo,
    mode,
    grace_seconds: 1209600,
    objects_listed: 0,
    objects_referenced: 0,
    objects_young: 0,
    objects_malformed: 0,
    oldest_young_last_modified: null,
    candidates: [{ oid: oid(9), size: 3, last_modified: "2026-01-01T00:00:00.000Z" }],
    candidate_bytes: 3,
    objects_moved: 0,
    objects_skipped_changed: 0,
    more_candidates_remaining: false,
    failure: null,
  };
}

function row(fields: Partial<GcRepoState> = {}): GcRepoState {
  return {
    namespace: "team",
    repo: "cheese",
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

// A repo marked yesterday in sweep mode, with the refs hash "hash-a": nothing is due.
const clean = () =>
  row({
    lastMarkedAt: new Date(NOW - DAY).toISOString(),
    lastResult: "marked",
    refsHash: "hash-a",
  });

// Keeps one gc_repo_state row in memory and records every write.
class FakeStateStore implements GcStateStore {
  row: GcRepoState | undefined;
  writes: ("started" | RepoResult)[] = [];
  failReads = false;
  failWrites = false;

  async loadAll() {
    return this.row ? [this.row] : [];
  }
  async load() {
    if (this.failReads) throw new Error("D1 down");
    return this.row;
  }
  async markStarted() {
    if (this.failWrites) throw new Error("D1 down");
    this.writes.push("started");
  }
  async record(_namespace: string, _repo: string, outcome: RepoResult) {
    if (this.failWrites) throw new Error("D1 down");
    this.writes.push(outcome);
  }
}

// `marks` answers each sandbox run in order: stdout text, an exit code, or a hang.
type Mark = { stdout: string } | { exitCode: number; stderr?: string } | "hang";

function harness(marks: Mark[] = [], mode: GcMode = "sweep") {
  const state = new FakeStateStore();
  const h = {
    state,
    runs: [] as { argv: string[]; env: Record<string, string> }[],
    swept: [] as { repo: string; referenced: string[]; mode: GcMode; markedAt: Date }[],
    sandboxIds: [] as string[],
    reports: new Map<string, GcRepoReport>(),
    steps: [] as string[],
    stepResults: [] as unknown[],
    destroyed: 0,
    hashCalls: 0,
    clock: { ms: NOW },
  };
  const sandbox: SandboxLike = {
    run: async (argv, options) => {
      h.runs.push({ argv, env: options.env });
      const next = marks.shift() ?? { stdout: oid(1) };
      if (next === "hang") throw new Error("timed out");
      if ("exitCode" in next) {
        return { exitCode: next.exitCode, stdout: encode(""), stderr: encode(next.stderr ?? "") };
      }
      return { exitCode: 0, stdout: encode(next.stdout), stderr: encode("") };
    },
    destroy: async () => {
      h.destroyed++;
    },
  };
  const deps: GcRunDeps = {
    mode,
    repoExists: async () => false,
    mintReadToken: async (namespace, repo) => `token-for-${namespace}-${repo}`,
    refsHash: async () => {
      h.hashCalls++;
      return "hash-a";
    },
    remoteUrl: (namespace, repo) => `https://artifacts.test/git/${namespace}/${repo}.git`,
    sweep: async (namespace, repo, referenced, sweepMode, markedAt) => {
      h.swept.push({
        repo: `${namespace}/${repo}`,
        referenced: [...referenced],
        mode: sweepMode,
        markedAt,
      });
      return emptyReport(namespace, repo, sweepMode);
    },
    getSandbox: async (id) => {
      h.sandboxIds.push(id);
      return sandbox;
    },
    now: () => new Date(h.clock.ms),
    putReport: async (key, value) => {
      h.reports.set(key, value as GcRepoReport);
    },
    state,
  };
  // Runs a step once. `attempts` of the mark step follow its retry limit, as Workflows do.
  const step: StepLike = {
    do: async (name, config, callback) => {
      h.steps.push(name);
      for (let attempt = 0; ; attempt++) {
        try {
          const result = await callback();
          h.stepResults.push(result);
          return result;
        } catch (error) {
          if (attempt >= config.retries.limit) throw error;
          h.clock.ms += 1;
        }
      }
    },
  };
  const run = (params: Partial<GcRepoParams> = {}) =>
    runGcRepo(
      deps,
      { run: "2026-12-06", namespace: "team", repo: "cheese", orphan: false, ...params },
      step,
    );
  return Object.assign(h, { deps, run });
}

const REPORT_KEY = ".gc/runs/2026-12-06/team/cheese.json";

const attempts = (failure: Mark): Mark[] =>
  Array.from({ length: MARK_STEP.retries.limit + 1 }, () => failure);

describe("marking and sweeping", () => {
  test("marks in the sandbox and sweeps with the oids it printed", async () => {
    const h = harness([{ stdout: `${oid(1)}\n${oid(2)}\n` }]);
    expect(await h.run()).toEqual({ result: "marked" });
    expect(h.runs[0]?.argv).toEqual([
      "/usr/local/bin/gc-mark",
      "https://artifacts.test/git/team/cheese.git",
    ]);
    expect(h.swept).toEqual([
      { repo: "team/cheese", referenced: [oid(1), oid(2)], mode: "sweep", markedAt: new Date(NOW) },
    ]);
    expect(h.steps).toEqual(["check refs", "mark and sweep", "save state"]);
    // No oid ever becomes a step result.
    expect(JSON.stringify(h.stepResults)).not.toContain(oid(1));
    expect(h.destroyed).toBe(1);
  });

  test("the token travels only in env, never in the command line or the logs", async () => {
    const h = harness([{ exitCode: 128, stderr: "auth failed for token-for-team-cheese" }]);
    await h.run().catch(() => undefined);
    expect(h.runs[0]?.env).toEqual({ GC_READ_TOKEN: "token-for-team-cheese" });
    expect(JSON.stringify(h.runs[0]?.argv)).not.toContain("token-for");
    const logged = JSON.stringify([
      ...vi.mocked(console.log).mock.calls,
      ...vi.mocked(console.error).mock.calls,
    ]);
    expect(logged).not.toContain("token-for");
  });

  test.each([
    ["a failed mark", { exitCode: 128 }],
    ["a timeout", "hang"],
    ["a garbled answer", { stdout: "warning: something odd\n" }],
  ] as [string, Mark][])(
    "%s is retried, never swept and recorded as failed",
    async (_, failure) => {
      const h = harness(attempts(failure));
      await expect(h.run()).rejects.toThrow();
      expect(h.swept).toEqual([]);
      expect(h.sandboxIds).toHaveLength(3);
      expect(new Set(h.sandboxIds).size).toBe(3);
      expect(h.destroyed).toBe(3);
      expect(h.state.writes.at(-1)).toEqual({ result: "failed" });
      expect(h.reports.get(REPORT_KEY)).toMatchObject({ result: "failed", due: "new" });
    },
  );

  test("a mark that finds no references is never swept in sweep mode", async () => {
    const h = harness(attempts({ stdout: "" }));
    await expect(h.run()).rejects.toThrow(EMPTY_MARK_REFUSAL);
    expect(h.swept).toEqual([]);
  });

  test("an empty mark is still reported in report mode, where nothing moves", async () => {
    const h = harness([{ stdout: "" }], "report");
    await h.run();
    expect(h.swept).toMatchObject([{ referenced: [], mode: "report" }]);
    const lines = vi.mocked(console.log).mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes('"at":"gc-candidate"'))).toBe(true);
  });

  test("the sandbox ID is new per attempt and holds no repo name", async () => {
    const h = harness();
    await h.run();
    expect(h.sandboxIds[0]).toBe(await sandboxId("team/cheese", new Date(NOW)));
    expect(h.sandboxIds[0]).toMatch(/^gc-[0-9a-f]{32}$/);
  });
});

describe("orphans", () => {
  test("a repo Artifacts no longer has is swept with no references and no container", async () => {
    const h = harness();
    expect(await h.run({ orphan: true })).toEqual({ result: "orphan" });
    expect(h.sandboxIds).toEqual([]);
    expect(h.hashCalls).toBe(0);
    expect(h.swept).toMatchObject([{ referenced: [] }]);
  });

  test("a repo created again since the planner looked is marked, not emptied", async () => {
    const h = harness([{ stdout: oid(1) }]);
    h.deps.repoExists = async () => true;
    expect(await h.run({ orphan: true })).toEqual({ result: "marked" });
    expect(h.swept).toMatchObject([{ referenced: [oid(1)] }]);
  });

  test("when Artifacts cannot be asked, nothing is swept", async () => {
    const h = harness();
    h.deps.repoExists = async () => {
      throw new Error("Artifacts answered 500");
    };
    await expect(h.run({ orphan: true })).rejects.toThrow("500");
    expect(h.swept).toEqual([]);
  });
});

describe("the ref check", () => {
  test("an unchanged repo ends without a container and without a state write", async () => {
    const h = harness();
    h.state.row = clean();
    expect(await h.run()).toEqual({ result: "unchanged" });
    expect(h.sandboxIds).toEqual([]);
    expect(h.swept).toEqual([]);
    // last_marked_at stays old, so the 30 day pass still comes due.
    expect(h.state.writes).toEqual([]);
    expect(h.reports.get(REPORT_KEY)).toMatchObject({ result: "unchanged" });
  });

  test.each([
    ["changed refs", async () => "hash-b"],
    [
      "a failed check",
      async () => {
        throw new Error("the ref advertisement answered 500");
      },
    ],
  ])("%s means a mark", async (_, refsHash) => {
    const h = harness();
    h.state.row = clean();
    h.deps.refsHash = refsHash;
    await h.run();
    expect(h.swept).toHaveLength(1);
    expect(h.reports.get(REPORT_KEY)).toMatchObject({ due: "pushed" });
  });

  test("a check that cannot tell marks and stores no hash", async () => {
    const h = harness();
    h.state.row = clean();
    h.deps.refsHash = async () => {
      throw new Error("the answer is not a complete ref advertisement that lists refs");
    };
    await h.run();
    expect(h.swept).toHaveLength(1);
    expect(h.state.writes.at(-1)).toMatchObject({ result: "marked", refsHash: null });
  });

  test("no stored hash never matches a failed check", async () => {
    const h = harness();
    h.state.row = { ...clean(), refsHash: null };
    h.deps.refsHash = async () => {
      throw new Error("down");
    };
    await h.run();
    expect(h.swept).toHaveLength(1);
  });

  test.each([
    ["upload", { uploadDueAt: new Date(NOW - 1).toISOString() }],
    ["revisit", { revisitAt: new Date(NOW - 1).toISOString() }],
    ["full-pass", { lastMarkedAt: new Date(NOW - 30 * DAY).toISOString() }],
    ["failed", { lastResult: "failed" }],
    ["failed", { lastResult: "running", startedAt: new Date(NOW - 2 * DAY).toISOString() }],
  ])("a repo due for %s is marked even with the same refs", async (due, fields) => {
    const h = harness();
    h.state.row = { ...clean(), ...fields };
    await h.run();
    expect(h.swept).toHaveLength(1);
    expect(h.reports.get(REPORT_KEY)).toMatchObject({ due });
  });

  test("the stored hash is the one read before the mark", async () => {
    const h = harness();
    h.state.row = clean();
    const hashes = ["hash-before", "hash-after"];
    h.deps.refsHash = async () => hashes.shift()!;
    await h.run();
    expect(h.state.writes.at(-1)).toMatchObject({ refsHash: "hash-before" });
    expect(hashes).toEqual(["hash-after"]);
  });
});

describe("state and report", () => {
  test("sweep mode records the mark time and hash", async () => {
    const h = harness();
    await h.run();
    expect(h.state.writes).toEqual([
      "started",
      { result: "marked", markedAt: new Date(NOW), revisitAt: null, refsHash: "hash-a" },
    ]);
  });

  test("report mode records no mark time and no hash", async () => {
    const h = harness([], "report");
    await h.run();
    expect(h.state.writes).toEqual(["started", { result: "reported" }]);
  });

  test("a state store that fails does not stop the instance", async () => {
    const h = harness();
    h.state.failReads = true;
    h.state.failWrites = true;
    expect(await h.run()).toEqual({ result: "marked" });
    const errors = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(errors).toContain("state not read");
    expect(errors).toContain("state not saved");
  });

  test("the report holds counts and no oids or tokens; a failed save is only logged", async () => {
    const h = harness();
    await h.run();
    const report = h.reports.get(REPORT_KEY);
    expect(report).toMatchObject({
      repo: "team/cheese",
      result: "marked",
      due: "new",
      candidates: 1,
      candidate_bytes: 3,
      moved: 0,
    });
    expect(JSON.stringify(report)).not.toContain(oid(9));
    expect(JSON.stringify(report)).not.toContain("token-for");

    const failing = harness();
    failing.deps.putReport = async () => {
      throw new Error("R2 PUT failed with status 500");
    };
    expect(await failing.run()).toEqual({ result: "marked" });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain("report not saved");
  });
});
