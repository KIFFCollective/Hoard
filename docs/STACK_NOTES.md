# Stack notes

Findings from this project that may apply to every project on the stack: traps, fixes,
version facts. One dated entry each, newest at the bottom. The stack maintainer collects
these into the master `TECH_STACK.md`; do not edit `docs/TECH_STACK.md` here, because
`pancakes update` replaces it.

Format: `- YYYY-MM-DD: what happened, what fixed it, versions involved.`

- 2026-12-03: **Void 1.13.0 widens its hono range to `^4.13.19`** (1.12.2 holds
  `>=4.13.19 <4.13.20`, trap 9.33). Tried in hoard, then held back by pnpm's release age
  (below): a fresh lockfile installed hono 4.13.23, with the hardening and security
  releases, and `pnpm run check`, `pnpm test` and `pnpm run build` passed. The hold in
  section 3 and trap 9.33 can be lifted at 1.13.0. Still do not list hono in
  `package.json` unless code imports it.
- 2026-12-03: **Vite+ 1.9.0 depends on vite-plus-core 8.4.0.** With the template's
  override (`vite: npm:@voidzero-dev/vite-plus-core@^8.3.8001`) and an existing
  lockfile, `pnpm add -D vite-plus@^1.9.0` kept core 8.3.8001 everywhere and `pnpm peers
  check` still reported no issues, so the mismatch is silent. Raise the override floor
  to `^8.4.0` and regenerate the lockfile.
- 2026-12-03: **pnpm 12.26.0 has a default minimum release age, and `pnpm add
  pkg@<range>` bypasses it silently.** On the day Void 1.13.0 and Vite+ 1.9.0 came out,
  `pnpm outdated` and `pnpm update --latest` offered only 1.12.2 and 1.8.0 (`pnpm config
  get minimumReleaseAge` prints `undefined`, so the default is built in). `pnpm add -D
  void@^1.13.0 vite-plus@^1.9.0` installed them anyway and wrote a
  `minimumReleaseAgeExclude` list of 16 exact versions into `pnpm-workspace.yaml`, with
  no prompt and no message. Check `pnpm-workspace.yaml` after any `pnpm add` with a
  version, and treat `pnpm update --latest` as the source of "latest that pnpm allows".
  The stack's version policy could say whether same-day releases are wanted at all.
- 2026-12-03: **Switching an npm project to pnpm without upgrading:** `pnpm import`
  (pnpm 12.26.0) turns `package-lock.json` into a `pnpm-lock.yaml` with the same
  versions, so the switch and the upgrade can be separate, checkable steps. Delete
  `node_modules` before the first `pnpm install`. `pnpm peers check` then showed `vite`
  unmet at vite-plus-core 1.5.0 (not `^8`), which npm's override had hidden.
- 2026-12-03: **Trap 9.31 still holds at Void 1.12.2 and 1.13.0.** The pinned-secrets
  uploader (`bindingsFromOutput` in `dist/deploy-*.mjs`) has no `artifacts` case (code
  read 2026-12-03, not a live deploy).
- 2026-12-03: **Trap 9.28 still holds at Void 1.12.2 and 1.13.0.** drizzle-kit still
  brings `@esbuild-kit/core-utils`; with the override, `pnpm why esbuild` shows 0.25.12
  (from drizzle-kit directly) and 0.28.2, and no 0.18.20.
- 2026-12-03: **Build output moved to `.cloudflare/output/v1/`** (it was `v0/` at Void
  1.6.2). Only matters to scripts that read the bundle path; `.cloudflare/` stays
  ignored.
- 2026-12-03: **Stopping `pnpm run dev` from an agent on Windows.** Stopping the
  background shell left `vp dev` and its `workerd.exe` child running and holding the
  port. Find the listener (`Get-NetTCPConnection -LocalPort <port> -State Listen`),
  check its command line names the project, and stop it and its children.
- 2026-12-05: **Void 1.13.1 stops `vp dev` when a required `env.ts` value comes from
  `.env` or the shell:** "Worker var NAME conflicts with a Cloudflare binding of the same
  name". `check`, tests and `build` still pass, so only starting the dev server shows it.
  Fixed upstream in void#1040, not yet released. Hold Void at exactly `1.13.0`, which
  works (with Vite+ 1.9.0 and hono 4.13.23).
- 2026-12-06: **A global `core.hooksPath` silently breaks Git LFS pushes.** The GitHub
  Access Broker sets `core.hooksPath` in the global `.gitconfig`, which replaces every
  repo's `.git/hooks`, including git-lfs's `pre-push` hook. `git push` then succeeds but
  uploads no LFS objects, so the remote has pointers with no content. Any agent pushing
  LFS files on such a machine needs a `pre-push` hook in that folder that also runs
  `git lfs pre-push "$@"`, or a per-command `core.hooksPath` (hoard's
  `scripts/b2-integration.sh` does the latter).
- 2026-12-06: **`void deploy` from a git worktree says "Not logged in".** The Cloudflare
  connection lives in the gitignored `.void/project.json` (`platform: cloudflare`) and
  `.void/cloudflare.json` (workers.dev subdomain), so a fresh worktree lacks it and Void
  falls back to its own hosted login. Copy those two files from the main checkout (they
  hold no secrets), or run `void connect --platform cloudflare` in the worktree.
- 2026-12-06: **`@modelcontextprotocol/server` 2.4.0 works for a stateless Void route**
  (hoard M3, tried where module 8.2 says "not yet tried"). Two facts for module 8.2:
  `responseMode: "json"` only shapes 2026-07-28 answers, and the `legacy: "stateless"`
  path always streams one SSE message when the client accepts `text/event-stream`. And a
  hand-written 2026-07-28 request needs `params._meta` with
  `io.modelcontextprotocol/protocolVersion` and `io.modelcontextprotocol/clientCapabilities`
  plus an `Mcp-Method` header (and `Mcp-Name` for `tools/call`), or it gets `400`; useful
  for smoke scripts that use plain `fetch`.
- 2026-12-06: **`scripts/secrets.mjs` cannot store a chosen value**, only generate one
  (`gen`) or link a shared one. hoard needed a plain setting (`AGENT_NAMESPACES`) in
  Infisical and wrote it with the same two API calls `gen` uses. A `set NAME` command
  that reads the value from stdin would cover this. Also: a git worktree has no `.void/`
  project link, so `void` and `secrets status` say "Not logged in" until
  `.void/project.json` (and `cloudflare.json`) are copied from the main checkout.
- 2026-12-12: Void Workflows (void 1.14.0): `workflows/<name>.ts` becomes binding `WORKFLOW_<NAME>`; per-Workflow settings such as `concurrency: { limit }` go in `cloudflare.workflows` in `void.config.ts` with `binding`, `class_name` and `name`, and must be in every deploy or the limit is removed. Add `workflows` to the tsconfig `include`. `createBatch({ instances })` reports an existing ID as error code 10405 instead of throwing. Deploy not yet proven (VERIFY).
- 2026-12-13: **Void 1.14.0: `CRON_SECRET` does not trigger a Void app's cron on a direct
  deployment.** The built route for `POST /__void/scheduled` does not read it (docs/ISSUES.md
  in hoard), whatever `docs/guide/jobs.md` suggests.
- 2026-12-13: **Check a Workflow's real retention.** `GET .../workflows/<name>/versions`
  shows `default_retention`. A new Paid Workflow had 30 days where the docs say 7.
- 2026-12-17: **`vp check` does not type-check `.svelte` files.** Run
  `pnpm dlx svelte-check@4.7.9 --workspace . --threshold warning` (not `--tsgo`) by hand, and
  delete the `.svelte-check/` folder it leaves, or `vp check` picks it up and fails.
- 2026-12-17: **A package published today resolves to its empty `0.0.0` stub** under the pnpm
  release age gate. Exclude the exact version in `minimumReleaseAgeExclude` and record it.
- 2026-12-17: **`@void/svelte` versions track `void`'s.** Use the one whose peer matches the
  installed void, not the latest.
