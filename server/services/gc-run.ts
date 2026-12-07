// The scheduled garbage collection run (B9, FINDINGS R8, "Where the scheduled run
// happens"; gc-scale.md, step 3). For every repo that has LFS objects it runs the mark step
// (git and git-lfs, in a Cloudflare Sandbox container), then reports or sweeps in process
// through gc.ts. Repos that are due (gc-state.ts) go first; the rest follow while time is
// left. One repo's work is `runOneRepo`, which a Workflow step can call later.
//
// Everything that touches the outside world is passed in (`GcRunDeps`), so the unit tests
// run the whole loop with fakes: no container, no R2, no Artifacts.
//
// Rules this file keeps:
//   - A repo whose mark step failed, timed out or printed garbage is never swept. No
//     reference list means no candidates.
//   - A repo that Artifacts says does not exist (404) is an orphan: nothing references it,
//     so it is swept with an empty reference list and needs no container.
//   - The only credential that enters the container is one 10 minute read token for one
//     repo, passed in `env`, never in the command line, and never logged.
//   - No new repo is started after 10 minutes, so the run ends inside the 15 minute limit
//     of a cron invocation (and the sweep's one hour limit, gc.ts).
//   - Each repo gets a fresh sandbox, destroyed when that repo is done, whatever happened,
//     so no files, git config or processes carry over from one repo to the next.
//   - The state store (D1) only orders and records work. If it cannot be read, every repo
//     counts as due; if a write fails, it is logged and the run goes on.
//   - At the end the run saves a small report (counts only, no oids and no error text)
//     to LAST_REPORT_KEY, so agents can read it through the MCP route (plan M6). A failed
//     save is logged and does not fail the run.

import { parseOidLines, type GcMode, type RepoPrefix, type SweepReport } from "./gc.ts";
import {
  planRun,
  revisitAt,
  type DueReason,
  type GcRepoState,
  type GcStateStore,
  type PlannedRepo,
  type RepoResult,
} from "./gc-state.ts";

export const MARK_BUDGET_MS = 10 * 60 * 1000;
export const MARK_TIMEOUT_MS = 5 * 60 * 1000;
export const READ_TOKEN_TTL_SECONDS = 10 * 60;

// Where the last run's report lives in the LFS bucket. `.gc` is not a valid namespace, so
// garbage collection never takes it for a repo prefix (gc.ts, discoverRepos), and the
// `.trash/` lifecycle rule does not touch it. Each run replaces it.
export const LAST_REPORT_KEY = ".gc/last-run.json";

// The part of a Void sandbox the run uses.
export interface SandboxLike {
  run(
    argv: string[],
    options: { env: Record<string, string>; signal: AbortSignal },
  ): Promise<{ exitCode: number; stdout: ArrayBuffer; stderr: ArrayBuffer }>;
  destroy(): Promise<void>;
}

export interface GcRunDeps {
  mode: GcMode;
  discover(): Promise<{ repos: RepoPrefix[]; unchecked: string[] }>;
  // A read token for one repo that lives READ_TOKEN_TTL_SECONDS.
  mintReadToken(namespace: string, repo: string): Promise<string>;
  remoteUrl(namespace: string, repo: string): string;
  // `markedAt` is when the reference list was made; the sweep refuses one over an hour old.
  sweep(
    namespace: string,
    repo: string,
    referenced: ReadonlySet<string>,
    mode: GcMode,
    markedAt: Date,
  ): Promise<SweepReport>;
  // Starts a sandbox with this ID. Called once per live repo, with a new ID each time.
  getSandbox(id: string): Promise<SandboxLike>;
  now(): Date;
  // Saves the run's report (LAST_REPORT_KEY in production).
  saveReport(report: GcRunReport): Promise<void>;
  // Per-repo state (D1 in production).
  state: GcStateStore;
}

export interface RepoOutcome {
  repo: string;
  // Why the repo was due, or null when it was taken only because time was left.
  due?: DueReason | null;
  // "orphan" and "marked" repos were reported or swept; "failed" ones were not touched.
  result: "marked" | "orphan" | "failed" | "not-reached";
  detail?: string;
  report?: SweepReport;
}

export interface GcRunSummary {
  mode: GcMode;
  outcomes: RepoOutcome[];
  unchecked: string[];
  // Repos another run was working on ("namespace/repo").
  running: string[];
}

// The saved report: one line of counts per repo. It leaves out oids and error text on
// purpose: agents read it, and error text can hold another service's raw answer (plan
// section 2.1). Operators find the details in the run's log lines.
export interface GcRunReport {
  started_at: string;
  finished_at: string;
  mode: GcMode;
  repos: GcRepoReport[];
  // "namespace/repo" names Artifacts could not be asked about this run.
  unchecked: string[];
  // "namespace/repo" names another run was working on.
  running: string[];
}

export interface GcRepoReport {
  repo: string;
  result: RepoOutcome["result"];
  due?: DueReason | null;
  listed?: number;
  referenced?: number;
  young?: number;
  candidates?: number;
  candidate_bytes?: number;
  moved?: number;
  more_candidates_remaining?: boolean;
  failed_to_move?: boolean;
}

export function buildRunReport(
  summary: GcRunSummary,
  startedAt: Date,
  finishedAt: Date,
): GcRunReport {
  return {
    started_at: startedAt.toISOString(),
    finished_at: finishedAt.toISOString(),
    mode: summary.mode,
    repos: summary.outcomes.map(({ repo, result, due, report }) =>
      report === undefined
        ? { repo, result, due }
        : {
            repo,
            result,
            due,
            listed: report.objects_listed,
            referenced: report.objects_referenced,
            young: report.objects_young,
            candidates: report.candidates.length,
            candidate_bytes: report.candidate_bytes,
            moved: report.objects_moved,
            more_candidates_remaining: report.more_candidates_remaining,
            failed_to_move: report.failure !== null,
          },
    ),
    unchecked: summary.unchecked,
    running: summary.running,
  };
}

function decode(buffer: ArrayBuffer): string {
  return new TextDecoder().decode(buffer);
}

// Runs the mark step for one repo and returns its oids. Throws when it cannot.
async function markRepo(
  sandbox: SandboxLike,
  deps: GcRunDeps,
  namespace: string,
  repo: string,
): Promise<Set<string>> {
  const token = await deps.mintReadToken(namespace, repo);
  try {
    const result = await sandbox.run(["/usr/local/bin/gc-mark", deps.remoteUrl(namespace, repo)], {
      env: { GC_READ_TOKEN: token },
      signal: AbortSignal.timeout(MARK_TIMEOUT_MS),
    });
    if (result.exitCode !== 0) {
      const stderr = decode(result.stderr).replaceAll(token, "[token]").trim().slice(0, 300);
      throw new Error(`gc-mark exited with ${result.exitCode}: ${stderr}`);
    }
    return new Set(parseOidLines(decode(result.stdout)));
  } catch (error) {
    // Whatever the error text holds, the token must not leave this function.
    const message = error instanceof Error ? error.message : "mark failed";
    throw new Error(message.replaceAll(token, "[token]"));
  }
}

export const EMPTY_MARK_REFUSAL =
  "the mark step found no references in a repo Artifacts still has; not swept, check it by hand";

// The sandbox ID for one repo in one run: "gc-" and 32 hex characters of a SHA-256 over
// the run's start time and the repo's name, so it is new for every repo and every run and
// does not put the repo name into a container name.
export async function sandboxId(name: string, runStartedAt: Date): Promise<string> {
  const data = new TextEncoder().encode(`${runStartedAt.toISOString()} ${name}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const hex = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `gc-${hex.slice(0, 32)}`;
}

// Runs a state write and logs a failure instead of throwing: the state only orders work, so
// a lost write wastes a mark next week at worst (gc-scale.md, section 6.3).
async function writeState(name: string, write: () => Promise<void>): Promise<void> {
  try {
    await write();
  } catch (error) {
    console.error(
      `gc ${name}: state not saved: ${error instanceof Error ? error.message : "error"}`,
    );
  }
}

// Marks and sweeps one repo, in a sandbox of its own, and records the result in the state
// store. Never throws: a failure becomes a "failed" outcome.
export async function runOneRepo(
  deps: GcRunDeps,
  target: PlannedRepo,
  runStartedAt: Date,
): Promise<RepoOutcome> {
  const { namespace, repo, exists, due } = target;
  const name = `${namespace}/${repo}`;
  await writeState(name, () => deps.state.markStarted(namespace, repo, deps.now()));
  let outcome: RepoOutcome;
  try {
    // The reference list reflects the refs as they were when the mark began, so that is
    // its age for the one hour check.
    const markedAt = deps.now();
    let referenced: Set<string>;
    if (exists) {
      const sandbox = await deps.getSandbox(await sandboxId(name, runStartedAt));
      try {
        referenced = await markRepo(sandbox, deps, namespace, repo);
      } finally {
        await sandbox.destroy().catch(() => undefined);
      }
      // A repo Artifacts still has, with objects in R2 but no reference at all, is more
      // likely a broken mark step than real garbage, so it is never swept automatically.
      // An operator can sweep it by hand after checking.
      if (referenced.size === 0 && deps.mode === "sweep") {
        throw new Error(EMPTY_MARK_REFUSAL);
      }
    } else {
      referenced = new Set();
    }
    const report = await deps.sweep(namespace, repo, referenced, deps.mode, markedAt);
    logReport(name, report);
    const kind = exists ? "marked" : "orphan";
    outcome = { repo: name, due, result: kind, report };
    const result: RepoResult =
      deps.mode === "sweep"
        ? { result: kind, markedAt, revisitAt: revisitAt(report, markedAt) }
        : { result: "reported" };
    await writeState(name, () => deps.state.record(namespace, repo, result));
  } catch (error) {
    const detail = error instanceof Error ? error.message : "failed";
    console.error(`gc ${name}: not swept: ${detail}`);
    outcome = { repo: name, due, result: "failed", detail };
    await writeState(name, () => deps.state.record(namespace, repo, { result: "failed" }));
  }
  return outcome;
}

async function loadStates(deps: GcRunDeps): Promise<GcRepoState[]> {
  try {
    return await deps.state.loadAll();
  } catch (error) {
    // Without state every repo counts as due, which is what the run did before step 3.
    console.error(`gc-run: state not read: ${error instanceof Error ? error.message : "error"}`);
    return [];
  }
}

export async function runGc(deps: GcRunDeps): Promise<GcRunSummary> {
  const startedAt = deps.now();
  const { repos, unchecked } = await deps.discover();
  const plan = planRun(repos, await loadStates(deps), startedAt, Number.POSITIVE_INFINITY);
  const outcomes: RepoOutcome[] = [];

  for (const target of [...plan.due, ...plan.notDue]) {
    const name = `${target.namespace}/${target.repo}`;
    if (deps.now().getTime() - startedAt.getTime() > MARK_BUDGET_MS) {
      outcomes.push({
        repo: name,
        due: target.due,
        result: "not-reached",
        detail: "out of time this run",
      });
      continue;
    }
    outcomes.push(await runOneRepo(deps, target, startedAt));
  }

  const summary: GcRunSummary = { mode: deps.mode, outcomes, unchecked, running: plan.running };
  console.log(
    JSON.stringify({
      at: "gc-run",
      mode: deps.mode,
      repos: outcomes.length,
      due: plan.due.length,
      failed: outcomes.filter((o) => o.result === "failed").length,
      not_reached: outcomes.filter((o) => o.result === "not-reached").length,
      not_reached_due: outcomes.filter((o) => o.result === "not-reached" && o.due !== null).length,
      running: plan.running.length,
      unchecked: unchecked.length,
    }),
  );
  try {
    await deps.saveReport(buildRunReport(summary, startedAt, deps.now()));
  } catch (error) {
    console.error(`gc-run: report not saved: ${error instanceof Error ? error.message : "error"}`);
  }
  return summary;
}

// In report mode the log is the dry run's output: one line per object that a sweep would
// move. In sweep mode the moves were already logged one by one (gc.ts).
function logReport(name: string, report: SweepReport): void {
  if (report.mode === "report") {
    for (const candidate of report.candidates) {
      console.log(JSON.stringify({ at: "gc-candidate", repo: name, ...candidate }));
    }
  }
  console.log(
    JSON.stringify({
      at: "gc-repo",
      repo: name,
      mode: report.mode,
      listed: report.objects_listed,
      referenced: report.objects_referenced,
      young: report.objects_young,
      candidates: report.candidates.length,
      candidate_bytes: report.candidate_bytes,
      moved: report.objects_moved,
      skipped_changed: report.objects_skipped_changed,
      failure: report.failure,
    }),
  );
}
