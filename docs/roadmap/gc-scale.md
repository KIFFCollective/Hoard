# Garbage collection at scale: research and design

Status (2026-12-06): research and design only. No code, no deploy, no Cloudflare resources
created. Needs the maintainer's decisions in section 9 before any build step starts.

Problem: B9's scheduled run (`crons/gc.ts`, `server/services/gc-run.ts`) uses one sandbox,
one cron invocation a week, stops starting repos after 10 minutes, and spends about a
minute per repo. That is about 10 repos a week. hoard must handle 10,000 repos. The
verified security review (batch B) also asks for one fresh sandbox per repo, which makes
the single run slower still because every repo pays a container start.

Goal: mark each repo in its own fresh sandbox, run many repos in parallel, process only
repos that may have new garbage (dirty-repo tracking), and keep a periodic full pass as a
fallback, without weakening any of B9's safety rules (FINDINGS R8, "Races").

## 1. Summary

Recommended: **option (c), a weekly planner that starts one Workflow instance per due
repo**, with dirty tracking stored in R2 under `.gc/state/`, a 30 day full-pass fallback,
and a fresh sandbox per instance. It needs no new Cloudflare resource besides the Workflow
that Void provisions from `workflows/gc-repo.ts`, and no event subscription.

- 10,000 repos at the cost script's typical activity: about $37 a month for containers and
  Durable Objects (against $19.50 for a weekly full pass that today's design cannot finish),
  and about $7 if only 10% of repos change each week. Workflows steps and requests stay
  inside the Workers Paid allowance. A full pass of 10,000 repos takes about 8 hours at a
  concurrency of 25.
- Artifacts `pushed` events exist, but only as one subscription per repo. They are rejected
  as the dirty signal for now (section 3.1). The repo list's `last_push_at` field plus a
  marker written by hoard's own LFS batch route is simpler, if `last_push_at` is really
  filled in (VERIFY V1; R7 saw it stay null after a push through the binding).
- R2 event notifications do not help (section 3.2).
- Option (a), cron plus a Queue, is a close second and about as simple. (c) wins on
  per-repo status, instance IDs that de-duplicate, and per-step retries (section 5).

## 2. Sources

All read 2026-12-06. "Modified" is the page's own `dateModified`.

- Artifacts event subscriptions, https://developers.cloudflare.com/artifacts/guides/event-subscriptions/
  (modified 2026-05-21), and the changelog post of 2026-05-19,
  https://developers.cloudflare.com/changelog/post/2026-05-19-event-subscriptions/.
- Queues event subscriptions, https://developers.cloudflare.com/queues/event-subscriptions/
  (modified 2026-10-19), "Manage event subscriptions" (modified 2026-04-21), "Events &
  schemas" (modified 2026-12-03), and `wrangler queues subscription create` in
  https://developers.cloudflare.com/workers/wrangler/commands/queues/.
- R2 event notifications, https://developers.cloudflare.com/r2/buckets/event-notifications/
  (modified 2026-04-21).
- Workflows limits (modified 2026-11-10), pricing (modified 2026-11-04), "Trigger
  Workflows" (modified 2026-11-10) and the Workers API (modified 2026-12-04), under
  https://developers.cloudflare.com/workflows/.
- Queues limits and pricing (both modified 2026-10-30), delivery guarantees (modified
  2026-04-21), under https://developers.cloudflare.com/queues/.
- Containers limits (modified 2026-12-03) and pricing (modified 2026-11-13), under
  https://developers.cloudflare.com/containers/platform/.
- Void 1.13.0 (published to npm 2026-12-03; hoard's `package.json` already names it):
  `docs/guide/workflows.md` (new in 1.13.0), `docs/guide/queues.md`,
  `docs/guide/sandboxes.md`, `docs/reference/config.md`. Read from the npm tarball because
  the shared checkout's `node_modules` still holds 1.12.2. 1.13.1 is out (2026-12-04) and
  is not yet past pnpm's minimum release age check here.
- hoard: FINDINGS R7 (binding `info()` showed `lastPushAt: null` after a push), R8, B9, M1
  (REST repo list: `limit` up to 200, `sort=last_push_at`, each repo has `last_push_at`);
  the cost estimate (scratchpad `cost-estimate.md` and `cost-estimate.py`, 2026-12-06);
  the verified security review, batch B.

## 3. Research

### 3.1 Artifacts lifecycle events

What exists (Artifacts guide; changelog 2026-05-19):

| Source           | Scope                         | Events                                                          |
| ---------------- | ----------------------------- | --------------------------------------------------------------- |
| `artifacts`      | whole account                 | `repo.created`, `repo.deleted`, `repo.forked`, `repo.imported`  |
| `artifacts.repo` | one repo (namespace and name) | `pushed`, `cloned`, `fetched`, `token.created`, `token.revoked` |

- Delivery: only through Queues event subscriptions. A subscription is created on a queue
  with the dashboard, `wrangler queues subscription create <queue> --source artifacts.repo
  --events pushed --source-namespace <ns> --source-repo-name <repo>`, or the REST API. The
  consumer is a normal Worker queue consumer (or an HTTP pull consumer). There are no
  webhooks.
- Payloads: an envelope with `type` (for example `cf.artifacts.repo.pushed`), `source`
  (`namespace`, `repoName`), `payload` and `metadata` (`accountId`, `eventSubscriptionId`,
  `eventSchemaVersion: 1`, `eventTimestamp`). `pushed` carries `ref`, `before`, `after`, up
  to some number of `commits` (`commitsTruncated`, `totalCommitsCount`). Account events carry
  the repo's metadata, including `lastPushAt`.
- Guarantees: Queues is at least once (delivery guarantees page). Nothing on the Artifacts
  or event subscription pages promises ordering, latency, or that every event is emitted.
  No limit on the number of subscriptions per queue or account is documented.
- The catch for hoard: **`pushed` is repo-scoped**. 10,000 repos means 10,000
  subscriptions, created when a repo is created or forked and deleted with it, through the
  Queues REST API with a token that can edit Queues. That is a new credential scope in the
  repo create path, a new failure mode (repo made, subscription not), and a state hoard
  would have to reconcile.
- Void: Void provisions queues and their consumers (`queues/`), but has no setting for
  event subscriptions. A subscription is an account-level object made outside the deploy,
  so it is an operator step or code that calls the REST API. `void.config.ts` cannot
  declare it.
- R8 mentioned a "pushed" event through a Queue. It exists as described above; the
  per-repo scope is what R8 did not record.

Use in this design: none for now. The account-level `repo.deleted` and `repo.forked` events
would be cheap (one subscription) but add little: B7 already trashes LFS objects on delete,
and a fork's objects are fresh copies covered by the grace period (FINDINGS B8). Worth
revisiting if Artifacts adds an account-level `pushed`.

### 3.2 R2 event notifications

- `object-create` (`PutObject`, `CopyObject`, `CompleteMultipartUpload`) and
  `object-delete` (`DeleteObject`, `LifecycleDeletion`) go to a queue. Up to 100 rules per
  bucket, each with one optional prefix and suffix. Overlapping rules are refused. Message:
  `action`, `bucket`, `object.key`, `size`, `eTag`, `eventTime`, `copySource`.
- Throughput 5,000 messages a second per queue. Messages cost Queues operations (about 3
  per message).
- Why it does not help:
  - Uploads already pass through hoard's LFS batch route before git-lfs gets a presigned
    URL, so hoard knows the repo and time of every upload without R2 telling it. Marking
    dirty there is one R2 write in code hoard already owns.
  - The grace period needs no tracking: it reads each object's `LastModified` at sweep
    time (R8).
  - A rule cannot exclude `.trash/` (one prefix per rule, and namespaces vary), so GC's
    own copies, repo deletes and lifecycle expiry would all produce messages to filter.
  - It adds a queue, a rule (an operator step outside the deploy) and per-upload cost.

### 3.3 Cloudflare Workflows, and Void 1.13.0

Cloudflare (limits, pricing, trigger and API pages):

- Durable steps: `step.do(name, options, fn)` results are saved, so a resumed instance
  skips finished steps. Per-step `retries` (`limit`, `delay`, `backoff`) and `timeout`. At
  most 10,000 retries per step. Retries are not counted as billed steps.
- `step.sleep` and `step.sleepUntil` up to 365 days. Sleeping or waiting instances do not
  hold a concurrency slot.
- Limits (Workers Paid): wall time per step unlimited; CPU 30 s per invocation by default
  (5 minutes configurable); step result at most 1 MiB; payload at most 1 MiB; 10,000 steps
  per instance by default; 50,000 concurrent instances per account; an optional
  per-Workflow `concurrency.limit`; creation 100 per second per Workflow; 2,000,000 queued
  instances; instance ID at most 100 characters; completed state kept 7 days by default (up
  to 30); 10,000 subrequests per instance by default.
- Triggers: `create()` or `createBatch()` (up to 100 instances per call; a duplicate ID is
  reported as error `10405`, not thrown) from a fetch, queue or scheduled handler; or
  `schedules` (cron) on the Workflow itself, up to 100 per account. A scheduled instance
  gets one hour per firing without using a concurrency slot.
- Pricing (Workers Paid): requests and CPU as Workers; steps 500,000 a month included then
  $0.80 per 100,000; storage 1 GB-month included then $0.20 per GB-month. Step and storage
  billing started 2026-08-10.

Void 1.13.0 (`docs/guide/workflows.md`):

- `workflows/<name>.ts` default-exports `defineWorkflow({ params, run({ payload }, step)
  })`, with an optional Standard Schema for params (validated at instance start). Void
  generates the binding `WORKFLOW_<NAME>` and the class. The default export has `create()`,
  `createBatch()` (both forms, up to 100) and `get(id)`.
- `cloudflare.workflows` in `void.config.ts` carries schedules, concurrency, step limits
  and retention, applied on deploy. Paid settings (concurrency above 100, more than 1,024
  steps, retention above 3 days, recurring schedules) need a deploy token with **Account
  Settings: Read** as well as **Workers Scripts: Edit**.
- Direct Cloudflare deploys name the Workflow `<worker-name>_<file-name>`.
- Workflow code can use Void's KV and database helpers "as in a route". The guide does not
  say whether `void/sandbox` works inside a step. It should (the sandbox is a Durable
  Object binding on the same Worker), but that is VERIFY V2.
- `docs/TECH_STACK.md` and `docs/STACK_NOTES.md` say nothing about Workflows yet. A
  stack note is due once the first Workflow ships.

### 3.4 Queues and Containers limits for fan-out

Queues (limits, pricing, Void guide):

- Consumer: 15 minutes wall time per invocation, CPU up to 5 minutes, batch size up to 100,
  `max_concurrency` 1 to 250 (Void: `export const maxConcurrency`), `maxRetries` up to 100,
  `retryDelay` and per-message `retry({ delaySeconds })` up to 24 hours, retention up to 14
  days. At least once delivery.
- Void configures no dead-letter queue (TECH_STACK trap 9.9): a message that runs out of
  retries is deleted.
- Cost: about 3 operations per message; 1,000,000 a month included, then $0.40 per million.

Containers (limits, pricing, Void sandbox guide):

- Per account: 15,000 concurrent vCPU, 60 TiB concurrent memory, 50 GB image storage. A
  `basic` instance is 1/4 vCPU, 1 GiB, 4 GB disk. None of these bind at the concurrency
  this design uses (25 `basic` instances are about 6 vCPU).
- A per-application `max_instances` exists in Wrangler's container config. Void 1.13.0's
  `sandbox` config has no such field, and its docs do not say what it generates (VERIFY V3:
  read the built `wrangler.json`).
- Cold start: "often 1 to 3 seconds" (Containers FAQ, cited in R8), plus the image pull on
  a cold host. Not measured in B9. This design assumes 15 s of overhead per fresh sandbox
  to be safe (VERIFY V4).
- Billing per 10 ms while running: memory and disk on provisioned size, CPU on use. The
  Durable Object behind each sandbox bills requests and duration.
- Each sandbox ID selects one Durable Object and container. A new ID per repo run gives a
  fresh container; `destroy()` stops it.

## 4. What makes a repo "due"

Garbage appears only when something changes, so a repo that did not change since its last
mark has nothing new to free, with two exceptions that the state must remember.

| Source of garbage (R8)                                                                                               | Signal                                                      | When the repo becomes due                                |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------- |
| A push that drops refs (force push, deleted branch or tag)                                                           | `last_push_at` newer than `last_marked_at` (REST repo list) | next planner run                                         |
| An upload whose commit was never pushed (G1)                                                                         | hoard's LFS batch route saw an `upload` for the repo        | upload time + 14 day grace                               |
| An object that was unreferenced but young at the last mark                                                           | the last sweep report had young unreferenced objects        | oldest such object's `LastModified` + grace              |
| Anything missed: pushes made with an Artifacts token straight to Artifacts if `last_push_at` fails, lost state, bugs | none                                                        | `last_marked_at` older than 30 days (full-pass fallback) |
| Orphan prefix (R2 prefix, no Artifacts repo)                                                                         | discovery: in R2, not in the repo list                      | next planner run (no container needed)                   |

Why not only proxy-side push tracking: hoard proxies `git-receive-pack`, but repo create and
the MCP tools hand out Artifacts tokens whose `remote` is the Artifacts URL, so a push can
bypass the proxy. `last_push_at` comes from Artifacts and sees every push.

State: one small JSON object per repo at `.gc/state/<namespace>/<repo>.json` in the LFS
bucket. `.gc` cannot be a namespace (`server/names.ts`), and the `.trash/` lifecycle rule
does not touch it (same reasoning as `LAST_REPORT_KEY`).

```json
{
  "last_marked_at": "2026-12-06T03:12:00Z",
  "last_result": "marked",
  "revisit_at": "2026-12-19T00:00:00Z",
  "upload_due_at": null,
  "failures": 0
}
```

- The LFS batch route sets `upload_due_at` to now + grace when it hands out an upload URL,
  only if the field is empty or later (a read before the write, so most batches cost one
  Class B read and no write). This is the only change on the hot path, and it must never
  fail the batch: errors are logged and ignored, because the full pass catches a missed
  marker.
- The Workflow instance writes `last_marked_at`, `last_result`, `revisit_at` and clears
  `upload_due_at` if it is not later than the mark time.
- Simplicity versus correctness, flagged: two writers (batch route and Workflow) can race
  on the same object. The safe direction is built in: losing an `upload_due_at` update only
  delays collection (the 30 day pass still runs), and nothing in the state can make GC
  delete more. No locking is proposed. If the maintainer prefers, `upload_due_at` can live
  in its own key (`.gc/uploads/<ns>/<repo>`), so each key has one writer.

`last_push_at` caveat: R7 saw `lastPushAt: null` from the binding's `info()` after a push.
The REST list may behave differently, and the account event payloads include `lastPushAt`,
which suggests it is maintained. If V1 finds it unreliable, the fallback is to treat every
repo as due weekly (no dirty tracking for pushes) and keep the upload and revisit signals.
The design still scales; it just marks more.

## 5. Options compared

All three use the same per-repo unit of work: mint a 10 minute read token, start a fresh
sandbox with a per-run ID, run `gc-mark`, destroy the sandbox in `finally`, sweep in process
(gc.ts), write the state and a per-repo report. They differ in who schedules the units.

### (a) Cron plus Queue fan-out

The weekly cron lists repos, picks the due ones and sends one message per repo
(`sendBatch`, 100 per call) to `queues/gc-repo.ts`. The consumer (`maxBatchSize = 1`,
`maxConcurrency = N`, `maxRetries = 2`) runs the unit of work.

- Good: Void has documented queues for a long time; local tests through `/__void/queue`; the
  15 minute consumer limit is plenty for one repo (the mark has a 5 minute timeout).
- Weak: no per-repo status except logs and the state file; no built-in de-duplication (a
  redelivered message marks twice, harmless but wasted); no dead-letter queue in Void, so a
  message that fails all retries vanishes (harmless here because the state stays due, but
  silent until the next run); retries rerun the whole unit.

### (b) One Workflow per repo, triggered by push events

A queue receives `pushed` events from per-repo subscriptions; its consumer starts a
Workflow instance for the repo.

- Weak: needs 10,000 subscriptions and the credential to manage them (section 3.1); marks
  on every push (the cost script's typical repo pushes 20 times a month, so about 4.6 times
  the marks of a weekly pass) unless each instance sleeps and de-duplicates; still needs a
  cron for uploads, revisits, orphans and the fallback. Marking right after a push gains
  nothing, because nothing it finds can be swept for 14 days anyway.
- Rejected.

### (c) Cron that starts Workflows for due repos (recommended)

The weekly cron (`crons/gc.ts`, kept) becomes a planner: it lists repos from the REST list
(about 50 calls for 10,000 repos instead of one `getRepo` per repo), lists `.gc/state/`,
picks the due repos, and calls `GcRepo.createBatch({ instances })` 100 at a time. The
Workflow `workflows/gc-repo.ts` has `concurrency.limit = N`.

- Instance ID: `gc-<run date>-<first 40 hex of sha-256("<ns>/<repo>")>`. Namespace (63) plus
  repo (100) names do not fit the 100 character ID limit, so the name is hashed and carried
  in params. A second planner run on the same day (manual rerun) gets error `10405` for
  repos already started and skips them.
- Steps:
  1. `mark and sweep`: token, fresh sandbox, `gc-mark`, destroy, sweep. One step, retries
     `limit: 2`, `delay: "5 minutes"`, `timeout: "20 minutes"`. Mark and sweep stay in the
     same step on purpose (section 6.1), and the oid list never becomes a step result (it
     can exceed 1 MiB: 65 bytes per oid is about 16,000 oids). The step returns only counts.
  2. `save state`: write `.gc/state/...` and `.gc/runs/<run>/<hash>.json`.
- Good: per-instance status in the dashboard and through `GcRepo.get(id).status()`;
  de-duplication by ID; step retries; a concurrency cap that is one config line; durable
  across deploys (an instance resumes on the deployment it started on).
- Weak: Workflows support is new in Void (1.13.0, 2026-12-03); one more billed dimension
  (steps, free at these volumes); the deploy token may need Account Settings: Read; the
  saved report becomes many small files.

### Cost

Containers and Durable Objects from the cost script's formulas and prices, plus 15 s of
fresh-sandbox overhead per mark (today's single sandbox has none). "Active" is the share of
repos that are due in a given week; the cost script assumes every typical repo is active
(20 pushes a month). Only the (c) column gives inactive repos one fallback mark every 30
days; the (a) and (b) columns leave it out, so at 10% active they look cheaper than they
would with the same fallback. USD per
month.

|  Repos | Active | B9 weekly full pass (cannot finish today) | (a) Queue | (b) per push | (c) recommended | (c) container-hours |
| -----: | -----: | ----------------------------------------: | --------: | -----------: | --------------: | ------------------: |
|    100 |   100% |                                     $0.00 |     $0.00 |        $0.45 |           $0.00 |                   9 |
|    100 |    10% |                                     $0.00 |     $0.00 |        $0.00 |           $0.00 |                   3 |
|  1,000 |   100% |                                     $1.30 |     $1.80 |       $10.94 |           $1.80 |                  90 |
|  1,000 |    10% |                                     $1.30 |     $0.00 |        $0.45 |           $0.08 |                  28 |
| 10,000 |   100% |                                    $19.50 |    $37.06 |      $140.97 |          $37.06 |                 903 |
| 10,000 |    10% |                                    $19.50 |     $1.80 |       $10.94 |           $7.05 |                 278 |

- Queue operations for (a) and Workflows steps and requests for (c) stay inside the
  included amounts in every row (10,000 typical repos: about 130,000 queue operations or
  130,000 steps a month against 1,000,000 and 500,000 included). (b) pays $0.80 for steps
  at 10,000 active repos.
- The jump from $19.50 to $37 at 10,000 typical repos is the fresh sandbox overhead plus a
  $12.50 Durable Objects GB-second step (the cost script rounds up to whole millions). If
  V4 measures 3 s instead of 15 s, (c) drops to about $25.
- Artifacts operations for GC (token mint 0.2 plus one clone per mark, plus one list call
  per 200 repos) are unchanged by the scheduler: about $7.83 a month at 10,000 typical
  repos before the free 10,000, and about $2.43 at 10% active.
- Time for a full pass at 75 s per repo: 100 repos 0.1 h, 1,000 repos 0.8 h, 10,000 repos
  8.3 h at concurrency 25 (20.8 h at 10). Concurrency changes elapsed time, not cost.

The calculation is `gc_scale_cost.py` in this session's scratchpad (not committed); it
reuses the cost estimate's formulas.

## 6. Safety

### 6.1 The grace-period race

B9's rules stay as they are: 14 day grace on R2 `LastModified`, the batch route asks for a
re-upload of objects older than 13 days, the sweep HEADs each candidate and skips it if it
became young, copy to `.trash/` before delete, and no sweep without a mark.

New constraint that parallel and durable runs make visible: **the sweep must start within
one day of the mark that fed it.** R8's argument covers a push whose LFS batch ran at time T
and an object then younger than 13 days: it stays younger than 14 days until T plus 1 day.
If a mark at M is used by a sweep at S, a push between M and S that newly references an
old unreferenced object is safe only if S minus T is under 1 day. Today mark and sweep run
seconds apart in one loop. A Workflow that saved the mark in one step and swept in a later
step could, after retries or a long concurrency queue, sweep days later with a stale list.
Hence: mark and sweep in one step, and the sweep refuses a reference list older than 1 hour
(a cheap check that also protects against future refactors). Trash keeps the worst case
recoverable for 30 days either way.

Other races:

- Two instances for one repo: prevented by the instance ID per run date. Overlap across
  days (a slow instance still running when the next planner starts) is harmless because the
  sweep is idempotent (a missing source is skipped), but the planner also skips repos whose
  state says `running` with a start time under 1 hour old.
- Dirty tracking can only skip work, never add deletions: a repo that is wrongly considered
  clean keeps its garbage longer. The 30 day fallback bounds that.

### 6.2 Fresh sandbox per repo (security batch B)

- Each instance calls `getSandbox("gc-" + <instance ID hash>, { enableInternet: true })`
  and destroys it in `finally`, so no files, git config or processes carry over from one
  repo to another, and a compromised clone of one repo cannot read another repo's token.
- The only credential in the container stays one 10 minute read token for one repo, passed
  in `env`. Token scrubbing in `gc-run.ts` stays.
- A crashed instance can leave a container running until `inactivityTimeoutMs` (default 10
  minutes). Set it to the mark timeout plus a margin so an orphaned container stops soon.
- Unchanged: `enableInternet: true` (R8 question 8). Batch B's digest pinning of the
  Dockerfile's `FROM` and `COPY --from` is independent and can ship first.

### 6.3 Failure handling

| Failure                                      | What happens                                                                                               |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `gc-mark` fails, times out or prints garbage | No sweep (B9 rule). Step retries twice; then the instance fails, state gets `failures + 1`, repo stays due |
| Sandbox start hits a usage limit             | `SandboxLimitError`: the step throws and retries after its delay                                           |
| Artifacts says the repo is gone (404)        | Orphan: sweep with an empty reference list, no container (B9 rule)                                         |
| Repo list or R2 listing fails in the planner | Planner logs and exits; nothing is started; next week retries. Partial lists are not used for orphans      |
| Planner dies after starting some batches     | Started instances run; a rerun skips them (`10405`) and starts the rest                                    |
| A repo fails 3 weeks running                 | Shown in the report and the MCP tool; operator looks at the logs                                           |
| State write fails after a sweep              | Repo stays due and is marked again next week (wasted work, no harm)                                        |

## 7. What changes in B9

- `crons/gc.ts`: from "run everything for 10 minutes" to "plan and start instances". Same
  schedule (Sunday 03:00 UTC), same `GC_MODE`.
- `server/services/gc-run.ts`: the loop goes away. `markRepo` and the per-repo body become a
  function that runs one repo with injected deps (unit tested with fakes, as now). New pure
  functions: `isDue(state, repo, now)` and `planRun(repos, states, now, cap)`.
- `server/services/gc.ts`: `discoverRepos` uses the REST list (with `last_push_at`) instead
  of `getRepo` per R2 prefix; the sweep report gains the oldest young unreferenced
  object's `LastModified` for `revisit_at`; the sweep takes the mark time and refuses one
  older than 1 hour.
- `workflows/gc-repo.ts`: new. `void.config.ts`: `cloudflare.workflows` entry with
  `concurrency.limit` and a short retention (completed instances: 7 days is enough).
- LFS batch route (`server/services/lfs.ts`): sets `upload_due_at`, never failing the batch.
- The saved report (M6, `gc_last_report`): one file per repo under `.gc/runs/<run>/`, and
  the planner writes `.gc/runs/<run>/plan.json` (counts: due, started, skipped, why). The
  MCP tool reads the latest plan and summarises the per-repo files. `LAST_REPORT_KEY` stays
  as the planner's summary so the tool keeps working during the change.
- Operator routes and `scripts/gc.ts` are unchanged; an optional "start GC for this repo
  now" admin action becomes one `create()` call.
- Docs: README "Garbage collection", SPEC D5 (scheduling part), DECISIONS, a FINDINGS
  section with V1 to V5, and a stack note on Void Workflows.

## 8. Build steps (one PR each)

1. **Sandbox hardening (security batch B, without the per-repo sandbox).** Pin the
   Dockerfile's base images by digest, rebuild, re-pin. Needs Docker and a deploy.
2. **Research spike R9 (throwaway, `lfsx-test-` resources).** V1: does the REST list's
   `last_push_at` change after a push through hoard and after one straight to Artifacts?
   V2: does `getSandbox` work inside a Void Workflow step on a deployed throwaway Worker?
   V3: what `max_instances` does Void 1.13.x generate for the sandbox container? V4: time a
   fresh sandbox start and `gc-mark` for a small repo, five runs. V5: does a Workflow with
   `concurrency.limit` deploy with hoard's current deploy token? Record in FINDINGS.
3. **Per-repo unit and state, still in the cron.** Extract `runOneRepo`, add `.gc/state/`,
   `isDue`, `planRun`, the 1 hour mark-age check, `revisit_at`, the REST-list discovery,
   and a fresh sandbox per repo inside today's loop. Behaviour: same weekly cron, but it
   now spends its 10 minutes on due repos first. Unit tests with fakes. Ships value alone.
4. **Upload marker in the LFS batch route.** `upload_due_at`, never failing the batch.
   Unit tests for "first upload sets it, later ones do not move it, an R2 error is ignored".
5. **Workflow fan-out.** `workflows/gc-repo.ts`, the planner calling `createBatch`, the
   concurrency limit, instance IDs, per-repo reports and the M6 tool change. Integration
   run against a throwaway Worker with three repos, in report mode. Needs a deploy.
6. **Turn on and measure.** Deploy, read one report-mode run, compare container-hours with
   section 5, then the operator flips `GC_MODE` as B9 planned. Update the cost estimate.

## 9. Questions for the operator

1. Accept option (c), cron plus one Workflow per due repo, over (a) cron plus Queue? (a) is
   about as simple; (c) adds per-repo status and de-duplication but depends on Void's
   week-old Workflows support.
2. Is a 30 day full-pass fallback right, or should every repo be marked weekly regardless
   (simpler, about $37 a month at 10,000 typical repos instead of about $7 at 10% active)?
3. Concurrency: start with 10 (a 10,000 repo pass in about 21 hours), or 25 (about 8 hours)?
   This also bounds load on Artifacts.
4. Deploy token: Void may need Account Settings: Read for Workflow settings (V5). OK to add
   it if needed?
5. Keep the dirty state in R2 under `.gc/state/` (no new resource), or would you rather have
   a KV namespace or D1 table for it?
6. Event subscriptions: agree to leave Artifacts `pushed` events out while they are
   per-repo only?
7. One state key per repo with two writers (simplest), or a separate upload-marker key so
   each key has one writer (section 4)?
