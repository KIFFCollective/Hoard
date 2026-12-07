# Hoard security review: verified findings

Checked against `main` at `6bd313c` (M6, includes the MCP routes M1 to M6). Source: the
seven `SECURITY-REVIEW-*.md` reports from the Qwen 3.6 35B read-only review. Every finding
was checked by opening the cited code. Line numbers below are for current `main`.

**Totals: 31 findings. 3 CONFIRMED, 8 PARTLY, 20 FALSE POSITIVE.**
After re-ranking: 1 medium, 4 low, the rest info or nit. Nothing high or critical.

The reports also invent details. Part 5 claims a default Infisical host of
`api.unified.ai` (the real default is `https://app.infisical.com/api`,
`scripts/secrets.mjs:43`), says `scripts/gc.ts` reads `GC_MODE` with a default of
`disabled` (it does not read `GC_MODE` at all; the Worker default is `"report"`,
`env.ts:49`), and mentions a 5 minute presigned URL in `scripts/gc.ts` (there is none).
Part 4a says the shortest grace is 1 day. In fact it is 1 second when
`allow_short_grace` is set, which makes that finding worse than reported, not better.

## 1. Every finding

| ID | Claim (short) | Verdict | Real severity | Evidence on main |
|---|---|---|---|---|
| 1-1 | Expired-token 401 says `Basic`, should say `Bearer` | FALSE POSITIVE | none | `Basic` is right: git credential helpers send Basic, and hoard accepts it (`server/services/token-expiry.ts:152`). A Bearer challenge would stop git from prompting. |
| 1-2 | Expiry label regex has no upper bound | FALSE POSITIVE | none | The label can only turn a request into a 401. A far-future label just leaves the decision to Artifacts (`token-expiry.ts:6-10`, `:174-183`). |
| 1-3 | `tokenFromAuthorization` accepts any Bearer value | FALSE POSITIVE | none | The value is only matched against a regex. Artifacts makes the real decision. |
| 1-4 | `redactArtifactsTokens` regex is broad | FALSE POSITIVE | none | Over-redaction is the safe direction for a log scrubber (`server/redact.ts:18`). |
| 1-5 | Query string logged in proxy trace | PARTLY | info | Real: `server/services/git-proxy.ts:88` and `:110` log `url.search`. But git only sends `?service=git-upload-pack` and similar. A secret appears only if a client puts one in the query. |
| 1-6 | `checkAccountId` called twice | FALSE POSITIVE | none | Not a security issue (the report says so too). A bad `ACCOUNT_ID` gives a 500, which is correct. |
| 2-1 | Batch cap of 1000 objects amplifies R2 HEAD load | PARTLY | low | Real cap: `server/services/lfs.ts:24`. But the HEADs only run after the Artifacts access check passes (`lfs.ts:208-227`), so the caller needs a valid token for that repo. They could get the same load with ten batches of 100. It stays under the 10,000 subrequest limit. |
| 2-2 | Download errors leak object existence and size | FALSE POSITIVE | none | Needs read access to the repo, which can already download every object. The LFS protocol requires the 404 and 422 answers (`lfs.ts:126-129`). |
| 2-3 | Presigned PUT valid for 15 minutes | FALSE POSITIVE | none | The PUT is signed with the SHA-256 checksum header (`lfs.ts:186`, `presign.ts`). A leaked URL can only upload the exact bytes the OID names, so it does no harm. (A leaked GET URL exposes one object for 15 minutes. That is accepted LFS practice.) |
| 2-4 | Authorization forwarded to Artifacts unredacted | FALSE POSITIVE | none | It is sent over HTTPS to the service that issued the token. That is how the access check works (`server/services/artifacts-access.ts:300-303`). |
| 2-5 | No rate limiting on batch | PARTLY | info | True that there is none. Only callers with a valid token reach R2. This is the same theme as 4a-3 and 4b-3 (batch D). |
| 3-1 | copy-from-parent uses a reused parent name | FALSE POSITIVE | none | This is documented (`server/services/admin.ts:766-768`) and needs `ADMIN_TOKEN`. Objects are content-addressed, and every object in R2 arrived through a checksum-signed PUT or a copy of one, so a "new" parent can't supply malicious bytes under an OID. The worst case is extra unreferenced objects, which GC removes. |
| 3-2 | Orphaned repo after a partial fork or create | FALSE POSITIVE | none | This is a documented tradeoff, and the 502 tells the operator exactly how to finish (`admin.ts:289-295`, `:731-748`). It needs `ADMIN_TOKEN`. |
| 3-3 | No rate limit on token minting | FALSE POSITIVE | none | Whoever holds `ADMIN_TOKEN` already controls every repo, so a rate limit adds nothing. Minted tokens can be revoked per repo. |
| 4a-1 | `grace_seconds` lets a caller sweep young objects | PARTLY | **medium** (raised) | Worse than reported. With `allow_short_grace: true`, the floor is **1 second**, not 1 day (`server/services/gc.ts:88-95`). The production HTTP route accepts that flag (`gc.ts:472`). It also takes a caller-supplied `referenced` list (`gc.ts:466`). So anyone holding `GC_TOKEN` can trash every LFS object of any repo, including uploads from seconds ago. The objects can be restored from `.trash/` for 30 days. The flag exists only for `scripts/b9-integration.sh`. Not reachable from MCP (`server/services/mcp.ts:14`). The report's "restore different OIDs" scenario makes no sense. |
| 4a-2 | Raw R2 error text returned in the sweep report | FALSE POSITIVE | none | The R2 errors are fixed strings plus an HTTP status (`server/services/presign.ts:186`, `:213-214`, `:250`). Only the `GC_TOKEN` holder sees them. |
| 4a-3 | No rate limiting on GC routes | PARTLY | info | True, but `GC_TOKEN` is required and each call is capped by `MAX_MOVES_PER_CALL` and `MAX_REFERENCED_OIDS`. Batch D. |
| 4a-4 | List endpoint exposes orphan status | FALSE POSITIVE | none | The `exists` flag is what orphan GC needs (`gc.ts:296-298`). The caller is an operator and gains no power from it. |
| 4a-5 | Sort comparator never returns 0 | CONFIRMED | nit (not security) | `gc.ts:216`. Harmless, because keys under one prefix are unique. |
| 4b-1 | R2 error details in sweep logs | FALSE POSITIVE | none | Same strings as 4a-2, and they go only to the operator's Worker logs. The saved report leaves error text out on purpose (`server/services/gc-run.ts:78-80`). |
| 4b-2 | `runGcAction` logs raw error messages | FALSE POSITIVE | none | Same strings, logs only. The HTTP answer is generic (`gc.ts:379-380`). |
| 4b-3 | No rate limiting on GC routes | PARTLY | info | Duplicate of 4a-3. One `GET /gc/repos` makes one Artifacts call per repo (`gc.ts:321`), bounded by the number of repos. |
| 4b-4 | `grace_seconds` override (rated info) | PARTLY | medium (merged into 4a-1) | Same issue as 4a-1. This report also misses the 1 second floor. |
| 4c-1 | GC container has full internet access | PARTLY | low | Documented and approved (`crons/gc.ts:27-28`). The cited path is wrong: repo names are validated (`gc.ts:317-319`). The real path is hostile repo content attacking git or git-lfs during `git clone --mirror`. Such an attack would get that repo's 10 minute read token, plus more because the sandbox is reused across repos (see C-1). |
| 4c-2 | Base image not pinned by digest | CONFIRMED | low | `sandbox/Dockerfile:9`. Matters only when the image is rebuilt: the deployed image is pinned by digest (`void.config.ts:40`). Already tracked in `docs/TODO.md:44`. |
| 4c-3 | Sandbox shim image not pinned by digest | CONFIRMED | low | `sandbox/Dockerfile:15`. Same as 4c-2: matters only on a rebuild. |
| 4c-4 | Remote URL could be injected into the script | FALSE POSITIVE | none | The report itself concludes it is sound. The URL is built from validated names (`crons/gc.ts:24`) and passed as an argv array (`gc-run.ts:145`). |
| 4c-5 | Token in `GIT_CONFIG_*` env | FALSE POSITIVE | none | The report itself concludes it is adequate (`scripts/gc-mark.sh:28-34`). |
| 5-1 | `scripts/gc.ts` prints the server's response text | FALSE POSITIVE | none | It prints 300 characters of hoard's own JSON error (`scripts/gc.ts:56`) to the operator's terminal. Those errors hold no secrets (`gc.ts:371-380`). |
| 5-2 | `secrets.mjs` prints Infisical response text | FALSE POSITIVE | none | It shows 200 characters of Infisical's error message (`scripts/secrets.mjs:116`). The claim that `adopt` echoes secret values is not in the code: values go to `void secret put` through stdin (`secrets.mjs:425`). |
| 5-3 | `INFISICAL_API_URL` not domain-checked | FALSE POSITIVE | none | The default host is invented (the real default is `app.infisical.com`, `secrets.mjs:43`). Anyone who can set the operator's env vars already has the credentials stored in that env. |

## 2. Re-ranked (CONFIRMED and PARTLY only)

| Rank | ID | Severity | One line |
|---|---|---|---|
| 1 | 4a-1 (+4b-4) | medium | `GC_TOKEN` plus `allow_short_grace` can trash every LFS object of any repo in one call. |
| 2 | 4c-1 | low | The GC clone of untrusted repo content runs with internet access. Accepted, but it gets worse with C-1. |
| 3 | 2-1 | low | The batch cap of 1000 is 10x what git-lfs sends. Needs a valid token. |
| 4 | 4c-2 | low | Dockerfile base image pinned by tag only (rebuild-time risk). |
| 5 | 4c-3 | low | Dockerfile shim image pinned by tag only (rebuild-time risk). |
| 6 | 2-5, 4a-3, 4b-3 | info | No rate limiting on authenticated routes. |
| 7 | 1-5 | info | Git proxy logs the query string. |
| 8 | 4a-5 | nit | Sort comparator. |

## 3. Missed by the review (mine, in the files it covered)

- **C-1 (low): the GC sandbox is reused across repos within one run**
  (`server/services/gc-run.ts:177`, `sandbox ??= await deps.getSandbox()`). Suppose a
  repo's content compromises git or git-lfs in the container. The attacker could then
  persist there for the rest of the run, read later repos' `GC_READ_TOKEN`, or replace
  `/usr/local/bin/gc-mark` so that it exits 0 with no output. An empty list passes
  `parseOidLines`. In sweep mode, that trashes every object older than 14 days in each
  later repo. Anyone with a write token for one repo can control that repo's content.
- **C-2 (low): nothing rebuilds the sandbox image for security updates.** git and
  git-lfs are frozen at image build time. The TODO only rebuilds when Void's SDK changes
  (`docs/TODO.md:42`). Both 4c-1 and C-1 depend on git being patched.
- **C-3 (info): the git proxy follows redirects** (`server/services/git-proxy.ts:98`, default
  `redirect: "follow"`). The access check uses `redirect: "manual"`
  (`artifacts-access.ts:302`). If Artifacts ever answered with a redirect, the Worker
  would follow it and might carry the caller's `Authorization` header. Passing the 3xx
  through unchanged fits the "passthrough" design better. Test this against Artifacts
  before changing it (AGENTS: don't guess).
- **C-4 (info): the LFS batch body is parsed before the access check** (`lfs.ts:197-204`). It
  has to be, because the scope depends on `operation`. An unauthenticated caller can make
  the Worker parse a large JSON body before getting a 422 or 401. This is bounded by
  Workers' CPU and body limits. An optional `content-length` cap would close it.

**MCP:** 4a-1 does not apply to MCP, because there is no sweep or restore tool
(`mcp.ts:14`). The lack of rate limiting (batch D) also applies to `/mcp`. The other
confirmed findings do not touch MCP code.

## 4. Fix batches (one PR each)

### Batch A: lock the short-grace escape hatch (medium; 4a-1, 4b-4)
- Accept `allow_short_grace` on the HTTP route only when a new Worker setting such as
  `GC_ALLOW_SHORT_GRACE` (`oneOf(["false","true"]).default("false")`) is `"true"`.
  Otherwise refuse any grace below `MIN_GRACE_MS`. A cleaner alternative is to apply
  the 1 day floor everywhere on the Worker, and run `b9-integration.sh` against a
  `lfsx-test-` Worker that has the setting on.
- Change: `chooseGraceMs` in `server/services/gc.ts:88-96`, the call at `:472`, plus
  `env.ts`, `server/settings.ts`, unit tests, README "Garbage collection", and a
  DECISIONS entry. Optionally, also refuse a sweep whose `referenced` list is empty for
  a repo Artifacts still has, unless an explicit flag is set.
- Needs the maintainer: this is a design change (new env var), and the integration test
  workflow changes with it.

### Batch B: GC sandbox hardening (low; 4c-1, 4c-2, 4c-3, C-1, C-2)
- Pin both `FROM` and `COPY --from` in `sandbox/Dockerfile:9,15` by digest. Rebuild,
  and re-pin `void.config.ts:40`.
- Use a fresh sandbox for each repo: get it inside the loop and destroy it in `finally`
  (`gc-run.ts:177`, `:191-193`). Tradeoff: a container start for each repo eats into
  the 10 minute `MARK_BUDGET_MS`, so fewer repos fit in one run. Measure it, or flag it
  for the maintainer.
- Add a TODO/README step to rebuild the image when git or git-lfs gets a security
  release.
- Needs Docker (ask Richard to start the engine) and a deploy (maintainer go-ahead).

### Batch C: small proxy and LFS tidy-ups (low/info; 2-1, 1-5, C-3, C-4, 4a-5)
- Lower `MAX_OBJECTS_PER_BATCH` to 100 (`lfs.ts:24`), the git-lfs default batch size.
  Check first that no documented setup raises `lfs.transfer.batchSize`.
- Log only the `service` query parameter instead of `url.search` (`git-proxy.ts:88,110`).
- Add `redirect: "manual"` to the upstream fetch (`git-proxy.ts:98`), after testing
  Artifacts' behavior and recording it in FINDINGS.
- Optionally, reject a batch body over a fixed `content-length` before parsing (`lfs.ts:197`).
- Fix the comparator at `gc.ts:216` to return 0 on equal keys.

### Batch D: rate limiting (info; 2-5, 4a-3, 4b-3, also `/mcp`). Decision only, no PR yet
- Every route that could be limited already needs a credential, and each call is
  capped. Adding limits means a Workers Rate Limiting binding, which is a new resource
  and a design change. My recommendation: don't do it now, and record the choice in
  DECISIONS.
