// The weekly planner (crons/gc.ts; docs/roadmap/gc-scale.md, step 5). It finds the repos
// with LFS objects and starts one Workflow instance per repo, due repos first. It marks
// nothing itself: each instance decides whether its repo needs a mark (gc-run.ts).

import type { GcMode, RepoPrefix } from "./gc.ts";
import { LAST_REPORT_KEY, planKey, type GcPlanReport } from "./gc-report.ts";
import { sha256Hex } from "./gc-run.ts";
import { planRun, type GcRepoState, type PlannedRepo } from "./gc-state.ts";

// createBatch accepts at most this many instances a call.
export const BATCH_SIZE = 100;

// Workflows creates at most 100 instances a second, so batches are a second apart. A
// batch refused for the rate would leave its repos out until next week.
export const BATCH_PAUSE_MS = 1000;

// Cloudflare's error code for an instance ID that already exists.
export const INSTANCE_EXISTS_CODE = 10405;

export interface GcRepoParams {
  run: string;
  namespace: string;
  repo: string;
  // True when the planner saw no such repo in Artifacts. The instance checks again before
  // it sweeps anything, because it may run hours later.
  orphan: boolean;
}

export interface GcPlanDeps {
  mode: GcMode;
  discover(): Promise<{ repos: RepoPrefix[]; unchecked: string[] }>;
  loadStates(): Promise<GcRepoState[]>;
  createBatch(options: {
    instances: { id: string; params: GcRepoParams }[];
  }): Promise<{ errors: { index: number; code: number; message: string }[] }>;
  putReport(key: string, value: unknown): Promise<void>;
  now(): Date;
  sleep(ms: number): Promise<void>;
}

export function runDate(now: Date): string {
  return now.toISOString().slice(0, 10);
}

// One instance per repo per run date. A namespace plus a repo name does not fit the 100
// character ID limit, so the name is hashed; it travels in the params.
export async function instanceId(run: string, namespace: string, repo: string): Promise<string> {
  return `gc-${run}-${(await sha256Hex(`${namespace}/${repo}`)).slice(0, 40)}`;
}

async function loadStates(deps: GcPlanDeps): Promise<GcRepoState[]> {
  try {
    return await deps.loadStates();
  } catch (error) {
    // Without state every repo counts as due.
    console.error(`gc-plan: state not read: ${error instanceof Error ? error.message : "error"}`);
    return [];
  }
}

export async function planAndStart(deps: GcPlanDeps): Promise<GcPlanReport> {
  const startedAt = deps.now();
  const run = runDate(startedAt);
  const { repos, unchecked } = await deps.discover();
  const plan = planRun(repos, await loadStates(deps), startedAt, Number.POSITIVE_INFINITY);
  const targets = [...plan.due, ...plan.notDue];

  const report: GcPlanReport = {
    run,
    started_at: startedAt.toISOString(),
    mode: deps.mode,
    repos: targets.length,
    due: plan.due.length,
    started: 0,
    already_started: 0,
    failed_to_start: [],
    unchecked,
    running: plan.running,
    planned: {},
  };
  // Saved before the first batch too: if the cron dies part way, `gc_last_report` still
  // points at this run and shows the lines its instances write.
  await saveReport(deps, report);
  for (let first = 0; first < targets.length; first += BATCH_SIZE) {
    if (first > 0) await deps.sleep(BATCH_PAUSE_MS);
    await startBatch(deps, run, targets.slice(first, first + BATCH_SIZE), report);
  }

  console.log(
    JSON.stringify({
      at: "gc-plan",
      run,
      mode: deps.mode,
      repos: report.repos,
      due: report.due,
      started: report.started,
      already_started: report.already_started,
      failed_to_start: report.failed_to_start.length,
      running: report.running.length,
      unchecked: unchecked.length,
    }),
  );
  await saveReport(deps, report);
  return report;
}

async function saveReport(deps: GcPlanDeps, report: GcPlanReport): Promise<void> {
  try {
    await deps.putReport(planKey(report.run), report);
    await deps.putReport(LAST_REPORT_KEY, report);
  } catch (error) {
    console.error(`gc-plan: report not saved: ${error instanceof Error ? error.message : "error"}`);
  }
}

// A namespace may be named like an inherited property ("constructor").
export function plannedCount(planned: Record<string, number>, namespace: string): number {
  return Object.hasOwn(planned, namespace) ? (planned[namespace] ?? 0) : 0;
}

// Starts one batch and counts what happened. A batch that fails as a whole is logged and
// the next one is still tried.
async function startBatch(
  deps: GcPlanDeps,
  run: string,
  targets: PlannedRepo[],
  report: GcPlanReport,
): Promise<void> {
  const instances = await Promise.all(
    targets.map(async ({ namespace, repo, exists }) => ({
      id: await instanceId(run, namespace, repo),
      params: { run, namespace, repo, orphan: !exists },
    })),
  );
  const failed = new Set<number>();
  let existing = 0;
  try {
    const { errors } = await deps.createBatch({ instances });
    for (const { index, code, message } of errors) {
      if (code === INSTANCE_EXISTS_CODE) {
        existing++;
      } else {
        failed.add(index);
        console.error(`gc-plan: instance not created (${code}): ${message}`);
      }
    }
  } catch (error) {
    console.error(
      `gc-plan: batch not created: ${error instanceof Error ? error.message : "error"}`,
    );
    targets.forEach((_, index) => failed.add(index));
  }
  report.already_started += existing;
  report.started += targets.length - existing - failed.size;
  targets.forEach(({ namespace, repo }, index) => {
    if (failed.has(index)) report.failed_to_start.push(`${namespace}/${repo}`);
    else report.planned[namespace] = plannedCount(report.planned, namespace) + 1;
  });
}
