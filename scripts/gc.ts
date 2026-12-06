// Operator run of garbage collection (B9): the same mark and sweep the weekly cron job does,
// started by hand. Useful for a dry run before turning sweeping on, and for one repo after
// an incident.
//
//   PROXY=https://hoard.<subdomain>.workers.dev \
//     node --env-file=.env scripts/gc.ts [options]
//
// Default: a DRY RUN. It prints what a sweep would move to .trash/ and changes nothing.
//   --sweep                    really move the candidates to .trash/ (each move is logged)
//   --repo <namespace>/<name>  only this repo (default: every repo with objects in R2)
//   --restore <oid> [<oid>..]  with --repo: copy objects back from .trash/
//   --grace-seconds <n>        use a shorter grace; refused below one day unless you also
//                              pass --allow-short-grace (for tests only)
//
// Needs bash, git and git-lfs on this machine (the mark step is scripts/gc-mark.sh), and in
// .env: ACCOUNT_ID, GC_TOKEN (the /gc/ routes) and ADMIN_TOKEN (to mint the 10 minute read
// token the mark step clones with). Tokens are never printed.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseArgs } from "node:util";

const run = promisify(execFile);

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    sweep: { type: "boolean", default: false },
    repo: { type: "string" },
    restore: { type: "boolean", default: false },
    "grace-seconds": { type: "string" },
    "allow-short-grace": { type: "boolean", default: false },
  },
});

function need(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`set ${name}`);
    process.exit(2);
  }
  return value;
}

const proxy = need("PROXY").replace(/\/$/, "");
const accountId = need("ACCOUNT_ID");
const gcToken = need("GC_TOKEN");

async function call(path: string, token: string, body?: unknown): Promise<unknown> {
  const response = await fetch(`${proxy}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${path} answered ${response.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

interface Repo {
  namespace: string;
  repo: string;
  exists: boolean;
}

// Runs the mark step on this machine and returns the oids.
async function mark(namespace: string, repo: string): Promise<string[]> {
  const minted = (await call(`/admin/repos/${namespace}/${repo}/tokens`, need("ADMIN_TOKEN"), {
    scope: "read",
    ttl: 600,
  })) as { token: string };
  const remote = `https://${accountId}.artifacts.cloudflare.net/git/${namespace}/${repo}.git`;
  const { stdout } = await run("bash", ["scripts/gc-mark.sh", remote], {
    env: { ...process.env, GC_READ_TOKEN: minted.token },
    maxBuffer: 256 * 1024 * 1024,
  });
  return stdout.split("\n").filter((line) => line.trim() !== "");
}

interface Report {
  candidates: { oid: string; size: number; last_modified: string }[];
  candidate_bytes: number;
  objects_moved: number;
  objects_skipped_changed: number;
  objects_listed: number;
  objects_referenced: number;
  objects_young: number;
  more_candidates_remaining: boolean;
  failure: string | null;
}

async function gcRepo({ namespace, repo, exists }: Repo, mode: "report" | "sweep") {
  const name = `${namespace}/${repo}`;
  const referenced = exists ? await mark(namespace, repo) : [];
  console.log(`\n${name}${exists ? "" : "  (orphan: no such repo in Artifacts)"}`);
  const body: Record<string, unknown> = { referenced };
  if (values["grace-seconds"] !== undefined) body.grace_seconds = Number(values["grace-seconds"]);
  if (values["allow-short-grace"]) body.allow_short_grace = true;

  // A sweep moves at most 1,000 objects per call; repeat until none remain or none move.
  for (let round = 0; round < 1000; round++) {
    const report = (await call(`/gc/repos/${name}/${mode}`, gcToken, body)) as Report;
    if (round === 0) {
      console.log(
        `  ${report.objects_listed} objects: ${report.objects_referenced} referenced, ` +
          `${report.objects_young} younger than the grace, ${report.candidates.length} garbage ` +
          `(${report.candidate_bytes} bytes)`,
      );
    }
    if (mode === "report") {
      for (const c of report.candidates) {
        console.log(`  would move ${c.oid}  ${c.size} bytes  last modified ${c.last_modified}`);
      }
      return;
    }
    console.log(`  moved ${report.objects_moved}, skipped ${report.objects_skipped_changed}`);
    if (report.failure) console.log(`  FAILED: ${report.failure}`);
    if (!report.more_candidates_remaining || report.objects_moved === 0 || report.failure) return;
  }
}

if (values.restore) {
  const target = values.repo;
  if (!target || positionals.length === 0) {
    console.error("usage: --restore --repo <namespace>/<name> <oid> [<oid>...]");
    process.exit(2);
  }
  console.log(
    JSON.stringify(await call(`/gc/repos/${target}/restore`, gcToken, { oids: positionals })),
  );
} else {
  const mode = values.sweep ? "sweep" : "report";
  console.log(
    mode === "report" ? "DRY RUN: nothing will be moved. Pass --sweep to move." : "SWEEP",
  );
  const found = (await call("/gc/repos", gcToken)) as { repos: Repo[]; unchecked: string[] };
  const wanted = values.repo ? values.repo.split("/") : null;
  for (const repo of found.repos) {
    if (wanted && (repo.namespace !== wanted[0] || repo.repo !== wanted[1])) continue;
    try {
      await gcRepo(repo, mode);
    } catch (error) {
      // A repo whose mark step failed is never swept.
      console.log(`  skipped, not swept: ${error instanceof Error ? error.message : "error"}`);
    }
  }
  for (const name of found.unchecked)
    console.log(`\n${name}: Artifacts did not answer, left alone`);
}
