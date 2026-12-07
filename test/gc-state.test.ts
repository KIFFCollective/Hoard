import { describe, expect, test } from "vite-plus/test";
import type { RepoPrefix, SweepReport } from "../server/services/gc.ts";
import { GRACE_MS } from "../server/services/gc-policy.ts";
import {
  FULL_PASS_MS,
  isDue,
  isRunning,
  planRun,
  revisitAt,
  RUNNING_HOLD_MS,
  type GcRepoState,
} from "../server/services/gc-state.ts";

const now = new Date("2026-12-13T03:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const later = (ms: number) => new Date(now.getTime() + ms).toISOString();
const DAY = 24 * 60 * 60 * 1000;

const live = (repo: string): RepoPrefix => ({ namespace: "team", repo, exists: true });

function state(repo: string, fields: Partial<GcRepoState> = {}): GcRepoState {
  return {
    namespace: "team",
    repo,
    lastMarkedAt: ago(7 * DAY),
    lastResult: "marked",
    startedAt: ago(7 * DAY),
    revisitAt: null,
    uploadDueAt: null,
    refsHash: null,
    failures: 0,
    ...fields,
  };
}

describe("isDue", () => {
  test("a repo marked recently with no other signal is not due", () => {
    expect(isDue(state("a"), live("a"), now)).toBeNull();
  });

  test("orphans, new repos and failed ones are due", () => {
    expect(isDue(state("a"), { ...live("a"), exists: false }, now)).toBe("orphan");
    expect(isDue(undefined, live("a"), now)).toBe("new");
    expect(isDue(state("a", { lastMarkedAt: null, lastResult: "reported" }), live("a"), now)).toBe(
      "new",
    );
    expect(isDue(state("a", { lastResult: "failed" }), live("a"), now)).toBe("failed");
  });

  test("an upload or revisit time is due once it has passed, not before", () => {
    expect(isDue(state("a", { uploadDueAt: ago(1) }), live("a"), now)).toBe("upload");
    expect(isDue(state("a", { uploadDueAt: later(1) }), live("a"), now)).toBeNull();
    expect(isDue(state("a", { revisitAt: now.toISOString() }), live("a"), now)).toBe("revisit");
    expect(isDue(state("a", { revisitAt: later(DAY) }), live("a"), now)).toBeNull();
  });

  test("the 30 day full pass catches everything else", () => {
    expect(isDue(state("a", { lastMarkedAt: ago(FULL_PASS_MS) }), live("a"), now)).toBe(
      "full-pass",
    );
    expect(isDue(state("a", { lastMarkedAt: ago(FULL_PASS_MS - 1) }), live("a"), now)).toBeNull();
  });
});

describe("isRunning", () => {
  test("only a running state younger than an hour holds the repo", () => {
    const running = (startedAt: string) => state("a", { lastResult: "running", startedAt });
    expect(isRunning(running(ago(RUNNING_HOLD_MS - 1)), now)).toBe(true);
    expect(isRunning(running(ago(RUNNING_HOLD_MS)), now)).toBe(false);
    expect(isRunning(state("a"), now)).toBe(false);
    expect(isRunning(undefined, now)).toBe(false);
  });
});

describe("planRun", () => {
  test("due repos come first, oldest mark first, then the rest; running ones are skipped", () => {
    const repos = [live("fresh"), live("old"), live("new"), live("busy"), live("stale")];
    const states = [
      state("fresh", { lastMarkedAt: ago(2 * DAY) }),
      state("old", { lastMarkedAt: ago(5 * DAY) }),
      state("busy", { lastResult: "running", startedAt: ago(60_000) }),
      state("stale", { lastMarkedAt: ago(40 * DAY) }),
    ];
    const plan = planRun(repos, states, now, 10);
    expect(plan.due.map((r) => [r.repo, r.due])).toEqual([
      ["new", "new"],
      ["stale", "full-pass"],
    ]);
    expect(plan.notDue.map((r) => r.repo)).toEqual(["old", "fresh"]);
    expect(plan.running).toEqual(["team/busy"]);
    expect(plan.deferred).toEqual([]);
  });

  test("due repos past the cap are deferred", () => {
    const plan = planRun([live("a"), live("b"), live("c")], [], now, 2);
    expect(plan.due.map((r) => r.repo)).toEqual(["a", "b"]);
    expect(plan.deferred.map((r) => r.repo)).toEqual(["c"]);
  });
});

describe("revisitAt", () => {
  const report = (fields: Partial<SweepReport>) =>
    ({
      more_candidates_remaining: false,
      failure: null,
      oldest_young_last_modified: null,
      ...fields,
    }) as SweepReport;

  test("is the oldest young object plus the grace, or null when there is none", () => {
    expect(revisitAt(report({}), now)).toBeNull();
    const young = ago(3 * DAY);
    expect(revisitAt(report({ oldest_young_last_modified: young }), now)?.getTime()).toBe(
      Date.parse(young) + GRACE_MS,
    );
  });

  test("is the mark time when the sweep left candidates behind", () => {
    expect(revisitAt(report({ more_candidates_remaining: true }), now)).toEqual(now);
    expect(revisitAt(report({ failure: "R2 down" }), now)).toEqual(now);
  });
});
