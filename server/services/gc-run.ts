// One repo's garbage collection, run by its Workflow instance (workflows/gc-repo.ts;
// FINDINGS R8, "Where the scheduled run happens"; docs/roadmap/gc-scale.md, step 5):
//
//   1. check refs: is there anything that could have made garbage since the last mark?
//      The signals in gc-state.ts, then a hash of the repo's ref advertisement, which
//      costs no container. If nothing changed, the instance ends here.
//   2. mark and sweep: the mark step (git and git-lfs, in a Cloudflare Sandbox container),
//      then report or sweep in process through gc.ts, in one step.
//   3. save state: the D1 row and the repo's report file.
//
// Everything that touches the outside world is passed in (`GcRunDeps`) and `step` is a
// small interface, so the unit tests run the whole instance with fakes.
//
// Rules this file keeps:
//   - A repo whose mark step failed, timed out or printed garbage is never swept. No
//     reference list means no candidates.
//   - An orphan (Artifacts answers 404) is swept with an empty reference list and needs no
//     container. The instance asks Artifacts itself: the planner's answer may be hours old,
//     and a repo created again in between must never be swept as an orphan.
//   - A repo is skipped only when the ref advertisement was read and its hash is the one
//     stored by the last mark that fed a sweep. Any doubt means a mark.
//   - The hash is taken before the clone, so a push during the mark leaves the stored hash
//     old, and the next run marks again.
//   - Mark and sweep stay in one step, so a sweep never uses a list from an earlier
//     attempt or an earlier day (gc-scale.md, 6.1). The oid list is never a step result.
//   - The only credential that enters the container is one 10 minute read token for one
//     repo, passed in `env`, never in the command line, and never logged.
//   - Each attempt gets a fresh sandbox, destroyed when it is done, whatever happened.
//   - The state store (D1) can only skip or delay work. If it cannot be read, the repo
//     counts as due; if a write fails, it is logged and the run goes on.

import { parseOidLines, type GcMode, type SweepReport } from "./gc.ts";
import type { GcRepoParams } from "./gc-plan.ts";
import { repoReportKey, type GcRepoReport } from "./gc-report.ts";
import {
  isDue,
  revisitAt,
  type DueReason,
  type GcRepoState,
  type GcStateStore,
  type RepoResult,
} from "./gc-state.ts";

export const MARK_TIMEOUT_MS = 5 * 60 * 1000;
export const READ_TOKEN_TTL_SECONDS = 10 * 60;

// A sweep stops moving objects after this long, so it ends well inside the step's timeout
// and records what it left (revisit_at).
export const STEP_SWEEP_MS = 10 * 60 * 1000;

export const SHORT_STEP = {
  retries: { limit: 2, delay: "1 minute" },
  timeout: "2 minutes",
} as const;

// A retry is another sweep's worth of subrequests (about 3,000 for 1,000 moves, of 10,000
// an instance). That is fine because a sweep that moved anything returns a report instead
// of throwing, so it is never retried. Keep it that way.
export const MARK_STEP = {
  retries: { limit: 2, delay: "5 minutes" },
  timeout: "20 minutes",
} as const;

// The part of a Void sandbox the run uses.
export interface SandboxLike {
  run(
    argv: string[],
    options: { env: Record<string, string>; signal: AbortSignal },
  ): Promise<{ exitCode: number; stdout: ArrayBuffer; stderr: ArrayBuffer }>;
  destroy(): Promise<void>;
}

// The part of a Workflow step the run uses.
export interface StepLike {
  do<T>(
    name: string,
    config: typeof SHORT_STEP | typeof MARK_STEP,
    callback: () => Promise<T>,
  ): Promise<T>;
}

export interface GcRunDeps {
  mode: GcMode;
  // False when Artifacts answers 404 for the repo; throws on any other failure.
  repoExists(namespace: string, repo: string): Promise<boolean>;
  // A read token for one repo that lives READ_TOKEN_TTL_SECONDS.
  mintReadToken(namespace: string, repo: string): Promise<string>;
  // The SHA-256 of the repo's ref advertisement (gc.ts, refsHash).
  refsHash(namespace: string, repo: string, token: string): Promise<string>;
  remoteUrl(namespace: string, repo: string): string;
  // `markedAt` is when the reference list was made; the sweep refuses one over an hour old.
  sweep(
    namespace: string,
    repo: string,
    referenced: ReadonlySet<string>,
    mode: GcMode,
    markedAt: Date,
  ): Promise<SweepReport>;
  getSandbox(id: string): Promise<SandboxLike>;
  now(): Date;
  // Writes one JSON document to the LFS bucket.
  putReport(key: string, value: unknown): Promise<void>;
  // Per-repo state (D1 in production).
  state: GcStateStore;
}

// The result of the first step. `due` is null when nothing changed.
export type CheckResult = {
  due: DueReason | null;
  refsHash: string | null;
};

// The result of the second step: counts and times only, never oids (a step result is
// limited to 1 MiB). Times are ISO strings because step results are stored.
export type MarkResult = {
  kind: "marked" | "orphan";
  markedAt: string;
  revisitAt: string | null;
  counts: {
    listed: number;
    referenced: number;
    young: number;
    candidates: number;
    candidate_bytes: number;
    moved: number;
    more_candidates_remaining: boolean;
    failed_to_move: boolean;
  };
};

export const EMPTY_MARK_REFUSAL =
  "the mark step found no references in a repo Artifacts still has; not swept, check it by hand";

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// The sandbox ID for one repo in one attempt: "gc-" and 32 hex characters of a SHA-256
// over the attempt's start time and the repo's name, so it is new every time and does not
// put the repo name into a container name.
export async function sandboxId(name: string, startedAt: Date): Promise<string> {
  return `gc-${(await sha256Hex(`${startedAt.toISOString()} ${name}`)).slice(0, 32)}`;
}

function decode(buffer: ArrayBuffer): string {
  return new TextDecoder().decode(buffer);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : "failed";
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
    throw new Error(message(error).replaceAll(token, "[token]"));
  }
}

// The hash of the repo's ref advertisement, or null when it cannot be read. Null never
// skips a mark.
async function currentRefsHash(
  deps: GcRunDeps,
  namespace: string,
  repo: string,
): Promise<string | null> {
  let token = "";
  try {
    token = await deps.mintReadToken(namespace, repo);
    return await deps.refsHash(namespace, repo, token);
  } catch (error) {
    const text = token === "" ? message(error) : message(error).replaceAll(token, "[token]");
    console.error(`gc ${namespace}/${repo}: refs not checked: ${text}`);
    return null;
  }
}

// Step 1. Decides whether the repo needs a mark.
export async function checkRepo(deps: GcRunDeps, params: GcRepoParams): Promise<CheckResult> {
  const { namespace, repo, orphan } = params;
  if (orphan) return { due: "orphan", refsHash: null };

  let state: GcRepoState | undefined;
  try {
    state = await deps.state.load(namespace, repo);
  } catch (error) {
    console.error(`gc ${namespace}/${repo}: state not read: ${message(error)}`);
  }
  const due = isDue(state, { namespace, repo, exists: true }, deps.now());
  const refsHash = await currentRefsHash(deps, namespace, repo);
  if (due !== null) return { due, refsHash };
  const unchanged = refsHash !== null && refsHash === state?.refsHash;
  return { due: unchanged ? null : "pushed", refsHash };
}

// Runs a state or report write and logs a failure instead of throwing: they only order and
// record work, so a lost write wastes a mark next week at worst (gc-scale.md, 6.3).
async function bestEffort(name: string, what: string, write: () => Promise<void>): Promise<void> {
  try {
    await write();
  } catch (error) {
    console.error(`gc ${name}: ${what} not saved: ${message(error)}`);
  }
}

// Step 2. Marks and sweeps one repo. Throws when it cannot, so the step is retried.
export async function markAndSweep(deps: GcRunDeps, params: GcRepoParams): Promise<MarkResult> {
  const { namespace, repo } = params;
  const name = `${namespace}/${repo}`;
  await bestEffort(name, "state", () => deps.state.markStarted(namespace, repo, deps.now()));

  const exists = params.orphan ? await deps.repoExists(namespace, repo) : true;
  // The reference list reflects the refs as they were when the mark began, so that is its
  // age for the one hour check.
  const markedAt = deps.now();
  let referenced = new Set<string>();
  if (exists) {
    const sandbox = await deps.getSandbox(await sandboxId(name, markedAt));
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
  }
  const report = await deps.sweep(namespace, repo, referenced, deps.mode, markedAt);
  logReport(name, report);
  return {
    kind: exists ? "marked" : "orphan",
    markedAt: markedAt.toISOString(),
    revisitAt: revisitAt(report, markedAt)?.toISOString() ?? null,
    counts: {
      listed: report.objects_listed,
      referenced: report.objects_referenced,
      young: report.objects_young,
      candidates: report.candidates.length,
      candidate_bytes: report.candidate_bytes,
      moved: report.objects_moved,
      more_candidates_remaining: report.more_candidates_remaining,
      failed_to_move: report.failure !== null,
    },
  };
}

async function saveReport(
  deps: GcRunDeps,
  params: GcRepoParams,
  fields: Omit<GcRepoReport, "repo" | "finished_at" | "mode">,
): Promise<void> {
  const { run, namespace, repo } = params;
  const name = `${namespace}/${repo}`;
  const report: GcRepoReport = {
    repo: name,
    finished_at: deps.now().toISOString(),
    mode: deps.mode,
    ...fields,
  };
  await bestEffort(name, "report", () =>
    deps.putReport(repoReportKey(run, namespace, repo), report),
  );
}

// The whole Workflow instance.
export async function runGcRepo(
  deps: GcRunDeps,
  params: GcRepoParams,
  step: StepLike,
): Promise<{ result: GcRepoReport["result"] }> {
  const { namespace, repo } = params;
  const name = `${namespace}/${repo}`;
  const check = await step.do("check refs", SHORT_STEP, () => checkRepo(deps, params));

  if (check.due === null) {
    // No state write: last_marked_at stays old, so the 30 day pass still comes due.
    await step.do("save report", SHORT_STEP, async () => {
      await saveReport(deps, params, { result: "unchanged", due: null });
      return null;
    });
    console.log(JSON.stringify({ at: "gc-repo", repo: name, result: "unchanged" }));
    return { result: "unchanged" };
  }

  let marked: MarkResult;
  try {
    marked = await step.do("mark and sweep", MARK_STEP, () => markAndSweep(deps, params));
  } catch (error) {
    console.error(`gc ${name}: not swept: ${message(error)}`);
    await step.do("save failure", SHORT_STEP, async () => {
      await bestEffort(name, "state", () =>
        deps.state.record(namespace, repo, { result: "failed" }),
      );
      await saveReport(deps, params, { result: "failed", due: check.due });
      return null;
    });
    // The instance ends as errored, so it stands out in the dashboard.
    throw error;
  }

  await step.do("save state", SHORT_STEP, async () => {
    const result: RepoResult =
      deps.mode === "sweep"
        ? {
            result: marked.kind,
            markedAt: new Date(marked.markedAt),
            revisitAt: marked.revisitAt === null ? null : new Date(marked.revisitAt),
            refsHash: check.refsHash,
          }
        : { result: "reported" };
    await bestEffort(name, "state", () => deps.state.record(namespace, repo, result));
    await saveReport(deps, params, { result: marked.kind, due: check.due, ...marked.counts });
    return null;
  });
  return { result: marked.kind };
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
