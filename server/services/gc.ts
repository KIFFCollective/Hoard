// Garbage collection of LFS objects (roadmap v2, B9; decision in FINDINGS R8, SPEC D5).
//
// An object is garbage when no ref reaches it any more and it is older than the grace
// period. This file does the sweep half: it is given the oids a repo still references (made
// by scripts/gc-mark.sh with `git lfs ls-files --all`, which needs git and cannot run in a
// Worker) and moves everything else that is old enough to `.trash/`, where an R2 lifecycle
// rule deletes it after 30 days.
//
// Flagged tradeoff (simplicity versus correctness): the reference list is only as good as
// the clone it came from. An empty or truncated list makes every old object a candidate.
// So the callers (the cron job and scripts/gc.ts) never sweep a repo whose mark step
// failed, the default is a report that moves nothing, and a moved object stays restorable
// for 30 days. Nothing here tries to be cleverer than that.

import { checkAdminAuth } from "./admin-auth.ts";
import { listRepos, MAX_REPO_PAGE_SIZE, type ArtifactsApiSettings } from "./artifacts-api.ts";
import { GRACE_MS, isOlderThan, MIN_GRACE_MS, trashKey, TRASH_PREFIX } from "./gc-policy.ts";
import {
  copyObject,
  deleteObject,
  listObjectEntries,
  repoPrefix,
  statObject,
  type ObjectEntry,
  type R2Settings,
} from "./presign.ts";
import { isValidNamespace, isValidOid, isValidRepoName } from "../names.ts";

export interface GcSettings {
  gcToken: string;
  api: ArtifactsApiSettings;
  r2: R2Settings;
}

// At most this many objects are moved per call. Each move is a HEAD, a copy and a delete
// (3 subrequests) and the Worker allows 10,000 per request, with room left for the listing
// (FINDINGS R8, "Cost and limits"). Big objects copy slowly, so callers may send less.
export const MAX_MOVES_PER_CALL = 1000;

// A sweep stops moving objects this long after it listed the repo. The listing is what
// says "old", and the batch's one-day margin (gc-policy.ts) only holds if no move uses a
// listing that is hours old (FINDINGS R8, race 3).
export const MAX_SWEEP_MS = 60 * 60 * 1000;

// A sweep refuses a reference list made longer ago than this (gc-scale.md, section 6.1).
// The batch's one-day margin only covers a push that lands within a day of the mark that
// fed the sweep, so mark and sweep must run close together. Today they run seconds apart;
// the check keeps it that way if the two ever move into separate steps.
export const MAX_MARK_AGE_MS = 60 * 60 * 1000;

// Upper bound on the reference list a call accepts, to bound memory and body size.
export const MAX_REFERENCED_OIDS = 500_000;

export type GcMode = "report" | "sweep";

export interface Candidate {
  oid: string;
  size: number;
  lastModified: Date;
}

export interface Selection {
  candidates: Candidate[];
  referenced: number;
  young: number;
  // Keys under the repo's prefix that are not "<prefix><oid>"; never touched.
  malformed: number;
  // The oldest LastModified among the young unreferenced objects, or null when there are
  // none. Once it passes the grace, that object becomes a candidate, so the repo is worth
  // a new mark then (gc_repo_state.revisit_at).
  oldestYoung: Date | null;
}

// --- parsing -------------------------------------------------------------------------

// Reads the output of scripts/gc-mark.sh: one oid per line. Anything else throws, so a
// garbled answer can never turn into a reference list that looks valid but is wrong.
export function parseOidLines(text: string): string[] {
  const oids: string[] = [];
  for (const line of text.split("\n")) {
    const oid = line.trim();
    if (oid === "") continue;
    if (!isValidOid(oid)) throw new Error("reference list contains a line that is not an oid");
    oids.push(oid);
  }
  return oids;
}

// Checks a JSON array of oids. Returns null when it is not one (or is too long).
export function parseOidArray(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_REFERENCED_OIDS) return null;
  for (const item of value) if (typeof item !== "string" || !isValidOid(item)) return null;
  return value as string[];
}

// The grace a call asks for: 14 days by default, and never less than one day on the
// Worker, whoever calls. There is no override: a short grace lets one call trash objects
// uploaded seconds ago, so tests that need one run the sweep on their own machine
// (`scripts/gc.ts --local`) instead. Returns null for a refused value.
export function chooseGraceMs(graceSeconds: unknown): number | null {
  if (graceSeconds === undefined) return GRACE_MS;
  if (typeof graceSeconds !== "number" || !Number.isFinite(graceSeconds)) return null;
  const graceMs = graceSeconds * 1000;
  return graceMs < MIN_GRACE_MS ? null : graceMs;
}

// --- selecting -----------------------------------------------------------------------

// Splits a repo's listed objects into candidates (unreferenced and older than the grace)
// and the rest. Pure, so the rules are easy to test.
export function selectCandidates(
  entries: ObjectEntry[],
  prefix: string,
  referenced: ReadonlySet<string>,
  graceMs: number,
  now: Date,
): Selection {
  const selection: Selection = {
    candidates: [],
    referenced: 0,
    young: 0,
    malformed: 0,
    oldestYoung: null,
  };
  for (const { key, size, lastModified } of entries) {
    const oid = key.slice(prefix.length);
    if (!key.startsWith(prefix) || !isValidOid(oid)) {
      selection.malformed++;
    } else if (referenced.has(oid)) {
      selection.referenced++;
    } else if (!isOlderThan(lastModified, graceMs, now)) {
      selection.young++;
      if (selection.oldestYoung === null || lastModified < selection.oldestYoung) {
        selection.oldestYoung = lastModified;
      }
    } else {
      selection.candidates.push({ oid, size, lastModified });
    }
  }
  return selection;
}

// Lists every object under a repo's prefix (a page is at most 1,000).
export async function listAllEntries(r2: R2Settings, prefix: string): Promise<ObjectEntry[]> {
  const entries: ObjectEntry[] = [];
  let continuationToken: string | null = null;
  do {
    const page = await listObjectEntries(r2, prefix, { continuationToken });
    entries.push(...page.entries);
    continuationToken = page.nextContinuationToken;
  } while (continuationToken !== null);
  return entries;
}

// --- sweeping ------------------------------------------------------------------------

export interface SweepOptions {
  mode: GcMode;
  graceMs: number;
  now?: () => Date;
  maxMoves?: number;
  maxSweepMs?: number;
  // When the reference list was made. When given, a list older than MAX_MARK_AGE_MS is
  // refused. The HTTP routes do not know it (the caller made the list), so it is optional.
  markedAt?: Date;
}

export interface SweepReport {
  namespace: string;
  repo: string;
  mode: GcMode;
  grace_seconds: number;
  objects_listed: number;
  objects_referenced: number;
  objects_young: number;
  objects_malformed: number;
  // The oldest young unreferenced object's LastModified (ISO), or null.
  oldest_young_last_modified: string | null;
  // Objects that would be moved (report) or were selected to be moved (sweep).
  candidates: { oid: string; size: number; last_modified: string }[];
  candidate_bytes: number;
  // Sweep only.
  objects_moved: number;
  // Became young, or disappeared, between the listing and the move.
  objects_skipped_changed: number;
  // True when the per-call cap or time limit left candidates unmoved: call again.
  more_candidates_remaining: boolean;
  // A failed move stops the sweep; the original stays where it was.
  failure: string | null;
}

// Moves one object to `.trash/`: copy first, then delete, so a failed copy leaves the
// original in place (fail closed). Returns false when the object changed since the listing
// and was left alone.
async function moveToTrash(
  r2: R2Settings,
  namespace: string,
  repo: string,
  candidate: Candidate,
  graceMs: number,
  now: Date,
): Promise<boolean> {
  const key = `${repoPrefix(namespace, repo)}${candidate.oid}`;
  // Race 3: look again right before moving. A reupload since the listing resets
  // LastModified, and then the object is protected by the grace period again.
  const current = await statObject(r2, key);
  if (current === null || !isOlderThan(current.lastModified, graceMs, now)) return false;

  await copyObject(r2, key, trashKey(namespace, repo, candidate.oid));
  await deleteObject(r2, key);
  // One line per move for `void project logs`: what, how big, how old. No credentials.
  console.log(
    JSON.stringify({
      at: "gc-move",
      repo: `${namespace}/${repo}`,
      oid: candidate.oid,
      size: current.size,
      last_modified: current.lastModified.toISOString(),
      to: trashKey(namespace, repo, candidate.oid),
    }),
  );
  return true;
}

// Orders candidates by OID, so a report lists them the same way every time. Returns 0
// for equal OIDs, as Array.prototype.sort expects of a comparator.
export function compareByOid(a: { oid: string }, b: { oid: string }): number {
  if (a.oid < b.oid) return -1;
  if (a.oid > b.oid) return 1;
  return 0;
}

// Reports (mode "report", the default everywhere) or moves (mode "sweep") the garbage of
// one repo. `referenced` is the set of oids the repo's refs still reach.
export async function sweepRepo(
  r2: R2Settings,
  namespace: string,
  repo: string,
  referenced: ReadonlySet<string>,
  options: SweepOptions,
): Promise<SweepReport> {
  const clock = options.now ?? (() => new Date());
  const startedAt = clock();
  if (
    options.markedAt !== undefined &&
    startedAt.getTime() - options.markedAt.getTime() > MAX_MARK_AGE_MS
  ) {
    throw new Error("the reference list is more than 1 hour old; mark the repo again");
  }
  const prefix = repoPrefix(namespace, repo);
  const entries = await listAllEntries(r2, prefix);
  const selection = selectCandidates(entries, prefix, referenced, options.graceMs, startedAt);
  selection.candidates.sort(compareByOid);

  const report: SweepReport = {
    namespace,
    repo,
    mode: options.mode,
    grace_seconds: options.graceMs / 1000,
    objects_listed: entries.length,
    objects_referenced: selection.referenced,
    objects_young: selection.young,
    objects_malformed: selection.malformed,
    oldest_young_last_modified: selection.oldestYoung?.toISOString() ?? null,
    candidates: selection.candidates.map((c) => ({
      oid: c.oid,
      size: c.size,
      last_modified: c.lastModified.toISOString(),
    })),
    candidate_bytes: selection.candidates.reduce((sum, c) => sum + c.size, 0),
    objects_moved: 0,
    objects_skipped_changed: 0,
    more_candidates_remaining: false,
    failure: null,
  };
  if (options.mode === "report") return report;

  const maxMoves = options.maxMoves ?? MAX_MOVES_PER_CALL;
  const maxSweepMs = options.maxSweepMs ?? MAX_SWEEP_MS;
  let handled = 0;
  for (const candidate of selection.candidates) {
    const now = clock();
    if (handled >= maxMoves || now.getTime() - startedAt.getTime() > maxSweepMs) {
      report.more_candidates_remaining = true;
      break;
    }
    handled++;
    try {
      if (await moveToTrash(r2, namespace, repo, candidate, options.graceMs, now)) {
        report.objects_moved++;
      } else {
        report.objects_skipped_changed++;
      }
    } catch (error) {
      // Stop at the first failure: it is probably an outage, and the rest would fail too.
      report.failure = error instanceof Error ? error.message : "move failed";
      console.error(`gc ${namespace}/${repo}: ${report.failure}`);
      report.more_candidates_remaining = true;
      break;
    }
  }
  return report;
}

// Copies objects back from `.trash/` to the repo's prefix (FINDINGS R8, restore). The
// trash copy stays until the lifecycle rule removes it. The copy gets a fresh LastModified,
// so the restored object is protected by the grace period again.
export async function restoreObjects(
  r2: R2Settings,
  namespace: string,
  repo: string,
  oids: string[],
): Promise<{ restored: string[]; missing: string[] }> {
  const restored: string[] = [];
  const missing: string[] = [];
  for (const oid of oids) {
    const source = trashKey(namespace, repo, oid);
    if ((await statObject(r2, source)) === null) {
      missing.push(oid);
      continue;
    }
    await copyObject(r2, source, `${repoPrefix(namespace, repo)}${oid}`);
    console.log(JSON.stringify({ at: "gc-restore", repo: `${namespace}/${repo}`, oid }));
    restored.push(oid);
  }
  return { restored, missing };
}

// --- detecting pushes ----------------------------------------------------------------

// How a protocol v0 upload-pack advertisement starts.
const ADVERTISEMENT_START = "001e# service=git-upload-pack\n";

// A pkt-line that names a ref: 4 hex digits of length, an object id, then "refs/...".
const REF_LINE = /[0-9a-f]{4}[0-9a-f]{40} refs\//;

// The SHA-256 of a repo's ref advertisement, which changes with every push, deleted branch
// and force push (FINDINGS R9: Artifacts never sets last_push_at). The request is not an
// Artifacts event, so it is free. No Git-Protocol header, so the answer lists the refs.
// Throws on anything that is not a whole advertisement listing at least one ref. A reply
// that does not change with a push, such as an error page or a protocol v2 capability list
// (same envelope, no refs), would hash to a constant and look "unchanged" after every
// push. An empty repo lists no refs either, so it is marked rather than skipped.
export async function refsHash(remoteUrl: string, readToken: string): Promise<string> {
  const response = await fetch(`${remoteUrl}/info/refs?service=git-upload-pack`, {
    headers: { authorization: `Bearer ${readToken}` },
    redirect: "manual",
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error(`the ref advertisement answered ${response.status}`);
  }
  // The raw bytes: the advertisement holds NUL bytes.
  const bytes = await response.arrayBuffer();
  const text = new TextDecoder().decode(bytes);
  if (!text.startsWith(ADVERTISEMENT_START) || !text.endsWith("0000") || !REF_LINE.test(text)) {
    throw new Error("the answer is not a complete ref advertisement that lists refs");
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// --- finding repos -------------------------------------------------------------------

export interface RepoPrefix {
  namespace: string;
  repo: string;
  // Whether Artifacts still has this repo. False means its prefix is an orphan (G2:
  // uploads that landed after the repo was deleted), which is swept with no references.
  exists: boolean;
}

// Finds every repo that has objects in R2: top-level prefixes are namespaces, the next
// level are repos. Names hoard would not accept (such as `.trash`) are ignored. Whether
// Artifacts still has a repo comes from one REST list of the namespace's repos (a page is
// up to 200), not one call per repo. A repo in R2 but not in a complete list is an orphan.
// If the list fails or does not finish, every repo of that namespace is left out of the
// answer ("unchecked"), so a hiccup or a partial list can never turn a live repo into
// garbage (gc-scale.md, section 6.3).
//
// `onlyNamespace` limits the work to one namespace (the agents' gc_status tool), so other
// namespaces are neither listed nor checked, and cost no Artifacts calls.
export async function discoverRepos(
  r2: R2Settings,
  api: ArtifactsApiSettings,
  onlyNamespace?: string,
): Promise<{ repos: RepoPrefix[]; unchecked: string[] }> {
  const repos: RepoPrefix[] = [];
  const unchecked: string[] = [];
  const namespaces = onlyNamespace === undefined ? await listChildNames(r2, "") : [onlyNamespace];
  for (const namespace of namespaces) {
    if (!isValidNamespace(namespace)) continue;
    const inR2 = (await listChildNames(r2, `${namespace}/`)).filter(isValidRepoName);
    if (inR2.length === 0) continue;
    let inArtifacts: Set<string>;
    try {
      inArtifacts = await listAllRepoNames(api, namespace);
    } catch (error) {
      console.error(
        `gc discover ${namespace}: ${error instanceof Error ? error.message : "list failed"}`,
      );
      unchecked.push(...inR2.map((repo) => `${namespace}/${repo}`));
      continue;
    }
    for (const repo of inR2) repos.push({ namespace, repo, exists: inArtifacts.has(repo) });
  }
  return { repos, unchecked };
}

// Stops a list that never ends (a cursor that keeps coming back) from running forever:
// 1,000 pages of 200 is 200,000 repos, far more than one namespace is expected to hold.
export const MAX_REPO_LIST_PAGES = 1000;

// Every repo name in a namespace, through Artifacts' paged list. Throws when a page fails
// or the list does not end within MAX_REPO_LIST_PAGES, because a partial list would make
// live repos look like orphans.
async function listAllRepoNames(
  api: ArtifactsApiSettings,
  namespace: string,
): Promise<Set<string>> {
  const names = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < MAX_REPO_LIST_PAGES; page++) {
    const result = await listRepos(api, namespace, MAX_REPO_PAGE_SIZE, cursor);
    for (const repo of result.repos) names.add(repo.name);
    if (result.cursor === null) return names;
    cursor = result.cursor;
  }
  throw new Error(`the repo list did not end after ${MAX_REPO_LIST_PAGES} pages`);
}

// The names directly below a prefix ("" or "<namespace>/"), through R2's delimiter listing.
async function listChildNames(r2: R2Settings, prefix: string): Promise<string[]> {
  const names: string[] = [];
  let continuationToken: string | null = null;
  do {
    const page = await listObjectEntries(r2, prefix, { continuationToken, delimiter: "/" });
    for (const child of page.prefixes) {
      const name = child.slice(prefix.length).replace(/\/$/, "");
      // Never walk into the trash itself.
      if (name !== "" && `${name}/` !== TRASH_PREFIX) names.push(name);
    }
    continuationToken = page.nextContinuationToken;
  } while (continuationToken !== null);
  return names;
}

// --- HTTP routes (GC_TOKEN) ----------------------------------------------------------

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body, null, 2) + "\n", {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

// Runs one GC action: checks GC_TOKEN (never ADMIN_TOKEN, and the admin routes never
// accept GC_TOKEN), turns failures into JSON answers, and logs one line without secrets.
async function runGcAction(
  request: Request,
  settings: GcSettings,
  label: string,
  action: () => Promise<Response>,
): Promise<Response> {
  const auth = await checkAdminAuth(request.headers.get("authorization"), settings.gcToken);
  let response: Response;
  if (auth === "misconfigured") {
    response = json(503, { error: "gc routes are disabled: GC_TOKEN is missing or short" });
  } else if (auth === "unauthenticated") {
    response = json(401, { error: "gc token required" });
    response.headers.set("www-authenticate", 'Bearer realm="hoard gc"');
  } else {
    try {
      response = await action();
    } catch (error) {
      console.error(`gc ${label}: ${error instanceof Error ? error.message : "error"}`);
      response = json(502, { error: "storage request failed; try again" });
    }
  }
  console.log(`gc ${label} -> ${response.status}`);
  return response;
}

function checkNames(namespace: string, repo: string): Response | null {
  if (!isValidNamespace(namespace) || !isValidRepoName(repo)) {
    return json(400, { error: "namespace or repo name is not valid" });
  }
  return null;
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

// GET /gc/repos: every repo with objects in R2, and whether Artifacts still has it.
export function handleListRepos(request: Request, settings: GcSettings): Promise<Response> {
  return runGcAction(request, settings, "list repos", async () =>
    json(200, await discoverRepos(settings.r2, settings.api)),
  );
}

// GET /gc/repos/:namespace/:name/objects?start_after=<oid>: one page (up to 1,000) of a
// repo's objects with size and last-modified time. Cursor: the last oid of the page.
export function handleListObjects(
  request: Request,
  settings: GcSettings,
  namespace: string,
  repo: string,
): Promise<Response> {
  return runGcAction(request, settings, "list objects", async () => {
    const invalid = checkNames(namespace, repo);
    if (invalid) return invalid;
    const startAfter = new URL(request.url).searchParams.get("start_after");
    if (startAfter !== null && !isValidOid(startAfter)) {
      return json(400, { error: "start_after must be an oid (64 lowercase hex characters)" });
    }
    const prefix = repoPrefix(namespace, repo);
    const page = await listObjectEntries(settings.r2, prefix, {
      startAfter: startAfter === null ? null : prefix + startAfter,
    });
    const objects = page.entries
      .filter((e) => isValidOid(e.key.slice(prefix.length)))
      .map((e) => ({
        oid: e.key.slice(prefix.length),
        size: e.size,
        last_modified: e.lastModified.toISOString(),
      }));
    return json(200, {
      namespace,
      repo,
      objects,
      more: page.nextContinuationToken !== null,
      next_start_after: objects.at(-1)?.oid ?? null,
    });
  });
}

// POST /gc/repos/:namespace/:name/report and /sweep, body
//   { referenced: [oid...], grace_seconds? }
// `report` never changes anything. `sweep` moves the candidates to `.trash/`. They are two
// routes, not a flag, so a dry run can never turn into a sweep by a typo in the body.
export function handleSweep(
  request: Request,
  settings: GcSettings,
  namespace: string,
  repo: string,
  mode: GcMode,
): Promise<Response> {
  return runGcAction(request, settings, `${mode} ${namespace}/${repo}`, async () => {
    const invalid = checkNames(namespace, repo);
    if (invalid) return invalid;
    const body = await readBody(request);
    if (body === null) return json(400, { error: "body must be a JSON object" });
    // `referenced` must be present even when empty: a missing list is never read as "no
    // references".
    const referenced = parseOidArray(body.referenced);
    if (referenced === null) {
      return json(400, {
        error: `referenced must be an array of up to ${MAX_REFERENCED_OIDS} oids`,
      });
    }
    const graceMs = chooseGraceMs(body.grace_seconds);
    if (graceMs === null) {
      return json(400, {
        error: `grace_seconds must be a number of at least ${MIN_GRACE_MS / 1000} (1 day)`,
      });
    }
    const report = await sweepRepo(settings.r2, namespace, repo, new Set(referenced), {
      mode,
      graceMs,
    });
    return json(200, report);
  });
}

// POST /gc/repos/:namespace/:name/restore  { oids: [oid...] }
export function handleRestore(
  request: Request,
  settings: GcSettings,
  namespace: string,
  repo: string,
): Promise<Response> {
  return runGcAction(request, settings, `restore ${namespace}/${repo}`, async () => {
    const invalid = checkNames(namespace, repo);
    if (invalid) return invalid;
    const oids = parseOidArray((await readBody(request))?.oids);
    if (oids === null || oids.length === 0 || oids.length > MAX_MOVES_PER_CALL) {
      return json(400, { error: `oids must be 1 to ${MAX_MOVES_PER_CALL} oids` });
    }
    return json(200, {
      namespace,
      repo,
      ...(await restoreObjects(settings.r2, namespace, repo, oids)),
    });
  });
}
