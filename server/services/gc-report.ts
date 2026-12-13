// The saved garbage collection report (docs/roadmap/gc-scale.md, section 7, step 5). Each
// weekly run writes, in the LFS bucket:
//   - `.gc/last-run.json`, the planner's summary: what it started and what it left out.
//   - `.gc/runs/<run>/plan.json`, a copy of that summary kept per run.
//   - `.gc/runs/<run>/<namespace>/<repo>.json`, one line per repo, written by the repo's
//     Workflow instance when it ends.
// The per-repo keys carry the namespace, not a hash, so the `gc_last_report` tool can list
// one namespace without reading every other repo's file.
//
// `.gc` is not a valid namespace, so garbage collection never takes these for a repo
// prefix (gc.ts, discoverRepos), and the `.trash/` lifecycle rule does not touch them.
// They hold counts and names only: no oids, tokens or error text, because agents read
// them and error text can hold another service's raw answer (plan section 2.1).

import type { GcMode } from "./gc.ts";
import type { DueReason } from "./gc-state.ts";

export const LAST_REPORT_KEY = ".gc/last-run.json";

export function planKey(run: string): string {
  return `.gc/runs/${run}/plan.json`;
}

export function repoReportPrefix(run: string, namespace: string): string {
  return `.gc/runs/${run}/${namespace}/`;
}

export function repoReportKey(run: string, namespace: string, repo: string): string {
  return `${repoReportPrefix(run, namespace)}${repo}.json`;
}

export interface GcPlanReport {
  // The run's date (UTC), which names its files and instance IDs.
  run: string;
  started_at: string;
  mode: GcMode;
  // Repos in the bucket that Artifacts could answer for, and were not already running.
  repos: number;
  // Of those, how many the state already calls due. The rest get a free ref check first.
  due: number;
  started: number;
  // An instance for this repo and date already existed (a rerun on the same day).
  already_started: number;
  // "namespace/repo" names whose instance could not be created; next week retries them.
  failed_to_start: string[];
  // "namespace/repo" names Artifacts could not be asked about this run.
  unchecked: string[];
  // "namespace/repo" names another run was working on.
  running: string[];
  // Instances started or already there, per namespace, to compare with the reports so far.
  planned: Record<string, number>;
}

// "unchanged" repos ended after the ref check, without a container.
export type RepoReportResult = "marked" | "orphan" | "unchanged" | "failed";

export interface GcRepoReport {
  repo: string;
  result: RepoReportResult;
  finished_at: string;
  mode: GcMode;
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
