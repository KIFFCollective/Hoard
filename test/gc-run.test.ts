import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import type { GcMode, RepoPrefix, SweepReport } from "../server/services/gc.ts";
import {
  MARK_BUDGET_MS,
  EMPTY_MARK_REFUSAL,
  runGc,
  runOneRepo,
  sandboxId,
  type GcRunDeps,
  type GcRunReport,
  type SandboxLike,
} from "../server/services/gc-run.ts";
import type { GcRepoState, GcStateStore, RepoResult } from "../server/services/gc-state.ts";

const oid = (n: number) => n.toString(16).padStart(64, "0");
const encode = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;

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

// Keeps gc_repo_state rows in memory and records every write.
class FakeStateStore implements GcStateStore {
  rows: GcRepoState[] = [];
  writes: { repo: string; write: "started" | RepoResult }[] = [];
  failReads = false;
  failWrites = false;

  async loadAll() {
    if (this.failReads) throw new Error("D1 down");
    return this.rows;
  }
  async markStarted(namespace: string, repo: string) {
    if (this.failWrites) throw new Error("D1 down");
    this.writes.push({ repo: `${namespace}/${repo}`, write: "started" });
  }
  async record(namespace: string, repo: string, outcome: RepoResult) {
    if (this.failWrites) throw new Error("D1 down");
    this.writes.push({ repo: `${namespace}/${repo}`, write: outcome });
  }
  results(): [string, string][] {
    return this.writes.flatMap(({ repo, write }) =>
      write === "started" ? [] : [[repo, write.result] as [string, string]],
    );
  }
}

interface Harness {
  deps: GcRunDeps;
  state: FakeStateStore;
  runs: { argv: string[]; env: Record<string, string> }[];
  swept: { repo: string; referenced: string[]; mode: GcMode; markedAt: Date }[];
  sandboxIds: string[];
  saved: GcRunReport[];
  destroyed: () => number;
  sandboxStarts: () => number;
  clock: { ms: number };
}

// `markResults` answers each sandbox run in order: stdout text, or an exit code.
function harness(
  repos: RepoPrefix[],
  markResults: ({ stdout: string } | { exitCode: number; stderr?: string } | "hang")[],
  mode: GcMode = "report",
): Harness {
  const runs: Harness["runs"] = [];
  const swept: Harness["swept"] = [];
  const saved: GcRunReport[] = [];
  const clock = { ms: Date.parse("2026-12-06T03:00:00Z") };
  const state = new FakeStateStore();
  const sandboxIds: string[] = [];
  let destroyed = 0;
  let starts = 0;
  const sandbox: SandboxLike = {
    run: async (argv, options) => {
      runs.push({ argv, env: options.env });
      const next = markResults.shift() ?? { stdout: "" };
      if (next === "hang") throw new Error("timed out");
      if ("exitCode" in next) {
        return { exitCode: next.exitCode, stdout: encode(""), stderr: encode(next.stderr ?? "") };
      }
      return { exitCode: 0, stdout: encode(next.stdout), stderr: encode("") };
    },
    destroy: async () => {
      destroyed++;
    },
  };
  const deps: GcRunDeps = {
    mode,
    discover: async () => ({ repos, unchecked: [] }),
    mintReadToken: async (namespace, repo) => `token-for-${namespace}-${repo}`,
    remoteUrl: (namespace, repo) => `https://artifacts.test/git/${namespace}/${repo}.git`,
    sweep: async (namespace, repo, referenced, sweepMode, markedAt) => {
      swept.push({
        repo: `${namespace}/${repo}`,
        referenced: [...referenced],
        mode: sweepMode,
        markedAt,
      });
      return emptyReport(namespace, repo, sweepMode);
    },
    getSandbox: async (id) => {
      starts++;
      sandboxIds.push(id);
      return sandbox;
    },
    now: () => new Date(clock.ms),
    saveReport: async (report) => {
      saved.push(report);
    },
    state,
  };
  return {
    deps,
    state,
    runs,
    swept,
    sandboxIds,
    saved,
    destroyed: () => destroyed,
    sandboxStarts: () => starts,
    clock,
  };
}

const live = (repo: string): RepoPrefix => ({ namespace: "team", repo, exists: true });

describe("runGc", () => {
  test("marks a live repo in the sandbox and sweeps with the oids it printed", async () => {
    const h = harness([live("cheese")], [{ stdout: `${oid(1)}\n${oid(2)}\n` }]);
    const summary = await runGc(h.deps);
    expect(h.runs).toHaveLength(1);
    expect(h.runs[0]?.argv).toEqual([
      "/usr/local/bin/gc-mark",
      "https://artifacts.test/git/team/cheese.git",
    ]);
    expect(h.swept).toEqual([
      {
        repo: "team/cheese",
        referenced: [oid(1), oid(2)],
        mode: "report",
        markedAt: new Date(h.clock.ms),
      },
    ]);
    expect(summary.outcomes[0]?.result).toBe("marked");
  });

  test("the token travels only in env, never in the command line or the logs", async () => {
    const h = harness([live("cheese")], [{ stdout: "" }]);
    await runGc(h.deps);
    expect(h.runs[0]?.env).toEqual({ GC_READ_TOKEN: "token-for-team-cheese" });
    expect(JSON.stringify(h.runs[0]?.argv)).not.toContain("token-for");
    const logged = JSON.stringify([
      ...vi.mocked(console.log).mock.calls,
      ...vi.mocked(console.error).mock.calls,
    ]);
    expect(logged).not.toContain("token-for");
  });

  test("a failed mark step is never swept, and its error text hides the token", async () => {
    const h = harness(
      [live("bad"), live("good")],
      [{ exitCode: 128, stderr: "fatal: auth failed for token-for-team-bad" }, { stdout: oid(1) }],
    );
    const summary = await runGc(h.deps);
    expect(summary.outcomes.map((o) => o.result)).toEqual(["failed", "marked"]);
    expect(summary.outcomes[0]?.detail).toContain("128");
    expect(summary.outcomes[0]?.detail).not.toContain("token-for");
    expect(h.swept.map((s) => s.repo)).toEqual(["team/good"]);
  });

  test("a timeout and a garbled answer both leave the repo unswept", async () => {
    const h = harness(
      [live("slow"), live("garbled")],
      ["hang", { stdout: "warning: something odd\n" }],
    );
    const summary = await runGc(h.deps);
    expect(summary.outcomes.map((o) => o.result)).toEqual(["failed", "failed"]);
    expect(h.swept).toEqual([]);
  });

  test("an orphan prefix is swept with no references and needs no container", async () => {
    const h = harness([{ namespace: "team", repo: "gone", exists: false }], []);
    const summary = await runGc(h.deps);
    expect(h.sandboxStarts()).toBe(0);
    expect(h.swept).toMatchObject([{ repo: "team/gone", referenced: [], mode: "report" }]);
    expect(summary.outcomes[0]?.result).toBe("orphan");
  });

  test("a live repo whose mark found no references is never swept", async () => {
    const h = harness([live("cheese"), live("brie")], [{ stdout: "" }, { stdout: "" }], "sweep");
    const summary = await runGc(h.deps);
    expect(h.swept).toEqual([]);
    expect(summary.outcomes.map((o) => o.result)).toEqual(["failed", "failed"]);
    expect(summary.outcomes[0]?.detail).toBe(EMPTY_MARK_REFUSAL);
  });

  test("an empty mark is still reported in report mode, where nothing moves", async () => {
    const h = harness([live("cheese")], [{ stdout: "" }], "report");
    await runGc(h.deps);
    expect(h.swept).toMatchObject([{ repo: "team/cheese", referenced: [], mode: "report" }]);
  });

  test("sweep mode is passed on; report mode logs one line per candidate", async () => {
    const sweepRun = harness(
      [live("cheese")],
      [
        {
          stdout: `${oid(1)}
`,
        },
      ],
      "sweep",
    );
    await runGc(sweepRun.deps);
    expect(sweepRun.swept[0]?.mode).toBe("sweep");

    const reportRun = harness([live("cheese")], [{ stdout: "" }], "report");
    await runGc(reportRun.deps);
    const lines = vi.mocked(console.log).mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes('"at":"gc-candidate"'))).toBe(true);
  });

  test("no new repo starts after the 10 minute budget", async () => {
    const h = harness([live("a"), live("b"), live("c")], [{ stdout: "" }, { stdout: "" }]);
    const original = { ...h.deps };
    h.deps.sweep = async (...args) => {
      h.clock.ms += MARK_BUDGET_MS + 1;
      return original.sweep(...args);
    };
    const summary = await runGc(h.deps);
    expect(summary.outcomes.map((o) => o.result)).toEqual(["marked", "not-reached", "not-reached"]);
  });

  test("each live repo gets a fresh sandbox, destroyed after it; none when unused", async () => {
    const h = harness([live("a"), live("b")], [{ stdout: "" }, { exitCode: 1 }]);
    await runGc(h.deps);
    expect(h.sandboxStarts()).toBe(2);
    expect(h.destroyed()).toBe(2);
    expect(new Set(h.sandboxIds).size).toBe(2);
    expect(h.sandboxIds[0]).toBe(await sandboxId("team/a", new Date(h.clock.ms)));
    expect(h.sandboxIds[0]).toMatch(/^gc-[0-9a-f]{32}$/);

    const idle = harness([], []);
    await runGc(idle.deps);
    expect(idle.sandboxStarts()).toBe(0);
    expect(idle.destroyed()).toBe(0);
  });

  test("the sandbox is destroyed even when discovery succeeds and the sweep throws", async () => {
    const h = harness([live("a")], [{ stdout: "" }]);
    h.deps.sweep = async () => {
      throw new Error("R2 down");
    };
    const summary = await runGc(h.deps);
    expect(summary.outcomes[0]?.result).toBe("failed");
    expect(h.destroyed()).toBe(1);
  });
});

describe("the saved report (M6)", () => {
  test("holds counts per repo and no oids, tokens or error text", async () => {
    const h = harness(
      [live("bad"), live("good"), { namespace: "team", repo: "gone", exists: false }],
      [{ exitCode: 128, stderr: "fatal: auth failed for token-for-team-bad" }, { stdout: oid(1) }],
    );
    await runGc(h.deps);
    expect(h.saved).toHaveLength(1);
    const report = h.saved[0];
    expect(report).toMatchObject({
      started_at: "2026-12-06T03:00:00.000Z",
      mode: "report",
      unchecked: [],
      running: [],
      repos: [
        { repo: "team/bad", result: "failed", due: "new" },
        { repo: "team/gone", result: "orphan", due: "orphan", candidates: 1 },
        { repo: "team/good", result: "marked", candidates: 1, candidate_bytes: 3, moved: 0 },
      ],
    });
    const text = JSON.stringify(report);
    expect(text).not.toContain(oid(9));
    expect(text).not.toContain("token-for");
    expect(text).not.toContain("auth failed");
  });

  test("a failed save is logged and the run still returns its summary", async () => {
    const h = harness([live("cheese")], [{ stdout: "" }]);
    h.deps.saveReport = async () => {
      throw new Error("R2 PUT failed with status 500");
    };
    const summary = await runGc(h.deps);
    expect(summary.outcomes[0]?.result).toBe("marked");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain("report not saved");
  });
});

const DAY = 24 * 60 * 60 * 1000;

function row(repo: string, fields: Partial<GcRepoState> = {}): GcRepoState {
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

describe("per-repo state (step 3)", () => {
  test("due repos run first, then the rest; running ones are skipped", async () => {
    const h = harness([live("clean"), live("due"), live("busy")], []);
    const at = (ms: number) => new Date(h.clock.ms - ms).toISOString();
    h.state.rows = [
      row("clean", { lastMarkedAt: at(DAY), lastResult: "marked" }),
      row("due", { lastMarkedAt: at(31 * DAY), lastResult: "marked" }),
      row("busy", { lastResult: "running", startedAt: at(60_000) }),
    ];
    const summary = await runGc(h.deps);
    expect(summary.outcomes.map((o) => [o.repo, o.due])).toEqual([
      ["team/due", "full-pass"],
      ["team/clean", null],
    ]);
    expect(summary.running).toEqual(["team/busy"]);
  });

  test("when time runs out, the due repos were the ones that got it", async () => {
    const h = harness([live("a-clean"), live("b-due")], [{ stdout: "" }]);
    h.state.rows = [
      row("a-clean", {
        lastMarkedAt: new Date(h.clock.ms - DAY).toISOString(),
        lastResult: "marked",
      }),
    ];
    const original = { ...h.deps };
    h.deps.sweep = async (...args) => {
      h.clock.ms += MARK_BUDGET_MS + 1;
      return original.sweep(...args);
    };
    const summary = await runGc(h.deps);
    expect(summary.outcomes.map((o) => [o.repo, o.result])).toEqual([
      ["team/b-due", "marked"],
      ["team/a-clean", "not-reached"],
    ]);
  });

  test("sweep mode records the mark time and revisit time; report mode does not", async () => {
    const sweepRun = harness([live("cheese")], [{ stdout: oid(1) }], "sweep");
    await runGc(sweepRun.deps);
    expect(sweepRun.state.writes).toEqual([
      { repo: "team/cheese", write: "started" },
      {
        repo: "team/cheese",
        write: { result: "marked", markedAt: new Date(sweepRun.clock.ms), revisitAt: null },
      },
    ]);

    const reportRun = harness([live("cheese")], [{ stdout: oid(1) }], "report");
    await runGc(reportRun.deps);
    expect(reportRun.state.results()).toEqual([["team/cheese", "reported"]]);
  });

  test("a failed repo is recorded as failed", async () => {
    const h = harness([live("bad")], [{ exitCode: 1 }], "sweep");
    await runGc(h.deps);
    expect(h.state.results()).toEqual([["team/bad", "failed"]]);
  });

  test("a state store that cannot be read or written does not stop the run", async () => {
    const h = harness([live("a"), live("b")], [{ stdout: oid(1) }, { stdout: oid(2) }], "sweep");
    h.state.failReads = true;
    h.state.failWrites = true;
    const summary = await runGc(h.deps);
    expect(summary.outcomes.map((o) => [o.result, o.due])).toEqual([
      ["marked", "new"],
      ["marked", "new"],
    ]);
    const errors = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(errors).toContain("state not read");
    expect(errors).toContain("state not saved");
  });

  test("runOneRepo passes the time the mark began to the sweep", async () => {
    const h = harness([], [{ stdout: oid(1) }]);
    const began = h.clock.ms;
    const original = { ...h.deps };
    h.deps.getSandbox = async (id) => {
      h.clock.ms += 5 * 60 * 1000;
      return original.getSandbox(id);
    };
    const outcome = await runOneRepo(h.deps, { ...live("cheese"), due: "new" }, new Date(began));
    expect(outcome.result).toBe("marked");
    expect(h.swept[0]?.markedAt).toEqual(new Date(began));
  });
});
