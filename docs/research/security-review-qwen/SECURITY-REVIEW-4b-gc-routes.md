# Security Review Area 4b: GC Routes and Cron

**Scope:** `routes/gc/` (5 files), `crons/gc.ts`, `server/services/gc-policy.ts`, `server/services/gc-run.ts` (168 lines), plus `server/services/gc.ts` (the service layer the routes call), `server/services/admin-auth.ts` (auth used by GC routes), `server/settings.ts` (GC_TOKEN wired in).

---

## Findings

### Finding 1 — R2 error details may leak into logs on sweep failure

- **Severity:** low
- **File:** `server/services/gc.ts` line 258
- **What an attacker needs:** GC_TOKEN authentication.
- **Description:** When `moveToTrash` fails inside `sweepRepo`, the raw error message from the R2 API call (`copyObject` / `deleteObject`) is stored in `report.failure` and later emitted in two places:
  - `gc.ts` line 259: `console.error(\`gc ${namespace}/${repo}: ${report.failure}\`)`
  - `gc-run.ts` line 165 (inside `logReport`): the `failure` field from `SweepReport` is logged as part of the per-repo JSON line.

  R2 API errors can include request IDs, internal endpoint addresses, and other infrastructure metadata.

- **Exploit scenario:** An authenticated caller triggers a sweep on a repo whose objects are locked or in a state that causes R2 to return an error. The subsequent log line reveals internal R2 error details.
- **Suggested fix:** Sanitise the error message before storing it in `report.failure` — strip or truncate request IDs and endpoint URLs. Alternatively, map known R2 error codes to generic messages.

### Finding 2 — `runGcAction` error handler logs raw error messages

- **Severity:** low
- **File:** `server/services/gc.ts` line 374
- **What an attacker needs:** GC_TOKEN authentication.
- **Description:** The error handler in `runGcAction` logs the full error message:
  ```typescript
  console.error(`gc ${label}: ${error instanceof Error ? error.message : "error"}`);
  ```
  Errors from `sweepRepo` and `restoreObjects` originate from R2 API calls and may contain infrastructure details (endpoint URLs, request IDs).
- **Exploit scenario:** Same as Finding 1 — triggers via an authenticated sweep/restore on a repo that causes an R2 error.
- **Suggested fix:** Apply the same sanitisation as Finding 1, or use a generic message template with a numeric error code instead of the raw message.

### Finding 3 — No rate limiting on GC routes

- **Severity:** low
- **File:** All five route handlers in `routes/gc/`
- **What an attacker needs:** GC_TOKEN authentication.
- **Description:** There is no rate limiting between requests. An authenticated caller can fire repeated sweep, restore, or list requests. While `MAX_MOVES_PER_CALL` (1000) bounds individual sweep/restore operations and `MAX_REFERENCED_OIDS` (500 000) bounds body size, repeated calls can still generate significant R2 API costs. `handleListRepos` calls `discoverRepos`, which lists all R2 prefixes and calls the Artifacts API for every repo — a single call can be expensive.
- **Exploit scenario:** An attacker with GC_TOKEN floods the `/gc/repos` endpoint, causing repeated full-discovery scans of all repos and Artifacts API calls. This increases R2 and API costs for the account.
- **Suggested fix:** Add a simple rate limit (e.g., per-IP or per-token sliding window) on the GC routes, or at minimum document the expected cost and add a request budget in `runGcAction`.

### Finding 4 — `grace_seconds` override allows sweeping younger objects

- **Severity:** info
- **File:** `server/services/gc.ts` lines 467-472, `gc-policy.ts` line 88-96
- **What an attacker needs:** GC_TOKEN authentication.
- **Description:** The `handleSweep` route accepts a `grace_seconds` body parameter that lets callers lower the grace period from the default 14 days down to `MIN_GRACE_MS` (1 day), provided they also send `allow_short_grace: true`. An authenticated caller can sweep objects as young as 1 day old instead of the default 14-day protection.
- **Exploit scenario:** An attacker with GC_TOKEN sweeps a repo with `grace_seconds: 86400` (1 day), moving objects that the default policy would protect for 13 more days. The objects are restorable for 30 days from trash, so data loss is limited.
- **Suggested fix:** This is a deliberate design choice for operational flexibility. If the risk is unacceptable, remove the `grace_seconds` override and only allow the default 14-day grace.

---

## What was checked and found sound

1. **GC_TOKEN authentication on every GC route.** All five route files (`index.ts`, `sweep.ts`, `restore.ts`, `report.ts`, `objects.ts`) route through `runGcAction`, which calls `checkAdminAuth` with `settings.gcToken`. The auth function (`admin-auth.ts`) uses constant-time comparison, rejects tokens shorter than 32 characters (returning "misconfigured"), and only accepts Bearer scheme. GC_TOKEN and ADMIN_TOKEN are separate values with no cross-authentication.

2. **Sweep vs report separation.** The sweep and report routes are separate HTTP endpoints (`POST /sweep` vs `POST /report`), not a body flag. This prevents a dry-run route from accidentally becoming a sweep via a body parameter. The code comment at `gc.ts` lines 445-447 explicitly states this design.

3. **GC_MODE default is safe.** In `crons/gc.ts` line 18: `mode: env.GC_MODE === "sweep" ? "sweep" : "report"`. Anything other than the exact string `"sweep"` defaults to `"report"` (dry run). The cron is safe by default.

4. **Unbounded work is bounded.** The cron run (`gc-run.ts`) has multiple limits:
   - `MARK_BUDGET_MS` (10 minutes): stops processing new repos after 10 minutes.
   - `MARK_TIMEOUT_MS` (5 minutes): each repo's mark step times out.
   - `MAX_SWEEP_MS` (1 hour): each sweep operation is time-limited.
   - `MAX_MOVES_PER_CALL` (1000): each sweep/restore moves at most 1000 objects.
   - `MAX_REFERENCED_OIDS` (500 000): body size is bounded.
   - The sandbox is destroyed in a `finally` block regardless of outcome.

5. **No tokens or keys in logs.** Token redaction in `gc-run.ts` `markRepo` (lines 86, 93) replaces the token with `[token]` in both stderr and error messages. The `console.log` entries in `gc.ts` (gc-move, gc-restore, gc-candidate) only log repo names, OIDs, sizes, timestamps, and trash keys — none of which are secrets. The `logReport` function in `gc-run.ts` logs counts and bytes, not secrets.

6. **Input validation on all path parameters.** `isValidNamespace` and `isValidRepoName` use strict regex patterns (`/^[A-Za-z0-9][A-Za-z0-9._-]{1,62}$/` and `/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/`) that reject `/` characters, preventing path traversal. OIDs are validated as 64 lowercase hex characters.

7. **Trash prefix collision protection.** `TRASH_PREFIX` is `.trash/` and the leading `.` can never start a namespace (per `names.ts` validation), so trash objects never collide with live repo data. The trash is also explicitly skipped in `listChildNames` (`gc.ts` line 339).

8. **Race condition handling in sweep.** `moveToTrash` re-stat's the object before moving (gc.ts lines 182-184). If the object was re-uploaded since the listing, its `LastModified` is fresh and it is skipped. This prevents accidentally sweeping a recently-reuploaded object.

9. **Sweep stops on first failure.** In `sweepRepo` (gc.ts lines 256-262), the first failed move sets `report.failure` and breaks the loop, preventing cascading failures during an outage.

10. **Restore validates source existence.** `restoreObjects` (gc.ts lines 270-289) checks each source object with `statObject` before copying, and reports missing objects separately. No blind copies.

11. **Orphan handling is safe.** Repos that Artifacts says don't exist (404) are swept with an empty reference set (`gc-run.ts` lines 115-116), meaning all old objects are candidates. This is the intended behaviour — an orphan has no refs to protect anything.

12. **`parseOidLines` rejects garbled output.** In `gc.ts` lines 68-77, any line that is not a valid OID causes the entire reference list to be rejected. A garbled mark step means no references, which means all old objects become candidates — the safest outcome.

13. **GC_TOKEN never reaches the sandbox.** The `GC_READ_TOKEN` is passed as an environment variable to the sandbox container (`gc-run.ts` line 82), never on the command line, and is redacted if it leaks in stderr.
