# TODO

Open work. **[Agent]** items can be done by a coding agent. **[Operator]** items need a
person (accounts, money, decisions).

## Open now

B5, B6, R7, B7 (admin routes), B8 (fork support) are done and deployed. R8 (design) is
merged and B9 (garbage collection) is built and in review, **not deployed**. Next in
`docs/roadmap/v2.md` is P1 (plan only). Ask before deploys and new resources.

B9 deploy checklist (everything below changes the cloud, so each step needs the
maintainer's go-ahead; README, "Garbage collection", has the commands):

- **[Operator] Confirm Workers Paid and the deploy credential** has Containers: Edit and
  Cloudchamber: Edit. The wrangler OAuth login has both scopes (FINDINGS B9); the
  credential `pnpm run deploy` uses was not checked.
- **[Operator] Generate and adopt `GC_TOKEN`** (`pnpm run secrets gen GC_TOKEN`; the
  newsecret skill). The Worker will not start without it (it is required in `env.ts`).
  Optionally `GC_MODE`; it defaults to `report`.
- **[Operator] Add the R2 lifecycle rule** for `.trash/` (30 days) on the LFS bucket,
  before the first real sweep: `wrangler r2 bucket lifecycle add <bucket> trash-expiry
  ".trash/" --expire-days 30`, then `lifecycle list` to confirm the prefix.
- **[Operator] Approve the deploy.** It creates the cron trigger and the sandbox container
  (image `hoard-gc:b9` is already pushed; `void.config.ts` pins its digest). First check
  that `void deploy` really needs no Docker (not tested, FINDINGS B9).
- **[Agent] After the deploy**: run `scripts/gc.ts` (dry run) against production, then
  read the first weekly run's `gc-candidate` lines in the logs. Only then does the
  operator set `GC_MODE=sweep`. Measure the container start time and one full run
  against the 15 minute cron limit; if repos do not fit, add the per-repo "last run"
  marker under `.gc/` (FINDINGS R8). Note the dashboard cost of the first runs.
- **[Agent] Rerun `scripts/b9-integration.sh`** against production after the deploy
  (`PROXY=<url> bash scripts/b9-integration.sh`; `.env` needs `GC_TOKEN` and
  `ADMIN_TOKEN` equal to the deployed values).
- **[Agent] Revisit the dev workaround** in `void.config.ts` (sandbox and `crons/` hidden
  from `vp dev`) when Void or the Cloudflare Vite plugin can skip containers in dev, or
  honors `dev.enable_containers`.
- **[Agent] Rebuild and re-pin the sandbox image** when Void's sandbox SDK version
  changes (the `sandbox-shim` tag in `sandbox/Dockerfile`).
- **[Agent] Optionally pin the sandbox base image by digest** (it is by tag today).

- Note: `scripts/b2-integration.sh` loads `ADMIN_TOKEN` from `.env`, so `.env` must
  hold the same value as the hoard under test (local and production now match).
- **\[Operator\] Create the `template` repo in each namespace you use** with
  `TOKEN_FILE=... NAMESPACE=<ns> bash scripts/create-repo.sh template` (README, "Admin
  routes"). `test/template` already exists.

## Maintenance

- **[Agent] Lift the Void `1.13.0` hold** once a release after 1.13.1 is offered by
  `pnpm update --latest`. 1.13.1 stops `vp dev` when a required `env.ts` value comes
  from `.env` (fixed upstream in void#1040, not released on 2026-12-05). Go back to a
  caret range, run `pnpm run dev` with `.env` present, and check `/api/health`. Until
  then `pnpm update --latest` would move Void off the pin.
- **[Agent] Merge template changes** with `pnpm dlx github:KIFFCollective/Pancakes update` (pancakes-update skill) when the stack template moves on.
- **[Agent] Recheck Artifacts operations against the first invoice** (after the first
  billed month, which starts 2026-11-12). Compare the billed operation count with
  `bash scripts/b5-usage.sh <month start>`. If they differ, revisit SPEC D8 (FINDINGS
  B5 measured metric events, not billing).
- **[Agent] Check each Void release for Artifacts binding support** in the pinned-secrets
  uploader (docs/ISSUES.md). If it lands, revisit SPEC D9 and whether the admin routes
  should move from the REST API to the binding.
- **[Agent] Look into the wrangler `Authentication error [code: 10000]`** for Artifacts
  writes (FINDINGS B7) only if wrangler is needed for Artifacts again. Nothing uses it
  for Artifacts now.
- **[Agent] Bump the pinned action SHAs** in `.github/workflows/ci.yml` together with
  their tag comments when new releases come out (`git ls-remote --tags`).
- **[Agent] Drop the `@esbuild-kit/core-utils` esbuild override** once drizzle-kit
  stops depending on `@esbuild-kit/esm-loader`. Check at each Void upgrade with
  `pnpm why esbuild`.
- **[Agent] Rerun `scripts/b2-integration.sh`** after deploys that touch the LFS or  
  passthrough code, and after Artifacts announces changes (it includes the token  
  contract check from FINDINGS R5).

## Potential cleanup

Transitory and non-blocking. The maintainer handles these in their own time. Agents
should keep this list accurate but not raise these items in summaries or ask about them.

- **[Operator] Phase 1 test resources** (audit later): the `test/test` and
  `lfsx-test-seed` Artifacts repos, the R2 objects in `lfsx-test` (about 216 MB under
  `test/test/` and `test/lfsx-test-seed/`), and expired short-lived test tokens. The
  resources table at the top of `docs/FINDINGS.md` lists them with removal commands.
- **[Operator] Draft and file the Artifacts issues** in `docs/ISSUES.md` (token status
  codes or a token check; the vague zlib error near 32 MiB). Add the links there and in
  `docs/REFERENCES.md` once filed.
