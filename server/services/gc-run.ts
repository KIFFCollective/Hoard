// The scheduled garbage collection run (B9, FINDINGS R8, "Where the scheduled run
// happens"). For every repo that has LFS objects it runs the mark step (git and git-lfs, in
// a Cloudflare Sandbox container), then reports or sweeps in process through gc.ts.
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
//   - The sandbox is destroyed at the end, whatever happened.
//   - At the end the run saves a small report (counts only, no oids and no error text)
//     to LAST_REPORT_KEY, so agents can read it through the MCP route (plan M6). A failed
//     save is logged and does not fail the run.

import { parseOidLines, type GcMode, type RepoPrefix, type SweepReport } from "./gc.ts";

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
  sweep(
    namespace: string,
    repo: string,
    referenced: ReadonlySet<string>,
    mode: GcMode,
  ): Promise<SweepReport>;
  // Starts (or resolves) the sandbox. Called at most once, and only when a live repo needs
  // marking.
  getSandbox(): Promise<SandboxLike>;
  now(): Date;
  // Saves the run's report (LAST_REPORT_KEY in production).
  saveReport(report: GcRunReport): Promise<void>;
  // Shuffles the repo order, so repos that did not fit this week are reached next week.
  shuffle<T>(items: T[]): T[];
}

export interface RepoOutcome {
  repo: string;
  // "orphan" and "marked" repos were reported or swept; "failed" ones were not touched.
  result: "marked" | "orphan" | "failed" | "not-reached";
  detail?: string;
  report?: SweepReport;
}

export interface GcRunSummary {
  mode: GcMode;
  outcomes: RepoOutcome[];
  unchecked: string[];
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
}

export interface GcRepoReport {
  repo: string;
  result: RepoOutcome["result"];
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
    repos: summary.outcomes.map(({ repo, result, report }) =>
      report === undefined
        ? { repo, result }
        : {
            repo,
            result,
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

export async function runGc(deps: GcRunDeps): Promise<GcRunSummary> {
  const startedAt = deps.now();
  const { repos, unchecked } = await deps.discover();
  const outcomes: RepoOutcome[] = [];
  let sandbox: SandboxLike | null = null;

  try {
    for (const { namespace, repo, exists } of deps.shuffle(repos)) {
      const name = `${namespace}/${repo}`;
      if (deps.now().getTime() - startedAt.getTime() > MARK_BUDGET_MS) {
        outcomes.push({ repo: name, result: "not-reached", detail: "out of time this run" });
        continue;
      }
      try {
        let referenced: Set<string>;
        if (exists) {
          sandbox ??= await deps.getSandbox();
          referenced = await markRepo(sandbox, deps, namespace, repo);
          // A repo Artifacts still has, with objects in R2 but no reference at all, is
          // more likely a broken mark step than real garbage, so it is never swept
          // automatically. An operator can sweep it by hand after checking.
          if (referenced.size === 0 && deps.mode === "sweep") {
            throw new Error(EMPTY_MARK_REFUSAL);
          }
        } else {
          referenced = new Set();
        }
        const report = await deps.sweep(namespace, repo, referenced, deps.mode);
        outcomes.push({ repo: name, result: exists ? "marked" : "orphan", report });
        logReport(name, report);
      } catch (error) {
        const detail = error instanceof Error ? error.message : "failed";
        console.error(`gc ${name}: not swept: ${detail}`);
        outcomes.push({ repo: name, result: "failed", detail });
      }
    }
  } finally {
    if (sandbox !== null) await sandbox.destroy().catch(() => undefined);
  }

  const summary: GcRunSummary = { mode: deps.mode, outcomes, unchecked };
  console.log(
    JSON.stringify({
      at: "gc-run",
      mode: deps.mode,
      repos: outcomes.length,
      failed: outcomes.filter((o) => o.result === "failed").length,
      not_reached: outcomes.filter((o) => o.result === "not-reached").length,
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
