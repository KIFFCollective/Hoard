# Security Review: Garbage Collection Core (Area 4a of 5)

**File:** `server/services/gc.ts` (501 lines)
**Supporting files read:** `server/services/gc-policy.ts`, `server/services/presign.ts`, `server/services/admin-auth.ts`, `server/names.ts`

---

## Finding 4a-1: Grace period can be set below 14 days by authenticated caller

- **Severity:** medium
- **Location:** `gc.ts:467-471` (route handler), `gc.ts:88-96` (`chooseGraceMs`)
- **What an attacker needs:** The GC token (same auth as all GC routes).
- **Description:** The `grace_seconds` query parameter in the request body lets the caller override the 14-day default. The minimum is 1 day (86,400 seconds), or 1 second if `allow_short_grace` is also set to `true`. An authenticated caller could sweep objects older than 1 day, which means a push that landed yesterday would be treated as garbage.
- **Concrete exploit scenario:** An attacker with the GC token calls `POST /gc/repos/:namespace/:name/sweep` with `{ "referenced": [], "grace_seconds": 86400 }`. All objects in the repo older than 24 hours are moved to trash, including objects that were legitimately uploaded yesterday. The objects are restorable, but if the attacker also calls `handleRestore` with different OIDs, the real objects stay in trash and the attacker has effectively caused data loss.
- **Suggested fix:** Enforce a server-side minimum grace period (e.g., 7 days) that cannot be bypassed, even with `allow_short_grace`. Reserve the bypass only for test harnesses that run outside the HTTP API.

## Finding 4a-2: Error messages in sweep report returned to caller

- **Severity:** low
- **Location:** `gc.ts:258`
- **What an attacker needs:** The GC token.
- **Description:** When `moveToTrash` throws inside the sweep loop, the raw error message is stored in `report.failure` and returned to the caller as JSON (line 258). The current error strings from `presign.ts` are simple (e.g., "R2 copy failed with status 500"), but they are not sanitised. If R2 ever returns a richer error (e.g., including internal request IDs or bucket metadata), that would be echoed back.
- **Concrete exploit scenario:** A caller triggers a sweep that hits an R2 error containing an internal request ID or bucket name. The response body includes the full error string, leaking operational details.
- **Suggested fix:** Map known R2 error codes to generic messages. Do not pass `error.message` directly into the report; use a lookup table or a fixed set of failure reasons.

## Finding 4a-3: No rate limiting on GC endpoints

- **Severity:** low
- **Location:** `gc.ts:401-500` (all four route handlers)
- **What an attacker needs:** The GC token.
- **Description:** The GC endpoints are protected by token auth but have no rate limiting. A single authenticated caller can trigger unlimited sweeps, each of which lists all objects in a repo (potentially thousands of pages), calls `statObject` on every candidate, and performs copy+delete operations. R2 charges per operation, so a flood of sweep requests can generate significant cost.
- **Concrete exploit scenario:** An attacker with the GC token fires concurrent `POST /gc/repos/:namespace/:name/sweep` requests with empty `referenced` arrays for many repos. Each sweep lists every object, checks each against the (empty) reference list, and attempts to move everything to trash. The resulting R2 traffic generates high API costs.
- **Suggested fix:** Add a simple rate limiter (e.g., max 1 sweep per repo per minute) at the route level, or require a per-request rate-limit token.

## Finding 4a-4: Orphan repo status exposed through list endpoint

- **Severity:** low
- **Location:** `gc.ts:401-405` (`handleListRepos`), `gc.ts:305-328` (`discoverRepos`)
- **What an attacker needs:** The GC token.
- **Description:** `handleListRepos` returns every repo that has objects in R2, including the `exists` flag that indicates whether Artifacts still knows about it. An `exists: false` value means the repo was deleted from Artifacts but its objects remain in R2 (an "orphan"). This gives an attacker a map of which repos have been deleted but still hold data.
- **Concrete exploit scenario:** An attacker calls `GET /gc/repos` and sees a list of orphan repos. They can then target those repos for further GC actions or try to restore objects from trash, potentially recovering data from repos the user believed were fully removed.
- **Suggested fix:** Either remove the `exists` field from the response, or gate it behind a separate, higher-privilege auth token.

## Finding 4a-5: Sort comparator does not return 0 for equal elements

- **Severity:** info
- **Location:** `gc.ts:216`
- **What an attacker needs:** None (cosmetic).
- **Description:** The sort at line 216 uses `(a, b) => (a.oid < b.oid ? -1 : 1)`, which returns `1` when `a.oid === b.oid` instead of `0`. This violates the comparator contract (the result should be negative, zero, or positive). In practice it is harmless because OIDs are SHA-256 hashes and are always unique, so the equality case never occurs.
- **Suggested fix:** Change to `(a, b) => (a.oid < b.oid ? -1 : (a.oid > b.oid ? 1 : 0))` for correctness.

---

## What was checked and found sound

1. **Reference marking / OID validation.** `parseOidLines` (line 68-77) and `parseOidArray` (line 80-84) both validate every OID against `isValidOid` (`/^[0-9a-f]{64}$/`). Invalid lines or non-string array items cause an immediate throw or null return. No injection of repo names or OIDs into keys is possible.

2. **Namespace and repo name validation.** All route handlers call `checkNames` (line 382-387), which delegates to `isValidNamespace` and `isValidRepoName` from `names.ts`. The regex patterns (`/^[A-Za-z0-9][A-Za-z0-9._-]{1,62}$/` for namespace, `/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/` for repo) exclude `/` and other path-traversal characters. Keys built from these values cannot escape their intended prefix.

3. **Race between sweep and uploads.** `moveToTrash` (line 172-200) performs a `statObject` check immediately before each copy+delete (line 183-184). If the object was re-uploaded (resetting LastModified), the grace-period check fails and the move is skipped. This is the documented "race 3" defence.

4. **Grace period by LastModified.** `isOlderThan` (from `gc-policy.ts:30-32`) compares `now - lastModified >= graceMs`. `selectCandidates` (line 102-123) only marks objects as candidates if they are older than the grace period. The default grace is 14 days (`gc-policy.ts:10`), and the minimum is 1 day unless `allow_short_grace` is true (line 94).

5. **Restore correctness.** `restoreObjects` (line 270-289) copies from `.trash/namespace/repo/oid` back to `namespace/repo/oid`. It checks that the source exists before copying (line 280). The copy operation gives the restored object a fresh LastModified, so it is protected by the grace period again. OIDs are validated by `parseOidArray` before any key is constructed.

6. **Report vs sweep switch.** The two modes use separate routes (`/report` and `/sweep`), not a body parameter. Line 238 returns early for report mode without touching any objects. There is no risk of a typo in the body switching modes.

7. **Unbounded loops and listing.** `listAllEntries` (line 126-135) paginates through R2's `listObjectEntries`, which is bounded to 1,000 keys per page. `sweepRepo` (line 243-263) limits moves with both `maxMoves` (default 1,000) and `maxSweepMs` (default 1 hour). `discoverRepos` iterates over R2 listing results, which are bounded.

8. **Error logging does not leak tokens or keys.** `runGcAction` (line 374) logs `error.message` to stderr but never includes the auth token or R2 credentials. The JSON log in `moveToTrash` (line 189-198) includes repo, oid, size, last_modified, and trash key -- no secrets.

9. **Auth separation.** `runGcAction` uses `checkAdminAuth` with `settings.gcToken` (line 363), not `ADMIN_TOKEN`. The comment on line 355-356 confirms GC routes never accept the admin token and admin routes never accept the GC token.

10. **Body parsing is safe.** `readBody` (line 389-398) rejects non-objects and non-JSON. All parsed fields are validated through dedicated functions (`parseOidArray`, `chooseGraceMs`). No raw user data is interpolated into keys, commands, or SQL.

11. **Trash prefix cannot collide with repo data.** `gc-policy.ts:24` defines `TRASH_PREFIX = ".trash/"`. The namespace regex requires the first character to be `[A-Za-z0-9]`, so no valid namespace starts with `.`. The trash directory can never be mistaken for a repo.

12. **`listChildNames` skips trash.** Line 339 explicitly excludes `${name}/ === TRASH_PREFIX` when walking R2 prefixes, so the discovery process never recurses into the trash directory.

13. **Constant-time token comparison.** `admin-auth.ts:24-31` hashes both tokens with SHA-256 before XOR comparison, ensuring the comparison always takes the same time regardless of input.
