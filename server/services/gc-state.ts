// Per-repo garbage collection state (docs/roadmap/gc-scale.md, section 4, step 3): which
// repos are due for a mark, in what order the weekly run takes them, and what it records
// afterwards. The functions here are pure; the D1 store behind `GcStateStore` lives in
// gc-state-d1.ts, so the unit tests run everything with a fake store.
//
// Rules:
//   - Dirty tracking can only skip or delay work, never add deletions. A repo wrongly
//     taken for clean keeps its garbage longer, and the 30 day full pass bounds that.
//   - An orphan prefix is due every run: it needs no container, only an R2 listing.
//   - A repo whose last attempt is still "running" and started under an hour ago is left
//     alone, so two runs never mark the same repo at once.

import { GRACE_MS } from "./gc-policy.ts";
import type { RepoPrefix, SweepReport } from "./gc.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

// A repo is marked again at least this often, whatever the other signals say.
export const FULL_PASS_MS = 30 * DAY_MS;

// A "running" state younger than this means another run is working on the repo.
export const RUNNING_HOLD_MS = 60 * 60 * 1000;

// One row of gc_repo_state. Times are ISO strings, null when never set.
export interface GcRepoState {
  namespace: string;
  repo: string;
  lastMarkedAt: string | null;
  lastResult: string | null;
  startedAt: string | null;
  revisitAt: string | null;
  uploadDueAt: string | null;
  refsHash: string | null;
  failures: number;
}

// Why a repo is due. The order of the checks in isDue is the order of this list.
// "pushed" is decided by the ref check in gc-run.ts, not by isDue.
export type DueReason = "orphan" | "new" | "failed" | "upload" | "revisit" | "full-pass" | "pushed";

// What the run records after one repo. "reported" is a report-mode run: nothing was swept,
// so the mark time is not recorded (last_marked_at means "the last mark that fed a
// sweep"), and the repo stays due until a sweep-mode run marks it.
export type RepoResult =
  // refsHash is the ref advertisement's hash from before the mark, or null when it could
  // not be read. Null replaces an older hash, so a later run cannot match a stale one.
  | {
      result: "marked" | "orphan";
      markedAt: Date;
      revisitAt: Date | null;
      refsHash: string | null;
    }
  | { result: "reported" }
  | { result: "failed" };

// Reads and writes gc_repo_state. Each write is one SQL statement, so the second writer
// (the LFS batch route, step 4) can never lose an update.
export interface GcStateStore {
  loadAll(): Promise<GcRepoState[]>;
  load(namespace: string, repo: string): Promise<GcRepoState | undefined>;
  // Sets last_result to "running" and started_at to `at`.
  markStarted(namespace: string, repo: string, at: Date): Promise<void>;
  record(namespace: string, repo: string, outcome: RepoResult): Promise<void>;
}

// Writes upload_due_at for one repo, keeping the earliest value already there.
export type WriteUploadDue = (namespace: string, repo: string, dueAt: Date) => Promise<void>;

// The upload marker (step 4): the LFS batch route calls this when it hands out an upload
// URL, so the repo is marked again once the grace has passed, even if no push ever follows.
// It never throws: an upload must not fail because of this bookkeeping, and the 30 day full
// pass still finds what a lost marker would have.
export async function markUpload(
  write: WriteUploadDue,
  namespace: string,
  repo: string,
  now: Date,
): Promise<void> {
  try {
    await write(namespace, repo, new Date(now.getTime() + GRACE_MS));
  } catch (error) {
    console.error(`gc-upload-marker failed for ${namespace}/${repo}:`, error);
  }
}

function isPast(iso: string | null, now: Date): boolean {
  return iso !== null && Date.parse(iso) <= now.getTime();
}

// Returns why a repo needs a mark now, or null when nothing changed that could have made
// garbage since its last mark.
export function isDue(
  state: GcRepoState | undefined,
  repo: RepoPrefix,
  now: Date,
): DueReason | null {
  if (!repo.exists) return "orphan";
  if (state === undefined || state.lastMarkedAt === null) return "new";
  // A "running" state that nothing holds any more is an attempt that never finished.
  if (state.lastResult === "failed" || state.lastResult === "running") return "failed";
  if (isPast(state.uploadDueAt, now)) return "upload";
  if (isPast(state.revisitAt, now)) return "revisit";
  if (now.getTime() - Date.parse(state.lastMarkedAt) >= FULL_PASS_MS) return "full-pass";
  return null;
}

// True when another run started this repo under RUNNING_HOLD_MS ago.
export function isRunning(state: GcRepoState | undefined, now: Date): boolean {
  if (state?.lastResult !== "running" || state.startedAt === null) return false;
  return now.getTime() - Date.parse(state.startedAt) < RUNNING_HOLD_MS;
}

export interface PlannedRepo extends RepoPrefix {
  // Null for a repo the state does not call due; its instance still checks its refs.
  due: DueReason | null;
}

export interface RunPlan {
  // Due repos, oldest mark first, at most `cap` of them.
  due: PlannedRepo[];
  // Due repos past the cap; a later run takes them.
  deferred: PlannedRepo[];
  // Repos that are not due, oldest mark first.
  notDue: PlannedRepo[];
  // Repos another run is working on ("namespace/repo").
  running: string[];
}

function stateKey(namespace: string, repo: string): string {
  return `${namespace}/${repo}`;
}

// Orders by last mark, never-marked first, then by name so the plan is the same every time.
function byLastMark(states: Map<string, GcRepoState>) {
  const lastMark = (repo: PlannedRepo) =>
    states.get(stateKey(repo.namespace, repo.repo))?.lastMarkedAt ?? "";
  return (a: PlannedRepo, b: PlannedRepo): number => {
    const byTime = lastMark(a).localeCompare(lastMark(b));
    return byTime !== 0
      ? byTime
      : stateKey(a.namespace, a.repo).localeCompare(stateKey(b.namespace, b.repo));
  };
}

// Splits the discovered repos into due, deferred, not due and running.
export function planRun(
  repos: RepoPrefix[],
  states: GcRepoState[],
  now: Date,
  cap: number,
): RunPlan {
  const byName = new Map(states.map((s) => [stateKey(s.namespace, s.repo), s]));
  const due: PlannedRepo[] = [];
  const notDue: PlannedRepo[] = [];
  const running: string[] = [];
  for (const repo of repos) {
    const state = byName.get(stateKey(repo.namespace, repo.repo));
    if (isRunning(state, now)) {
      running.push(stateKey(repo.namespace, repo.repo));
      continue;
    }
    const reason = isDue(state, repo, now);
    (reason === null ? notDue : due).push({ ...repo, due: reason });
  }
  const order = byLastMark(byName);
  due.sort(order);
  notDue.sort(order);
  return { due: due.slice(0, cap), deferred: due.slice(cap), notDue, running };
}

// When a repo is worth a new mark because of its young unreferenced objects: once the
// oldest of them passes the grace. A sweep that stopped early (time or move cap, or a
// failed move) left candidates behind, so the repo is due again right away.
export function revisitAt(report: SweepReport, markedAt: Date): Date | null {
  if (report.more_candidates_remaining || report.failure !== null) return markedAt;
  if (report.oldest_young_last_modified === null) return null;
  return new Date(Date.parse(report.oldest_young_last_modified) + GRACE_MS);
}
