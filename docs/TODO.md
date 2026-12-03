# TODO

Open work. **[Agent]** items can be done by a coding agent. **[Operator]** items need a
person (accounts, money, decisions).

## Open now

B5, B6, R7, B7 (admin routes, deployed 2026-11-08) and B8 (fork support) are done and
deployed. B8 passed 58 of 58 integration checks locally (2026-11-21); no production run
of B8 is recorded yet. Next in `docs/roadmap/v2.md` is R8 (garbage collection design).
Ask before deploys and new resources.

- **[Agent] Run the integration test against production** after the next deploy, with
  `PROXY=<production URL> bash scripts/b2-integration.sh` (58 checks), and record the
  deployed copy timings in FINDINGS B8. It creates and deletes a throwaway
  `lfsx-test-b2-<t>` repo, so ask first. Deploy with `pnpm run deploy`, which first
  pushes the six secrets from Infisical (same values, DECISIONS 2026-12-03).
- Note: `scripts/b2-integration.sh` loads `ADMIN_TOKEN` from `.env`, so `.env` must
  hold the same value as the hoard under test (local and production now match).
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
- **[Operator] Update the master TECH_STACK.md** with the new pins (Void 1.6.2, Vite+
  1.5.0, hono 4.13.17), the `.cloudflare/` build output, the esbuild override, and the
  need for `cloudflare.workers_dev: true` on a first deploy (see DECISIONS 2026-11-06),
  then pull it into this project. The local copy still says Void 1.4.0.
