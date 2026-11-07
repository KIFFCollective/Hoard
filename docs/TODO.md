# TODO

Open work. **[Agent]** items can be done by a coding agent. **[Operator]** items need a
person (accounts, money, decisions).

## Open now

Nothing blocking. B5 (CI and cost check), B6 (expired-token handling, deployed
2026-11-07) and R7 (Artifacts binding spike) are done. Work continues with
`docs/roadmap/v2.md` at B7 (admin routes), which needs a Cloudflare API token with
Artifacts Edit as a Worker secret (R7). Each v2 milestone lists what it needs; ask before
deploys and new resources.

- **[Operator] Create a Cloudflare API token for B7** with Artifacts Edit on this account
  only (and nothing else), when B7 starts. It becomes a Worker secret. FINDINGS R7 has
  the tradeoff against the binding.

- **[Operator] Check the first CI run** in the GitHub Actions tab (`main` was pushed
  2026-11-07; the repo is private, so the agent could not see the result). The workflow
  was checked locally in a `node:24-bookworm` container. Remove this item once it passes.

## Maintenance

- **[Agent] Recheck Artifacts operations against the first invoice** (after the first
  billed month, which starts 2026-11-12). Compare the billed operation count with
  `bash scripts/b5-usage.sh <month start>`. If they differ, revisit SPEC D8 (FINDINGS
  B5 measured metric events, not billing).
- **[Agent] Check each Void release for Artifacts binding support** in the pinned-secrets
  uploader (docs/ISSUES.md). If it lands, revisit SPEC D9 and move B7 to the binding.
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
