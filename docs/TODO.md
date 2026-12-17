# TODO

Open work. **[Agent]** items can be done by a coding agent. **[Operator]** items need a
person (accounts, money, decisions).

## Open now

v2 is done and deployed except P1, a plan for a custom domain (`docs/roadmap/v2.md`).
Garbage collection (B9) was deployed on 2026-12-06 in report mode (FINDINGS B9). Ask
before deploys and new resources. Finished work is recorded in the roadmaps,
`docs/DECISIONS.md` and `docs/FINDINGS.md`, not here.

- **[Operator] Serve `hoard.kiff.website`** (DECISIONS 2026-12-17): merge the landing page
  PR, then `pnpm run deploy` creates the Custom Domain (the deploy credential needs to
  manage Workers routes and DNS on the `kiff.website` zone). Afterwards give users the new
  remote (`git remote set-url`), set `credential.https://hoard.kiff.website.useHttpPath
  true` if they use several repos, and check the zone's plan for the request body limit.
- **[Agent] Lift the `minimumReleaseAgeExclude` for `@cloudflare/artifacts@0.1.0`** in
  `pnpm-workspace.yaml` once the release passes the age gate, and unpin `@void/svelte` when
  void is upgraded (DECISIONS 2026-12-17).
- **[Operator] Review the `/browse` prototype** and run it once against a real account
  (only the mock path and the handler tests were exercised). Decide on Cloudflare Access.
- **[Operator] Read the first garbage collection report** before turning sweeping on.
  The manual dry run of 2026-12-06 found 1 candidate (a 3 byte test object in
  `test/test`, FINDINGS B9). The first scheduled run is Sunday 2026-12-13 03:00 UTC,
  and its `gc-candidate` and `gc-repo` lines are in `void project logs`. That run was before
  step 5; the first run of the new planner is Sunday 2026-12-20. To sweep, set
  `GC_MODE=sweep` (in Infisical `prod:/hoard`, then `pnpm run deploy`).
- **[Operator] Consider an R2 lifecycle rule on `.gc/runs/`** (for example 90 days): each
  run now leaves one small file per repo.
- **[Agent] GC at scale step 6** (turn on and measure, `docs/roadmap/gc-scale.md`) follows.
- **[Agent] MCP plan:** M1 to M7 are done and deployed (`docs/roadmap/mcp.md`); the M5
  integration run passed 64 of 64 against production. M7 (repo tools on
  `/mcp/<namespace>/<repo>` for repo-token holders) is built and deployed (2026-12-07);
  smoke-tested with `repo_info`, `token_expiry`, `lfs_usage`, and token revocation.
- **[Agent] Security review batch C** is deployed (2026-12-07): LFS batch cap of 100 and
  a 64 KiB body limit, `service`-only proxy logs, `redirect: "manual"` upstream
  (DECISIONS, 2026-12-06).
- **[Agent] Security review batch A** is deployed (2026-12-07): the GC grace is never
  below one day on the Worker, and an empty mark is never swept (DECISIONS,
  2026-12-06). Batch B (GC sandbox hardening) is still open and needs Docker and the
  maintainer.
- **[Agent] Check the MCP setup for Cursor, VS Code and Codex** when a machine with them
  is available, and add each one's config to the README ("Agents (MCP)"). Only Claude
  Code was checked (FINDINGS M5).
- **[Operator] Hand out `AGENT_ADMIN_TOKEN`** to the developers who will use agents
  (it is in Infisical `prod:/hoard`), and decide which team namespace to add to
  `AGENT_NAMESPACES` beyond `test` and `lfsx-test-mcp` (plan question 2).
- **[Agent] After 2026-12-20, check the planner's first scheduled run.** Check that there is
  a `gc-plan` log line, one instance per due repo, no `gc-repo` line with `failed`, that
  `gc_last_report` answers, and the Containers cost in the dashboard. The Worker storing a
  ref hash itself can only be checked once `GC_MODE` is `sweep` (FINDINGS, step 5 live run).
- **[Agent] Rerun `scripts/b9-integration.sh` against production** when convenient
  (`PROXY=https://hoard.kiff.website`). `.env` has the production `GC_TOKEN`
  and `ADMIN_TOKEN`. The integration scripts read `ADMIN_TOKEN` from `.env`, so `.env`
  must hold the same value as the hoard under test.
- **[Agent] Revisit the dev workaround** in `void.config.ts` (sandbox and `crons/` hidden
  from `vp dev`) when Void or the Cloudflare Vite plugin can skip containers in dev, or
  honors `dev.enable_containers`.
- **[Agent] Rebuild and re-pin the sandbox image** when Void's sandbox SDK version
  changes (the `sandbox-shim` tag in `sandbox/Dockerfile`).

## Maintenance

- **[Agent] Lift the Void `1.13.0` hold** once a release after 1.13.1 is offered by
  `pnpm update --latest`. 1.13.1 stops `vp dev` when a required `env.ts` value comes
  from `.env` (fixed upstream in void#1040, not released on 2026-12-05). Go back to a
  caret range, run `pnpm run dev` with `.env` present, and check `/api/health`. Until
  then `pnpm update --latest` would move Void off the pin.
- **[Agent] Merge template changes** with
  `pnpm dlx github:KIFFCollective/Pancakes update` (pancakes-update skill) when the stack
  template moves on.
- **[Agent] Recheck Artifacts operations against the first invoice** (after the first
  billed month, which starts 2026-11-12). Compare the billed operation count with
  `bash scripts/b5-usage.sh <month start>`. If they differ, revisit SPEC D8 (FINDINGS
  B5 measured metric events, not billing). Also check whether `namespace_get` events
  (one per `POST /admin/repos`, FINDINGS "Unknown namespaces") are billed.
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
