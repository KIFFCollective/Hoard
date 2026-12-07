import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import type { GcMode, RepoPrefix, SweepReport } from "../server/services/gc.ts";
import {
  MARK_BUDGET_MS,
  EMPTY_MARK_REFUSAL,
  runGc,
  type GcRunDeps,
  type GcRunReport,
  type SandboxLike,
} from "../server/services/gc-run.ts";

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

interface Harness {
  deps: GcRunDeps;
  runs: { argv: string[]; env: Record<string, string> }[];
  swept: { repo: string; referenced: string[]; mode: GcMode }[];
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
    sweep: async (namespace, repo, referenced, sweepMode) => {
      swept.push({ repo: `${namespace}/${repo}`, referenced: [...referenced], mode: sweepMode });
      return emptyReport(namespace, repo, sweepMode);
    },
    getSandbox: async () => {
      starts++;
      return sandbox;
    },
    now: () => new Date(clock.ms),
    saveReport: async (report) => {
      saved.push(report);
    },
    shuffle: (items) => items,
  };
  return {
    deps,
    runs,
    swept,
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
      { repo: "team/cheese", referenced: [oid(1), oid(2)], mode: "report" },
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
    expect(h.swept).toEqual([{ repo: "team/gone", referenced: [], mode: "report" }]);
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
    expect(h.swept).toEqual([{ repo: "team/cheese", referenced: [], mode: "report" }]);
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

  test("the sandbox is destroyed after a run, started once, and not at all when unused", async () => {
    const h = harness([live("a"), live("b")], [{ stdout: "" }, { exitCode: 1 }]);
    await runGc(h.deps);
    expect(h.sandboxStarts()).toBe(1);
    expect(h.destroyed()).toBe(1);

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
      repos: [
        { repo: "team/bad", result: "failed" },
        { repo: "team/good", result: "marked", candidates: 1, candidate_bytes: 3, moved: 0 },
        { repo: "team/gone", result: "orphan", candidates: 1 },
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
