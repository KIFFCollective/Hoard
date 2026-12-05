# TODO

Open work. **[Agent]** items can be done by a coding agent. **[Operator]** items need a
person (accounts, money, decisions).

## Open now

B5, B6, R7, B7 (admin routes, deployed 2026-11-08) and B8 (fork support) are done and
deployed. On 2026-12-03 the pnpm and Void 1.12.2 changes were deployed and the
integration test passed 58 of 58 locally and against production (FINDINGS B8). R8
(garbage collection design) is written (FINDINGS R8). Next in `docs/roadmap/v2.md` is
B9, which waits for the decision below. Ask before deploys and new resources.

- **\[Operator\] Answer the R8 open questions** (FINDINGS R8, end): build mark and sweep
  or stop at the orphan-prefix sweep, the reference policy, the grace period (14 days
  proposed), the upload batch change, delete or `trash/` with a lifecycle rule, and how
  often to run it. Then settle SPEC D5 and start B9.
- **[Agent] In B9, probe whether R2 honors a conditional `DeleteObject`**
  (`If-Unmodified-Since` or `If-Match`) with a throwaway `lfsx-test-` object. If it does,
  use it to close the HEAD-then-DELETE window (FINDINGS R8, race 3).

- Note: `scripts/b2-integration.sh` loads `ADMIN_TOKEN` from `.env`, so `.env` must
  hold the same value as the hoard under test (local and production now match).
- **\[Operator\] Create the `template` repo in each namespace you use** with
  `TOKEN_FILE=... NAMESPACE=<ns> bash scripts/create-repo.sh template` (README, "Admin
  routes"). `test/template` already exists.

## Maintenance

- **[Agent] Upgrade to Void 1.13.0 and Vite+ 1.9.0** once `pnpm update --latest` offers
  them (held by pnpm's minimum release age on 2026-12-03, DECISIONS). Raise the `vite`
  override in `pnpm-workspace.yaml` to `^8.4.0` at the same time, and check that hono
  moves to 4.13.23 (docs/STACK_NOTES.md). Do not use `pnpm add pkg@version` to get
  there early: it writes `minimumReleaseAgeExclude` entries.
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
