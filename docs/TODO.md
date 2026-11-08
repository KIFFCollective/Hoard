# TODO

Open work. **[Agent]** items can be done by a coding agent. **[Operator]** items need a
person (accounts, money, decisions).

## Open now

B5, B6 and R7 are done, and B7 (admin routes) is built and tested locally (46 of 46
integration checks, 2026-11-08) but not deployed. Next in `docs/roadmap/v2.md` is B8 (fork
support). Ask before deploys and new resources.

- **[Operator] Set `ADMIN_TOKEN` as a Worker secret, then deploy B7.** Generate it with
  `openssl rand -hex 32`, run `npx void secret put ADMIN_TOKEN`, and keep a copy where
  you keep other operator secrets. `void deploy` refuses to run until it exists
  (`ARTIFACTS_API_TOKEN` is already set). The local `.env` has its own generated value.
- **[Agent] After the B7 deploy, run the integration test against production**
  (`PROXY=https://hoard.<subdomain>.workers.dev bash scripts/b2-integration.sh`, with
  the production `ADMIN_TOKEN` in the environment) and record the result in FINDINGS B7.
- **[Operator] Create the `template` repo in each namespace you use** with
  `TOKEN_FILE=... NAMESPACE=<ns> bash scripts/create-repo.sh template` (README, "Admin
  routes"). `test/template` already exists.

## Maintenance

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
  `npm ls esbuild`.
- **[Agent] Recheck `Temporal`** at each compatibility date bump. It is missing locally
  and deployed (2026-11-06). hoard only needs plain seconds for `expires_in`, so this
  blocks nothing.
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
- **[Operator] Update the master TECH_STACK.md** with the new pins (Void 1.6.2, Vite+
  1.5.0, hono 4.13.17), the `.cloudflare/` build output, the esbuild override, and the
  need for `cloudflare.workers_dev: true` on a first deploy (see DECISIONS 2026-11-06),
  then pull it into this project. The local copy still says Void 1.4.0.
- **[Operator] Remove `R2_TOKEN` from `.env`.** hoard never reads it; presigning uses the
  S3 key pair.
- **[Operator] `ARTIFACTS_TOKEN` in `.env`** is the 24 hour initial token and expires
  2026-11-07. Only `scripts/r3-smoke.sh`, `r4-smoke.sh`, `r2-limits.sh`, `r5-tokens.sh`
  and `b1-checks.sh` use it. `scripts/b2-integration.sh` mints its own tokens. Replace it
  only if those older scripts are needed again.
