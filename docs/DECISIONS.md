# Decisions

One short entry per non-obvious choice. Newest at the bottom.

Entries by period, for finding things quickly:

- 2026-11-06 to 2026-11-07: the proxy design, the stack, auth option A, presigned R2
  URLs, repo seeding and the v1 build (R0 to R6, G1, B1 to B3).
- 2026-11-07 to 2026-11-21: v2 planning, CI, expired tokens, the REST API for repo
  management, admin routes and forks (B5 to B8, R7).
- 2026-12-03 to 2026-12-05: Infisical secrets, the move to pnpm, the stack template, and
  the Void upgrades.
- 2026-12-06: garbage collection and its deploy (B9), and the optional template
  (blank repos).

- 2026-11-06: Project name is hoard (working title). Code uses plain names (SPEC 1.1).
- 2026-11-06: Design is a Worker proxy in front of Artifacts that serves Git and LFS
  from one host. It replaces the earlier "lfs-for-artifacts" design, a standalone LFS
  server reached through a committed `.lfsconfig`. Reason: git-lfs derives the LFS URL
  from the Git remote, so a proxy remote needs no `.lfsconfig` and gives the user one
  URL and one credential. The `.lfsconfig` design is kept as fallback milestone F1.
- 2026-11-06: R3 is the proxy passthrough spike, because it is the unknown most likely
  to kill the design. The old R3 (`.lfsconfig` redirect) moved to F1.
- 2026-11-06: Stack is KIFF Full Stack Cloudflare (`docs/TECH_STACK.md`) with Void in
  native app mode, `routes/` only. No pages, no Svelte, and no D1 unless the R5 auth
  decision needs it.
- 2026-11-06: Workers Paid plan, because Artifacts requires it. This breaks TECH_STACK
  principle 8 (free tier). Accepted as the cost of the experiment.
- 2026-11-06: LFS bytes move through R2 presigned URLs signed with `aws4fetch`, which
  departs from TECH_STACK 8.3 (R2 through `void/storage`). Presigned URLs keep file
  bytes out of the Worker, which a binding cannot do.
- 2026-11-06: Git pack data does pass through the Worker in the passthrough, which
  departs from TECH_STACK 8.3. Bounded by the 64 MiB Artifacts push limit (SPEC 3.1).
- 2026-11-06: `docs/FINDINGS.md` is kept alongside the TECH_STACK doc set, because the
  research phase needs a raw evidence log separate from decisions.
- 2026-11-06: Throwaway Cloudflare resources use the prefix `lfsx-test-`, kept from the
  earlier design so names stay stable.
- 2026-11-06: Config files copied from Paparazzi were trimmed for hoard. Removed the
  sandbox block, the Paparazzi R2 buckets, the `cloudflare` block (nothing is deployed,
  so Void has no live routes or visibility to match), Drizzle migration rules, and the
  test fixtures ignore. `tsconfig.json` includes only `routes`, `server`, `test` and
  `scripts`. No `global_fetch_strictly_public` flag, because the proxy fetches the
  Artifacts host, not its own URL (TECH_STACK trap 9.1).
- 2026-11-06: Scaffold uses Void 1.4.0, Vite+ 1.4.0, TypeScript 7.0.2 and hono 4.13.13,
  pinned exactly. zod is left out until B1 needs body validation. Checked: `vp check`,
  `vp test` (3 tests), `vp build`, and `GET /api/health` on `vp dev`.
- 2026-11-06: The local `.env` holds the client-side Artifacts token, and Void copies
  `.env` into the local Worker's dev vars. That is acceptable locally; `void deploy`
  never uploads `.env` (Void env-vars guide). `env.ts` declares no server values yet.
- 2026-11-06: Upgraded to the latest stable releases, still pinned exactly: Void 1.4.0
  to 1.6.2, Vite+ and vite-plus-core 1.4.0 to 1.5.0, hono 4.13.13 to 4.13.17 (Void
  1.6.2 needs `^4.13.16`). TypeScript 7.0.2 was already latest. Versions were taken
  from npm dist-tags, because `npm outdated` showed stale "latest" values. This fixed 10
  of the 15 audit findings (undici, minimatch and others inside Void's Cloudflare
  dependencies). The local TECH_STACK.md is behind; see TODO.
- 2026-11-06: The remaining 5 moderate findings were one advisory (GHSA-67mh-4wv8-2f99,
  esbuild dev server) reached through Void, then drizzle-kit, then the deprecated
  `@esbuild-kit/core-utils`, which pins esbuild 0.18. An `overrides` entry moves that
  one package to esbuild 0.28.2. The loader only runs for `void db generate`, which hoard
  does not use, so the risk of the override is low. `npm audit` now reports 0.
- 2026-11-06: Void 1.6 writes build output to `.cloudflare/output/v0` instead of
  `dist/`, and no longer copies `.env` into it. `.cloudflare/` is gitignored, as the Void
  setup guide says. Checked after the upgrade: `vp check`, `vp test` (3 tests),
  `vp build`, and `GET /api/health` on `vp dev`.
- 2026-11-06: R3 passthrough forwards only an allowlist of request headers (`accept`,
  `authorization`, `content-type`, `content-encoding`, `git-protocol`, `user-agent`) and
  only the three smart HTTP endpoints. Other paths under `/git/` get 404, so the proxy
  cannot reach other Artifacts paths. Response headers pass through except
  `set-cookie`. Simpler than a general proxy and enough for Git (FINDINGS, R3).
- 2026-11-06: Namespace and repo names use a provisional pattern
  (`[A-Za-z0-9][A-Za-z0-9._-]{0,99}`) until the Artifacts naming rules are recorded (R0).
  Replaced 2026-11-07 by the documented rules; see the entry below.
- 2026-11-06: Logs show a credential only as its scheme plus the first 8 hex characters
  of the SHA-256 of the whole header value. That proves two requests carried the same
  credential without revealing it.
- 2026-11-06: `ACCOUNT_ID` is declared in `env.ts`, so only it reaches the Worker. The
  client-side `ARTIFACTS_TOKEN` in `.env` is not declared and stays out of the Worker.
  The maintainer set it remotely with `npx void secret put ACCOUNT_ID`.
- 2026-11-06: `void.config.ts` sets `cloudflare.workers_dev: true`, `preview_urls: false`
  and `routes: []`. Without the block, the first deploy left the workers.dev URL off
  (error 1042). Preview URLs are off because R3 does not need them. This reverses the
  earlier choice to omit the `cloudflare` block.
- 2026-11-06: The R3 smoke script is `scripts/r3-smoke.sh` (renamed from
  `r3-local.sh`) and takes `PROXY` for either the dev server or the deployed Worker.
- 2026-11-06: R3 settled open decision D1. The passthrough works deployed, including a
  60 MiB push and gzip request bodies. Cloudflare's edge buffers each request body
  before the Worker runs, so every push is bound by the Workers request body limit
  (100 MB on Free and Pro). Artifacts' 64 MiB push limit is lower, so it binds first.
- 2026-11-06: Added `aws4fetch` 1.0.20 (MIT, latest stable, allowed by SPEC 4) for R2
  presigned URLs. No other new dependencies. `npm audit` still reports 0.
- 2026-11-06: Presigned URLs expire after 900 seconds and sign only `host`. git-lfs asks
  the batch route again before each retry, so short expiry does not hurt retries (R4).
- 2026-11-06: R2 keys are `<namespace>/<repo>/<oid>`, so objects are isolated per repo.
  Name, oid, account ID and bucket checks moved to `server/names.ts`, shared by the
  passthrough and the LFS stub.
- 2026-11-06: The R4 stub always returns an upload action and never checks whether the
  object already exists. The existence check (dedupe) and `verify` are B1 work.
- 2026-11-06: The R2 settings are Worker secrets (`R2_LFS_BUCKET`, `R2_ACCESS_KEY`,
  `R2_SECRET_ACCESS_KEY`), set from `.env` with `npx void secret put` and stdin. The
  bucket name is a secret only because Void requires every schema value to be one. The
  unused `R2_TOKEN` in `.env` is not declared, so it stays out of the Worker.
- 2026-11-06: Recommended client auth is a credential helper. `http.extraHeader` is only
  supported when scoped to the proxy URL, because unscoped it reaches R2 (R4).
- 2026-11-07: R5 test tokens are minted with `npx wrangler@4.158.0` run from a temporary
  folder, so wrangler is not added to the project and does not load the project `.env`.
  `scripts/r5-tokens.sh` mints short-lived tokens only and never prints them.
- 2026-11-07: Auth is option A: hoard forwards the Artifacts token and validates LFS
  calls with one `info/refs` request to Artifacts, accepting only an exact 200. Chosen by
  the maintainer after the risk review in FINDINGS R5 (observed, not documented, status
  codes; mitigated by fail-closed checks, content-checked uploads and a contract check).
- 2026-11-07: Name checks follow the documented Artifacts rules: letter or digit first,
  then letters, digits, `.`, `_`, `-`; namespaces 2 to 63 characters. Repo names have no
  documented length limit, so hoard caps them at 100 characters (its own rule, flagged
  as such in `server/names.ts`).
- 2026-11-07: Repo seeding is an operator step, `scripts/create-repo.sh` (R6 option 3):
  wrangler creates the repo and mints a write token into a file, real `git` pushes one
  commit with `seed/gitattributes`. Artifacts has no file-write API, building Git
  commits in the Worker is a SPEC non-goal, and a binding fork needs an undocumented
  Void config. A template fork stays the path if self-service creation is wanted later.
- 2026-11-07: `seed/gitattributes` holds the seeded LFS patterns as a plain file (no
  leading dot, so it does not apply to this repo). The pattern list is a draft.
- 2026-11-07: G1 passed. The maintainer gave an explicit GO for Phase 2 (B1 to B3),
  scoped to small teams with operator-managed repos, on the conditions in FINDINGS G1.
- 2026-11-07: No LFS `verify` action or route. R2 enforces the SHA-256 signed into each
  presigned PUT, which is stronger than a size check, and a verify action would need the
  caller's credential echoed in the batch response (`authenticated: true` stops git-lfs
  from sending credentials on action requests). Flagged tradeoff: one less confirmation
  step in exchange for no credential echo and less code.
- 2026-11-07: An Artifacts 401 on the access check becomes a hoard 401 with
  `LFS-Authenticate`, so git asks its credential helper again. Every other non-200
  answer, and any network error, becomes 403.
- 2026-11-07: `locks/verify` answers `{"ours":[],"theirs":[]}` to callers with write
  access, so git-lfs never warns about locking. hoard still has no locking (SPEC 2), so
  lock creation requests get 404.
- 2026-11-07: R2 existence checks use a signed HEAD through aws4fetch (one Class B
  operation per object in a batch), not an R2 binding, so hoard keeps one R2 access path.
  An R2 error other than 404 fails the batch with 503 instead of guessing.
- 2026-11-07: The maintainer approved the seed pattern list in `seed/gitattributes` as
  the default. Operators edit it before creating repos.
- 2026-11-07: License is AGPL-3.0-or-later (`LICENSE.md`, same text as other KIFF
  projects; `package.json` license field). First release `0.1.0`, tagged `v0.1.0`.
- 2026-11-07: The maintainer confirmed the completed SPEC 7 sentence. Cleanup items (test
  resources, Artifacts issues, TECH_STACK update, `.env` tokens) moved to a non-blocking
  "Potential cleanup" section in TODO; agents keep it accurate but do not raise it.
- 2026-11-07: v2 planned with the maintainer (`docs/roadmap/v2.md`). Audience stays a
  small trusted team. In scope: CI and the Artifacts cost check (B5), expired-token
  handling (B6), an Artifacts binding spike (R7), operator admin routes for repo
  management (B7), fork support (B8), garbage collection design and build (R8, B9).
  Planned only: a custom domain (P1). Not planned: per-person credentials, files over
  5 GiB, the trusted-team shared pool. SPEC open decisions D5 to D9 added.
- 2026-11-07: CI (B5) is one GitHub Actions job, `.github/workflows/ci.yml`, on every push
  and pull request: `npm ci`, `npm run check`, `npm test` on Ubuntu 24.04 with Node
  24.22 (Void 1.6.2 needs `^24.22.0 || >=26.12.0`, so not the local Node 25). Actions are
  pinned to commit SHAs (`actions/checkout` v7.0.1, `actions/setup-node` v7.1.0, both
  lightweight tags read with `git ls-remote`). Permissions are `contents: read` and
  checkout does not keep its token. No secrets: the unit tests mock `fetch`. The live
  integration test stays manual because it creates a real Artifacts repo. Checked before
  committing: a fresh clone with no `.env` in a `node:24-bookworm` container passed
  `npm ci`, `vp check` and 29 of 29 tests. The same clone fails `npm ci` on this
  Windows machine with Node 25, because `better-sqlite3` (pulled in by Void) has no
  prebuilt binary there and node-gyp cannot build it.
- 2026-11-07: No cache of successful access checks (SPEC D8, B5). Measured with
  `scripts/b5-probe.sh` and a B2 run: `info/refs` requests, the only Artifacts call an
  LFS batch makes, produce no Artifacts usage events. A cache would save no money and
  would delay revocation and expiry by its window. Caveat: this measured metric events
  before billing started; recheck against the first billed month (TODO).
- 2026-11-07: Artifacts usage is read with `scripts/b5-usage.sh`, a read-only GraphQL
  query of `artifactsEventsAdaptiveGroups` that uses wrangler's login token
  (`wrangler auth token`, never printed). No extra Cloudflare API token is created.
- 2026-11-07: Expired tokens (B6). A token whose `?expires=` label is at or before the
  current time gets 401 without a call to Artifacts: `WWW-Authenticate: Basic
  realm="hoard"` on Git routes, the existing `LFS-Authenticate` 401 on LFS routes. The
  label is read from `Bearer <token>` or from the password in `Basic`. It is only a hint
  for choosing 401 over 403 and never allows a request; tokens with no label or a future
  label go to Artifacts as before. The check lives in the callers (`git-proxy.ts`,
  `lfs.ts`), in `server/services/token-expiry.ts`, not in `artifacts-access.ts`, so that
  file stays replaceable on its own if Artifacts ships a documented token check. Flagged
  tradeoff: a token whose label was edited into the past is refused with 401 even if
  Artifacts would accept it; only the token's holder can do that, so it only hurts
  themselves. Deployed with the maintainer's go; 31 of 31 integration checks passed.
- 2026-11-07: Repo management (B7, B8) uses the Artifacts REST API with a Cloudflare API
  token secret, not the Workers binding (SPEC D9, R7). The binding works locally through
  the `cloudflare.artifacts` pass-through in `void.config.ts`, but Void 1.6.2 cannot
  deploy it: a Worker with secrets is uploaded by Void's own "pinned secrets" uploader,
  which rejects `artifacts` bindings. Flagged tradeoff: an API token is a long-lived
  secret that can manage every namespace in the account, where a binding is tied to one
  namespace and carries no secret; the REST API fits hoard's per-URL namespaces better.
  Revisit when Void supports the binding (docs/ISSUES.md). Not done: patching Void, or
  bypassing it with a direct wrangler deploy.
- 2026-11-07: The first GitHub Actions run of the CI workflow passed on GitHub (confirmed
  by the maintainer), so B5's CI is checked on the real runner, not only in a container.
- 2026-11-08: Admin authentication (B7, SPEC D6): one `ADMIN_TOKEN` Worker secret, sent as
  `Authorization: Bearer`, compared in constant time over SHA-256 digests (hand-written
  loop, because `crypto.subtle.timingSafeEqual` exists in Workers but not in Node, where
  the tests run). The admin routes answer 503 while the secret is missing or shorter than
  32 characters. Admin routes never accept Artifacts tokens, and Git and LFS routes never
  look at `ADMIN_TOKEN`. Flagged tradeoff: one shared secret is simple, but whoever holds
  it can manage every repo, there is no per-person audit trail, and rotation needs a
  `void secret put` and a deploy. Cloudflare Access in front of `/admin/` could be added
  later without changing the routes.
- 2026-11-08: New repos are forks of a per-namespace repo named `template` (B7), created
  once by the operator with `scripts/create-repo.sh template` (the maintainer chose the
  operator over creation on first use). The name is reserved: the admin routes refuse to
  create or delete it. The fork's own 24 hour write token is ignored and left to expire;
  hoard mints the token the operator asked for (one extra Artifacts operation per repo).
  If minting fails after the fork, hoard answers 502 and names the token route to finish
  with, with no retry or rollback.
- 2026-11-08: Admin routes (B7): `POST /admin/repos`, `POST` and `GET
  /admin/repos/:ns/:name/tokens`, `DELETE /admin/repos/:ns/:name/tokens/:id`, `DELETE
  /admin/repos/:ns/:name`. The `GET` token listing is not in the roadmap list; it was added
  because the revoke ownership check needs the same call and operators need it to find a
  token id. Default token lifetime is 30 days, like the script. Artifacts errors 400, 404
  and 409 pass through with Artifacts' message; 401 or 403 from Artifacts (a bad
  `ARTIFACTS_API_TOKEN`) and anything else become 502.
- 2026-11-08: Token revocation checks that the id belongs to the repo in the URL before
  calling Artifacts, because the REST revoke route is namespace-wide (FINDINGS B7).
- 2026-11-08: Repo deletion deletes the Artifacts repo first, then the R2 objects under
  `<ns>/<name>/` (list, then one DELETE per object; only keys of the form
  `<prefix><64 hex oid>` are deleted, anything else is counted as skipped). At most 5,000
  objects per call, to stay under the 10,000 subrequest limit; the answer says when more
  remain, and repeating the call is safe because both deletes are idempotent. Repo first,
  because the other order could leave a working repo whose LFS files are gone. Flagged
  tradeoff: Artifacts keeps serving Git for a few seconds after the delete (FINDINGS B7),
  so a push in that window can leave orphan objects; documented in the README (run the
  DELETE again) instead of waiting or revoking every token first. No repo depends on a
  parent's objects yet; B8 must revisit deletion if it adds parent lookup.
- 2026-11-08: R2 list and delete use the existing aws4fetch S3 path in `presign.ts`, like
  the existence checks, so hoard keeps one R2 access path. The ListObjectsV2 XML is read
  with a small regex for `<Key>`, `<IsTruncated>` and `<NextContinuationToken>`, because
  Workers have no DOMParser and adding an XML parser would be a new dependency. Note:
  aws4fetch retries 5xx answers with backoff, so an R2 outage makes a delete call slow
  before it fails with 502.
- 2026-11-08: `scripts/create-repo.sh` calls the Artifacts REST API with
  `ARTIFACTS_API_TOKEN` (passed to curl on stdin, so it is not in the process list)
  instead of wrangler, because the wrangler login was refused with `Authentication error
  [code: 10000]` for Artifacts writes on this account (FINDINGS B7). It also means
  operators need one Artifacts credential, not two. `scripts/b2-integration.sh` no longer
  uses wrangler at all; it creates, re-tokens and deletes its repo through the admin
  routes.
- 2026-11-21: Fork support (B8, SPEC D7) copies LFS objects; hoard never looks a missing
  object up in a parent (chosen by the maintainer). `POST /admin/repos/:ns/:name/fork
  { name, ttl? }` forks in Artifacts, copies the parent's R2 objects to the fork's prefix
  with S3 CopyObject (server side, one Class A operation each), then mints a write token.
  Order fork, copy, mint, so the token is handed out only after the copy; a failed copy
  answers 502 and names the routes to finish with, with no retry or rollback (like repo
  creation). Flagged tradeoff: storage is paid twice for shared objects, in exchange for
  forks that do not depend on their parent, so repo deletion needs no fork check and a
  reused parent name cannot change what a fork serves.
- 2026-11-21: Forks made outside hoard get `POST /admin/repos/:ns/:name/copy-from-parent
  { start_after? }`, which reads the parent from the repo's `source` and runs the same
  copy. The same route resumes a capped copy. It answers 409 when the repo is not a fork
  or its parent is `template`, because every repo made by `POST /admin/repos` is a fork
  of the template (FINDINGS B8). Flagged: the parent is whichever repo has that name now,
  so after a deleted parent's name is reused the copy comes from the new repo; the answer
  names the parent and the README tells operators to check it.
- 2026-11-21: Copies are capped at 1,000 objects per call (deletes: 5,000) and run one at
  a time, because a copy takes longer than a delete (3.4 s for 100 MiB, FINDINGS B8). The
  answer gives `next_start_after` (the last copied oid) as the cursor, and the next call
  lists with S3 `start-after`. A repeated copy refreshes the destination but changes no
  bytes, so repeating a call is safe. Not built: parallel copies, or skipping objects the
  fork already has (one more request per object).
- 2026-12-03: Production secrets move to the KIFF Infisical flow (TECH_STACK module
  8.8): `scripts/secrets.mjs`, values in Infisical `prod:/hoard`, `npm run deploy` runs
  `secrets push` and then `void deploy`. Push never replaces a Worker secret it did not
  set, so the six existing secrets (`ACCOUNT_ID`, `R2_LFS_BUCKET`, `R2_ACCESS_KEY`,
  `R2_SECRET_ACCESS_KEY`, `ARTIFACTS_API_TOKEN`, `ADMIN_TOKEN`) stay as they are until
  the maintainer confirms a backed-up value and it is adopted. None of them encrypts or
  signs stored data, so a lost one is re-issued, not unrecoverable. A self-hosted copy
  without Infisical credentials deploys as before: push skips itself.
  - The six values were copied from `.env` into Infisical and adopted the same day,
    after checks that printed no value: `ACCOUNT_ID` equals the Worker's account,
    `R2_LFS_BUCKET` is `lfsx-test`, the `.env` `ADMIN_TOKEN` passes production's admin
    auth (a wrong token gets 401), the R2 key pair lists `lfsx-test` (200), and
    `ARTIFACTS_API_TOKEN` is active and reads `test/template` (200). Only `ADMIN_TOKEN`
    is proven identical to the Worker's value; the other three match what TODO and
    FINDINGS recorded. Nothing was pushed: the next `npm run deploy` sets the same
    values again (six new Worker versions) before `void deploy`.
- 2026-12-03: hoard moves from npm to pnpm, like every project on the KIFF stack
  (TECH_STACK section 5). `package-lock.json` and `.npmrc` (`save-exact=true`) are gone;
  `pnpm-lock.yaml` is committed and `package.json` names `pnpm@12.26.0`. The npm
  `overrides` moved to `pnpm-workspace.yaml` (`vite` to the vite-plus-core alias, and
  `@esbuild-kit/core-utils>esbuild`), which also lists `allowBuilds` (esbuild, sharp and
  workerd allowed, better-sqlite3 refused; trap 9.15). Dependencies use caret ranges;
  the versions are last-verified floors. The lockfile was made with `pnpm import` from
  the old `package-lock.json`, so this step installs the same versions as npm did (Void
  1.6.2, Vite+ 1.5.0); the upgrade is a separate step. `pnpm peers check` reports
  `vite` as unmet (vite-plus-core 1.5.0 is not `^8`), which npm's override hid; Void
  1.12's 8.3.x core clears it. CI uses `pnpm/action-setup`, Node 26 and
  `pnpm install --frozen-lockfile`, and now also runs `pnpm run build`. README,
  AGENTS.md, env.ts, TODO, the v2 roadmap and the scripts say pnpm; FINDINGS and older
  DECISIONS entries keep the npm commands they ran. Scripts that ran
  `npx --yes wrangler@4.158.0` now run `pnpm dlx wrangler@4.158.0` (not rerun).
- 2026-12-03: Upgrade to Void 1.12.2 (from 1.6.2), Vite+ 1.8.0 (from 1.5.0) and
  vite-plus-core 8.3.8001, the newest releases pnpm's default minimum release age
  allows; TypeScript 7.0.2 and aws4fetch 1.0.20 were already latest. The lockfile was
  regenerated from scratch (trap 9.27).
  - Void 1.13.0 and Vite+ 1.9.0 (core 8.4.0) came out the same day. A first pass took
    them with `pnpm add -D void@^1.13.0 vite-plus@^1.9.0`, which passed every check
    below, but pnpm 12.26.0 then silently wrote a `minimumReleaseAgeExclude` list for
    16 packages into `pnpm-workspace.yaml`. That sidesteps a supply-chain guard nobody
    chose to sidestep, so it was undone in a follow-up commit and the upgrade waits
    until pnpm offers them on its own (TODO). Notes for that upgrade: Void 1.13.0
    widens its hono range to `^4.13.19` (4.13.23 installs), and the `vite` override
    floor must rise to `^8.4.0` (docs/STACK_NOTES.md).
  - hono is no longer a direct dependency: no code imports it, and a listed caret range
    can install a second copy beside Void's (trap 9.33). Void 1.12.2 holds it at
    4.13.19 (`>=4.13.19 <4.13.20`).
  - The direct `vite` devDependency (the vite-plus-core alias) is gone; the
    `pnpm-workspace.yaml` override provides it, as in the template.
  - `vite.config.ts` loads the Void plugin under Vitest too. The `VITEST` switch was
    needed before Void 1.8.0 (void#762) and is not any more.
  - Kept: `workers_dev: true`, `preview_urls: false` and `routes: []` (trap 9.22), the
    esbuild override (drizzle-kit still brings `@esbuild-kit`, trap 9.28), and the REST
    API for repo management (Void 1.12.2 and 1.13.0 still cannot deploy the Artifacts
    binding, trap 9.31; SPEC D9).
  - Checked on 1.12.2: `void prepare` (postinstall), `pnpm run check`, `pnpm test` (81
    of 81), `pnpm run build`, `pnpm peers check` (no issues), `pnpm run secrets status`
    (all six "refreshes it"), and `pnpm run dev`: `/api/health` 200, Git `info/refs`
    and the LFS batch without credentials 401, an admin call with a wrong token 401,
    and `info/refs` with the expired `.env` token 401 "Token expired" from the real
    Artifacts answer (B6). Not run: `scripts/b2-integration.sh`, because it creates and
    deletes a real Artifacts repo and R2 objects, which needs the maintainer's go.
- 2026-12-03: hoard is connected to the KIFF stack template with
  `pnpm dlx github:KIFFCollective/Pancakes adopt fullstack-cloudflare` (template commit
  `95e971f`, recorded in `.pancakes.json`). `docs/TECH_STACK.md` is now the managed copy
  (Void 1.12.2 era) instead of the hand copy from 2026-11-05; that copy held only
  generic stack text, so nothing moved out of it, but SPEC section 4 now lists what
  hoard does not take from the template (Svelte, zod, D1, varlock). The skills
  (newsecret, upgrade-deps, stack-note, pancakes-update) are in `.agents/skills/` and
  `.claude/skills/`; `scripts/secrets.mjs` already matched the template.
  - Taken from the template: the fmt ignores for `docs/TECH_STACK.md`, `.agents/**` and
    `.claude/**` (so `pnpm run fix` never edits template-owned files), `*.ts` in the
    tsconfig `include`, `pnpm-lock.yaml` in `.gitattributes`, and the `docs/STACK_NOTES.md`
    header and entry format.
  - Kept as hoard's own: AGENTS.md (now pointing at the managed files and the skills,
    with the version policy, and with secrets rules that follow newsecret except that
    deploys still need the maintainer's go-ahead and development values stay in a
    plain `.env`), the SHA-pinned CI workflow (a superset of the template's), the
    `void.config.ts` without `cloudflare.name` (the Worker name already resolves to
    `hoard`; adding it is a deploy-facing change for no gain), `esModuleInterop`, and
    `SCRATCH.md` in `.gitignore`.
  - Not taken: the varlock `dev` and `env` scripts and `"varlock"` block (pending the
    maintainer's decision on local values), `db:generate` and the Drizzle lines in
    `.editorconfig` and `.gitattributes` (no D1), and the starter files and Svelte and
    zod dependencies (hoard has no UI).
  - Removed a stale comment in `void.config.ts` about an R2 binding planned in R4; hoard
    reaches R2 through the S3 API (SPEC section 4).
- 2026-12-03: Deployed with `pnpm run deploy` on the maintainer's go-ahead. `secrets
  push` set the six secrets again (same values, six new Worker versions), then
  `void deploy` uploaded the Void 1.12.2 build. `scripts/b2-integration.sh` passed 58 of
  58 locally and then against production (FINDINGS B8). Moving local development values
  to varlock and Infisical (module 8.8) is filed for later (TODO, "Later"; that section
  was removed on 2026-12-04, and hoard still uses a plain `.env`).
- 2026-12-05: Upgrade to Void 1.13.0 (from 1.12.2), Vite+ 1.9.0 (from 1.8.0),
  vite-plus-core 8.4.0 and, through Void, hono 4.13.23. The `vite` override floor is now
  `^8.4.0`. No code or config change was needed. `pnpm update --latest` updated the
  existing lockfile; it was not regenerated, because this is one minor (trap 9.27).
  - **Void is held at exactly `1.13.0`.** `pnpm update --latest` took 1.13.1, where
    `vp dev` stops with "Worker var ACCOUNT_ID conflicts with a Cloudflare binding of the
    same name" for any required `env.ts` value set in `.env` or the shell. `check` and
    `build` passed anyway. The cause is a commit that is in 1.13.1 and not in 1.13.0; the
    fix (void#1040) was merged but not released. TODO has the item to lift the hold.
    None of the other 1.13.1 fixes touch what hoard uses; it also moves direct
    Cloudflare deploys to native Build Output, which hoard does not get yet.
  - Release notes: Vite+ 1.9.0's breaking changes (cached `vp run` tasks, `vp pack`
    with `tsgo`, Rolldown parallel plugins) do not apply. Void 1.13.0 minifies
    production Worker bundles by default; hoard does not depend on function or class
    names at runtime, so the default stays. Its CORS change does not apply (no CORS).
  - pnpm reports that `void` ships agent skills awaiting `pnpm approve`. Not approved.
  - Checked: `pnpm run check` (81 of 81 tests), `pnpm run build`, `pnpm peers check`
    (no issues), `pnpm why esbuild` (the override still applies, trap 9.28), and with a
    temporary `.env` of dummy values, both `vp dev` and `vp preview` of the built Worker:
    `/api/health` 200; Git `info/refs` and the LFS batch without credentials, an admin
    call with a wrong token, and an expired token label all 401. Not run:
    `scripts/b2-integration.sh` (needs real credentials and creates real repos and R2
    objects) and no deploy.
- 2026-12-06 (B9): Garbage collection built as decided in R8, with these choices.
  Runner: Void cron plus a Sandbox container from our own image (registry reference
  pinned by digest), `enableInternet: true`, weekly, `GC_MODE` defaulting to `report`
  (operator approved the recommended defaults for R8 questions 7 to 11). Race 3 stays
  open: R2 ignores `If-Unmodified-Since` on DELETE and `If-Match` cannot see a re-upload
  of identical bytes (FINDINGS B9), so the sweep rechecks age with HEAD and relies on
  trash. Report and sweep are separate routes (not a flag), so a dry run cannot become a
  sweep by a typo. The sweep stops at its first failed move. `void.config.ts` drops the
  sandbox and `crons/` from inference when the command is `dev`, because Void's dev server
  otherwise needs container support that does not exist on Windows. Repo delete now
  moves objects to `.trash/` (field `objects_trashed`, cap 2,000 per call).
- 2026-12-06 (B9 deploy): The sandbox container is named `hoard-gc-sandbox`, not Void's
  default `void-sandbox-v1`, because paparazzi already owns that name on this account and
  container application names are account-wide. The weekly cron is `0 3 * * SUN`
  (Cloudflare refuses `0` for Sunday). Deploys that add or change a Durable Object class
  need `void deploy --platform cloudflare --atomic` once; `pnpm run deploy` (staged) is
  still the default. No `CRON_SECRET` was added just to trigger the cron by hand; the first
  scheduled report comes on 2026-12-13.
- 2026-12-06: The template is optional (operator decision). `POST /admin/repos` takes an
  optional boolean `template`. Left out, hoard forks the namespace's `template` repo and,
  when the fork answers 404, creates a blank repo instead; `true` keeps the 404 with a
  hint; `false` always creates a blank repo. Blank repos are made with the same REST call
  as `scripts/create-repo.sh` (`POST /repos {name, default_branch: "main"}`), whose own
  24 hour token is ignored like the fork's; hoard mints the requested token as before.
  The answer says `created_from: "template" | "blank"`. hoard tries the fork first
  instead of looking the template up, so the usual case costs no extra call and there is
  no gap between a lookup and the fork. A blank repo has no `source`, so
  `copy-from-parent` answers the existing not-a-fork `409`. Flagged tradeoff: a blank repo
  has no `.gitattributes`, so large files go into Git until the user adds one; the README
  says so and points at `seed/gitattributes`. The 2026-11-08 entry still holds for repos
  made from a template.
- 2026-12-06: `scripts/b2-integration.sh` sets `core.hooksPath` to its own folder with only
  git-lfs's pre-push hook. A global `core.hooksPath` (the GitHub Access Broker's on the
  maintainer's machine) otherwise replaces `.git/hooks`, git-lfs uploads nothing, and every
  LFS check fails (FINDINGS, "Optional template"). The script also reads `objects_trashed`,
  the field B9 renamed.
- 2026-12-06 (optional template deploy): Deployed with `pnpm run deploy` after the
  operator approved PR #7; `GC_MODE` was not touched. A live check confirmed the fallback
  to a blank repo when a namespace has no template (FINDINGS, "Optional template").
  Flagged tradeoff: Artifacts creates a missing namespace on `POST /repos`, so a mistyped
  namespace now gets a new namespace and a blank repo instead of a 404. Kept as is (simple,
  and `"template": true` restores the strict check); refusing unknown namespaces would need
  one extra lookup per create and is left to the operator (TODO). `scripts/b9-integration.sh`
  already sets its own `core.hooksPath`, so it got no change.
- 2026-12-06 (unknown namespaces): `POST /admin/repos` refuses a namespace that does not
  exist (operator decision), whatever `template` says: it answers 404 with a hint and
  creates nothing. This replaces the tradeoff kept in the previous entry. The check is
  `GET /namespaces/:ns` before any fork or create: one REST call (about 0.1 s) and one
  `namespace_get` usage event per create, which at worst is billed as one operation
  (FINDINGS, "Unknown namespaces"). A check after a failed fork was turned down: the
  blank-repo path never forks, and Artifacts' `POST /repos` would already have created
  the namespace. Operators create namespaces with `POST /artifacts/namespaces` or in
  the dashboard (README, "Create a namespace"); hoard has no admin route for it, so
  that stays a deliberate operator step. Small race left open: a namespace deleted
  between the check and the create is created again by Artifacts, which needs an
  operator deleting namespaces during a create.
- 2026-12-06 (MCP M1, list repos): `GET /admin/repos?namespace=&limit=&cursor=` returns
  one page of a namespace's repos, newest first, through Artifacts'
  `GET /namespaces/:ns/repos` (`listRepos` in `artifacts-api.ts`). One page per call
  with Artifacts' cursor passed through, not a loop over every page, so a call's cost
  and time do not grow with the namespace; default page size 100 (the MCP plan's), at
  most 200 (Artifacts' limit). The answer keeps only fields hoard can vouch for and
  replaces Artifacts' `remote` with hoard's, and `source` with the `parent` name, as the
  fork routes already read it. Artifacts lists a missing namespace as empty (FINDINGS M1),
  so the handler checks the namespace only when the first page is empty and answers 404,
  matching `POST /admin/repos`; an empty but real namespace costs one extra
  `namespace_get`. Cursors are checked against base64url characters before they go into
  the query string. Flagged tradeoff: Artifacts restarts at page 1 for an unknown cursor;
  hoard does not try to detect that (the cursor is opaque), the README warns instead.
- 2026-12-06 (MCP plan, operator): hoard gets its own MCP route on the Worker
  (`docs/roadmap/mcp.md`, option a). Developers using hoard may not have Executor, so the
  Executor app (option b) was dropped, and with it Executor's approvals, encrypted
  connection links and scoped connections; the plan's hard limits in a service replace
  them (plan sections 3 and 4).
- 2026-12-06 (MCP plan, operator): agents get a separate `AGENT_ADMIN_TOKEN` and never
  hold `ADMIN_TOKEN` or `GC_TOKEN`. One shared token for now with a self-declared
  `X-Hoard-Agent` label for the logs; per-developer identity may come later from the
  Bouncer kit, not from named hoard tokens (plan section 8, question 5).
- 2026-12-06 (MCP M2): `AGENT_ADMIN_TOKEN` and `AGENT_NAMESPACES` are in `env.ts` with an
  empty default, so nothing changes until the operator sets them and a deploy that does
  not use them needs no new secret. Empty or short keeps the agent route closed, and an
  empty namespace list allows nothing. `checkAgentAuth` (`admin-auth.ts`) also refuses
  everyone when the agent token equals `ADMIN_TOKEN` or `GC_TOKEN`, so a copy-paste
  mistake cannot give agents the operator's door. `AGENT_NAMESPACES` goes to the Worker
  as a secret like `GC_MODE`, because Void sends every non-client `env.ts` key that way
  (Void docs `reference/api/env.md`); it is not secret, only stored as one.
  `server/services/agent-policy.ts` holds the limits the operator settled: tokens 1 day
  by default and 7 days at most, 10 creates per namespace per 24 hours, 5 active tokens
  per repo. Refusals are a `PolicyRefusal` whose message is written for the agent. The
  daily cap reads one page of the 10 newest repos (Artifacts sorts by `created_at`
  descending, FINDINGS M1): the cap is reached exactly when the 10th newest is younger
  than a day. Flagged tradeoff, as in the plan: it counts repos made by anyone and two
  racing calls can both pass, so it is a brake, not a quota; it needs no new storage.
  `AGENT_NAMESPACES` names that are not valid namespaces are dropped, not trusted.
- 2026-12-06 (MCP M3, the /mcp route): `@modelcontextprotocol/server` and `zod` added,
  as the operator approved (plan question 1). `pnpm add` took the SDK at 2.4.0, newer
  than the 2.3.1 the stack and postarella run; none of its three upgrade notes applies
  (no `x-mcp-header`, no `outputSchema`, no `$id`). The route logic is in
  `server/services/mcp.ts`; `routes/mcp.ts` only wires POST, GET and DELETE to it.
  Checks run cheapest first: method (405), `Origin` (403), token (401 or 503),
  declared body size (413), then the SDK, which also enforces the 64 KB limit for a body
  without a Content-Length. One `createMcpHandler` per request rather than one per
  isolate, so the tools see this request's origin (for clone URLs) and caller (for the
  audit line) through a closure, instead of smuggling them through the SDK's OAuth-shaped
  `authInfo`; the cost is building a small object per request. Tool errors: a
  `PolicyRefusal`, or an Artifacts 400, 404 or 409, becomes `isError: true` text the
  agent can read; anything else is a server error with the message logged. Audit lines
  are JSON like the git proxy's: `mcp` (method, status, agent label, token fingerprint)
  and `mcp-tool` (tool, namespace, repo, label, fingerprint, result). `X-Hoard-Agent`
  values outside `[A-Za-z0-9._@:-]{1,64}` are logged as `invalid`. `gc_status` calls
  `discoverRepos` with the one namespace asked for, so other namespaces are neither
  listed nor checked (no extra Artifacts operations, nothing outside the allow-list in
  the answer). Difference from the plan, flagged: the plan says JSON responses only, but
  the SDK's 2025 path cannot be configured that way and answers with a one-message event
  stream (FINDINGS M3). The 2026-07-28 path is JSON. Hand-wiring the 2025 path around
  `isLegacyRequest` to force JSON was turned down as more code for no behaviour a client
  can tell apart.
- 2026-12-06 (MCP M3 deploy): deployed with the operator's approval. `AGENT_NAMESPACES`
  went into Infisical through the API calls `secrets.mjs gen` uses, because the script
  has no command for a chosen value; worth a `set` command in the Pancakes template
  (STACK_NOTES). Deploying needed `.void/project.json`, `cloudflare.json` and
  `preview-deploy-config.json` in the worktree (gitignored, copied from the main checkout);
  without them Void reports "Not logged in".
- 2026-12-06 (MCP M4, write tools): `create_repo`, `mint_token`, `revoke_token`,
  `fork_repo` and `copy_from_parent` on `/mcp`. The admin handlers' work moved into
  plain service functions in `admin.ts` (`createRepoWithToken`, `mintRepoToken`,
  `revokeRepoToken`, `forkRepoWithToken`, `copyFromParent`) that both the admin routes
  and the tools call, so there is one copy of each operation; their refusals and partial
  failures are an `AdminRequestError` with the HTTP status the admin routes answer with,
  and the MCP route passes its message on as a tool error. The admin routes' answers did
  not change (their tests pass unchanged). Each tool runs, in order: namespace allow-list,
  name rules (the admin routes' `checkRepoNames`, which also refuses the `template` name),
  token lifetime cap, then the Artifacts-backed caps (daily create cap for `create_repo`
  and `fork_repo`, active token cap for `mint_token`), and only then the operation; the
  checks that need no call come first, so a refused request costs nothing. Annotations
  follow the plan's table: every write tool says `readOnlyHint: false`; `revoke_token`
  adds `destructiveHint: true` and `copy_from_parent` `idempotentHint: true`. The plan's
  "none" for create, mint and fork is read as no further hint; by the MCP specification a
  client then assumes a write tool may be destructive, which is the cautious reading.
  The tool descriptions of the three token-returning tools tell the agent to hand the
  token to git's credential helper and not repeat it. Not live-tested here: M5 runs every
  write tool against a running hoard in `lfsx-test-mcp`.
- 2026-12-06 (MCP M5): `scripts/mcp-integration.ts` is the plan's integration script,
  written in TypeScript and run with Node's type stripping like the other `.ts` probes,
  with plain `fetch` and no MCP client dependency (plan section 6). Production tokens come
  from Infisical (`SECRETS=infisical`, the same calls `scripts/secrets.mjs` makes) because
  `.env` holds a development `AGENT_ADMIN_TOKEN`; tokens stay in memory and in git
  credential files inside a temporary folder that is removed at the end. The script
  refuses any namespace not starting `lfsx-test-`, since it creates and deletes repos. It
  creates the namespace only with `CREATE_NAMESPACE=1`. The cap checks run by default
  because they are the security boundary; they create at most 10 tiny repos, all deleted.
  Run once against production after the M4 deploy, with the operator's go-ahead: 64 of 64
  (FINDINGS M5). The `lfsx-test-mcp` namespace is kept (empty) for later runs.
  M5 also drops `responseMode: "json"` from the `/mcp` handler: the SDK logged a warning
  for it on every request, and the default `"auto"` gives the same JSON answers because
  hoard's tools send no notifications (FINDINGS M5, "Audit lines in production").
- 2026-12-06 (MCP M6, GC summary): the weekly run saves `.gc/last-run.json` in the LFS
  bucket at its end (`putJson` in `presign.ts`, one Class A operation a week), and the
  read-only tool `gc_last_report` reads it (`getJson`, one Class B operation a call).
  R2 because the run already writes there and it needs no new resource or binding; `.gc`
  is not a valid namespace, so discovery never mistakes it for a repo prefix, and the
  `.trash/` lifecycle rule does not reach it. The report keeps counts only: no oids, no
  tokens and no error text, because agents read it and error text can carry another
  service's raw answer (plan section 2.1); `failed_to_move` says a sweep stopped, the log
  says why. The tool returns only the asked namespace's lines (`<namespace>/` prefix),
  after the usual namespace allow-list check, so one agent namespace never sees another's
  repos. A failed save is logged and never fails the run. A missing or unreadable report
  is a tool error that says when the next run is. One report, replaced each week; no
  history (the logs have it).
- 2026-12-06 (security review, batch C): small tidy-ups from the verified security
  review. The LFS batch cap drops from 1,000 to 100 objects, the git-lfs default
  `lfs.transfer.batchSize`; no documented setup raises it, and each object costs one R2
  HEAD. A batch body whose `Content-Length` is over 64 KiB gets `413` before it is parsed,
  because parsing has to happen before the access check (the scope depends on
  `operation`). A full batch of 100 is about 10 KB. Tradeoff, flagged: a body sent without
  `Content-Length` (chunked) is not counted, since that needs a streaming reader; Workers'
  own body and CPU limits bound it, and git-lfs always sends the header. The git proxy logs
  only the `service` query parameter (and `"other"` for any value that is not a Git
  service) instead of the whole query string, so caller text never lands in the logs. The
  upstream fetch uses `redirect: "manual"`, like the access check already did: Artifacts
  sent no redirect in testing (FINDINGS, "Security review batch C"), and if it ever does,
  git should see the 3xx rather than hoard following it with the caller's token. The GC
  candidate sort uses `compareByOid`, which returns 0 for equal OIDs. None of these apply
  to `/mcp`: it already refuses bodies over its own limit by `Content-Length` and makes no
  upstream proxy fetch.
- 2026-12-06 (security review, batch D): no rate limiting, for now. The review found no
  rate limit on the LFS batch route, the GC routes or `/mcp` (findings 2-5, 4a-3, 4b-3).
  Every route that could be limited already needs a credential (a repo token checked by
  Artifacts, `GC_TOKEN`, `ADMIN_TOKEN` or `AGENT_ADMIN_TOKEN`), and each call is capped
  (100 objects per batch, `MAX_MOVES_PER_CALL`, `MAX_REFERENCED_OIDS`, 1,000 copies per
  call, the `/mcp` body limit). The worst a caller can do is repeat capped work they are
  already allowed to do. A limit would need a Workers Rate Limiting binding, which is a
  new resource and a design change, and the operator decided against new rate limiting.
  Revisit if hoard gets a public or unauthenticated route, or if logs show abuse.
- 2026-12-06 (MCP M7, repo-token tools): repo-token holders get their own route,
  `POST /mcp/<namespace>/<repo>`, not `/mcp`. A repo token does not say which repo it
  is for and Artifacts has no API to ask, so the repo has to come from the URL, and a
  separate route keeps `/mcp` the agent token's only door (plan section 3). The token is
  checked with the Git endpoint read check the LFS routes use (`artifacts-access.ts`): one
  Artifacts request per MCP request, read is enough because write tokens also clone
  (FINDINGS R5), and Bearer and Basic both work. Before that check, the route refuses
  without calling Artifacts: no token, an expired label, and any of hoard's own tokens
  (`ADMIN_TOKEN`, `GC_TOKEN`, `AGENT_ADMIN_TOKEN`), so hoard never sends its own secrets to
  Artifacts as if they were repo tokens. The route is not limited to `AGENT_NAMESPACES`:
  that list limits the shared agent token, while a repo token already reaches all of its
  repo's content, and this route shows less than a clone. Three tools, all read-only and
  all about the URL's repo only: `repo_info` (the list fields plus default branch; no
  `remote` or `id`), `token_expiry` (active tokens' scope and dates, no ids or values,
  plus the label on the caller's own token, which is a hint, token-expiry.ts) and
  `lfs_usage`. Flagged tradeoff: `lfs_usage` lists at most 10 R2 pages (10,000 files) per
  call and then says `complete: false`, because a repo-token holder can call it as often as
  they like and each page is a Class A operation; an exact count for larger repos would
  need a stored counter kept by the LFS routes, which is new state and a design change.
- 2026-12-06 (security review, batch A): the Worker never accepts a GC grace below one
  day, on any route, and there is no override. Before, `allow_short_grace: true` let
  any `GC_TOKEN` holder sweep with a 1 second grace, so one call could trash every LFS
  object of a repo, including uploads from seconds ago (review finding 4a-1, medium). The
  operator chose the one-day floor everywhere over a new `GC_ALLOW_SHORT_GRACE` setting:
  no new variable, and production cannot be switched into the unsafe mode by mistake.
  The flag existed only for `scripts/b9-integration.sh`, which now runs its dry run and
  sweeps with `scripts/gc.ts --local`: the same `sweepRepo` code, run on the tester's
  machine against R2 with the R2 keys from `.env`. That needs no special Worker, and the
  R2 keys already allow anything the sweep does, so `--local` grants nothing new. It
  accepts a short grace only for repos named `lfsx-test-*`. Listing, marking, restoring
  and the refusals still go through the Worker under test.
  The review's optional guard is also in, in a narrow form: in sweep mode, the weekly
  run and `scripts/gc.ts --sweep` refuse a repo Artifacts still has when its mark step
  found no references at all. That case is far more likely a broken mark (or the C-1
  scenario, a tampered `gc-mark` that prints nothing) than real garbage. The HTTP sweep
  route does not refuse it: whoever calls it already chose the list, an override flag
  there would protect nothing against a `GC_TOKEN` holder, and the route is how an
  operator sweeps a repo that truly has no references, after checking it. Tradeoff,
  flagged: the guard catches an empty list only. A tampered mark step that prints one
  real oid still passes; batch B (a fresh sandbox per repo) is the fix for that.
- 2026-12-06: Garbage collection at scale (`docs/roadmap/gc-scale.md`, approved on PR #20).
  A weekly planner starts one Workflow instance per due repo, each marking and sweeping in
  a fresh sandbox, with a concurrency of 10 (under 1,000 repos expected during incubation).
  A repo is due after a push (`last_push_at`), when an upload's grace has passed, when a
  young unreferenced object comes of age, or after 30 days without a mark. Dirty state
  lives in a D1 table, chosen over KV and R2: all three cost about nothing at 10,000 repos,
  but D1 answers "which repos are due" with one query and makes the two writers (LFS batch
  route and Workflow) atomic, while KV hits the 1,000 operations per invocation limit and
  R2 needs a GET per repo. Artifacts `pushed` events are left out because they need one
  subscription per repo.
- 2026-12-07: GC at scale, step 3 (per-repo unit and state, still in the cron). The weekly
  cron now plans its run from `gc_repo_state` in D1 (first D1 use in hoard, `db/schema.ts`)
  and runs due repos first, then the rest while its 10 minutes last. `runOneRepo` is one
  repo's whole job (fresh sandbox, mark, sweep, state write), ready for the Workflow step.
  Choices made in the build:
  - Report mode records `reported`, not a mark time, because `last_marked_at` means "the
    last mark that fed a sweep". Tradeoff, flagged: until `GC_MODE` is `sweep`, every
    repo stays due and the run does what it did before step 3, so a report-mode run cannot
    show the container-hours dirty tracking will save. The alternative, recording marks in
    report mode, would leave garbage up to 30 days after the switch to sweep mode.
  - The state only orders work. If D1 cannot be read, every repo counts as due; a failed
    write is logged and ignored (gc-scale.md 6.3).
  - The sweep's 1 hour mark-age check uses the time the mark began, the older and safer
    of the two ends. It is optional in `sweepRepo` because the HTTP routes get their list
    from the caller and do not know when it was made.
  - A sweep that stopped early (move cap, time limit or a failed move) sets `revisit_at` to
    the mark time, so the repo is due again next run.
  - The sandbox ID is `gc-` plus 32 hex characters of SHA-256 over the run start and the
    repo name: new per repo and run, and no repo name in container names. Its inactivity
    timeout is the 5 minute mark timeout plus 2 minutes.
  - Discovery reads Artifacts' REST repo list per namespace (200 per page, at most 1,000
    pages) instead of one `getRepo` per R2 prefix. A failed or unfinished list leaves the
    whole namespace unchecked, never orphaned.
  - Not in step 3: the ref advertisement hash (`refs_hash` stays null until the Workflow
    step computes it), so a push that drops refs is caught by the 30 day pass or by time
    left over in the run, not at once. The upload marker is step 4.
- 2026-12-10: Void 1.13.0 hold lifted at 1.14.0.
- 2026-12-07: GC at scale step 3 deployed (PR #24) as Worker version 31092f66, with the D1
  migration applied. The first scheduled run was 2026-12-13 03:00 UTC, in report mode.
- 2026-12-12: GC at scale, step 4 (upload marker). The LFS batch route sets
  `upload_due_at` (upload time plus the 14 day grace, earliest value kept) with one upsert
  in `waitUntil`. A D1 error is logged and ignored.
  - "Hands out an upload URL" is taken literally: a batch whose objects are all stored and
    young gets no upload action and writes nothing. Downloads and refused calls write
    nothing.
  - One narrow gap, accepted: if an older marker is already due while the weekly run is
    working on the repo, an upload that lands after the sweep listed R2 keeps the older
    value, and the run's final write then clears it. That upload waits for the 30 day pass
    (or a later upload's marker). Closing it needs a second column; it can only delay
    collection, never delete more.
  - The statement is tested on Node's SQLite with the real migration, behind a few lines
    that stand in for the D1 binding, because keeping the earliest value is SQL's job.
- 2026-12-12: GC at scale, step 5 (Workflow fan-out). The cron is now a planner that starts
  one `gc-repo` Workflow instance per repo with `createBatch`; `workflows/gc-repo.ts` marks
  and sweeps, with `concurrency.limit` 10. Choices made in the build:
  - The ref advertisement hash (accepted by the maintainer, FINDINGS R9) is stored only
    with a sweep-fed mark, taken before the clone. A repo is skipped only when state does
    not call it due and a hash was read and matches. A failed or incomplete advertisement
    means a mark. A skip writes no state, so the 30 day pass still comes due.
  - An orphan is confirmed with `getRepo` (404) inside the mark step, because an instance
    can wait in the queue for hours and the repo may have been created again.
  - A `running` state older than the one hour hold now counts as `failed`: an instance
    that died mid sweep must not be skipped on an unchanged hash.
  - The step's sweep stops after 10 minutes (`revisit_at` then brings the repo back), so it
    ends inside the 20 minute step timeout.
  - Per-repo report keys are `.gc/runs/<date>/<namespace>/<repo>.json`, not the hashed name
    the design sketched, so `gc_last_report` lists one namespace without reading the rest.
    It returns at most 200 lines and says `complete: false` beyond that.
  - No `default_retention`: the paid default (7 days) is what the design asked for.
    Corrected 2026-12-13: the live Workflow keeps finished instances for 30 days (entry below).
  - `GC_MODE` is read when an instance runs, so queued instances follow a change back to
    `report`.
- 2026-12-12: GC at scale, step 5, after review. The ref advertisement is hashed only when
  it lists at least one ref. A protocol v2 capability list has the same envelope and does
  not change with a push, so its hash would skip changed repos. Anything unrecognised,
  including an empty repo's reply, means a mark and no stored hash. The planner now also
  saves its summary before the first batch.
- 2026-12-13: Correction after the step 5 deploy: `hoard-gc-repo` keeps finished instances
  for 30 days, not the 7 assumed on 2026-12-12 (FINDINGS, step 5 live run). No config
  changed: the storage this adds stays inside the included 1 GB-month, so 30 days is left
  as it is. A shorter `default_retention` remains possible if that changes.
- 2026-12-17: Prototype read-only repository browser (`/browse`), branch
  `prime/prototype-task-hoard`. Calls made, each open to veto:
  - New dependencies: `@cloudflare/artifacts ^0.1.0` (asked for), plus `svelte ^5.61.1` and
    `@void/svelte` pinned to `1.14.0`, exact because it must match `void` 1.14.0 (1.18.0
    needs void 1.18.0). Lift the pin when void is upgraded.
  - `minimumReleaseAgeExclude` for `@cloudflare/artifacts@0.1.0` only: it was published the
    same day and pnpm otherwise resolved the empty `0.0.0` stub. Lift once the release is old
    enough (TODO).
  - Auth reuses `ADMIN_TOKEN` through the browser's Basic dialog (password is the token),
    converted to Bearer so `checkAdminAuth` stays the only comparison. No per-person identity.
  - `allowAccountRoutes: true` so the namespace list works (the admin token already reaches
    all namespaces). The `authorize` map is spelled out per resource; all writes are `false`.
  - Pages are client-only (`ssr = false`); loaders only parse the URL. State lives in the
    query string (`ref`, `path`, `file=1`, `tab`, `commit`).
  - Limits: 1 MB file preview, 30 commits per page, first 100 repos without paging, one
    folder per tree read (no `lastChanges`, to spare the rate limit).
  - `?mock` works in dev only, kept in sessionStorage for the tab.
  - `client/env.d.ts` is hand-written (vite/client types are not available). tsconfig
    `include` gained `client` and `middleware`. `pages/**` is a fallow entry.
- 2026-12-16: Fallow (3.58.0, run with `npx`, not a dependency) gates CI as a ratchet using
  committed baselines in `fallow-baselines/`: dead code, duplication and complexity fail
  only when new. Fallow has no Void plugin, so the Void entry points are listed in
  `.fallowrc.json`. `export` was dropped from symbols used only in their own file. See
  `docs/FALLOW.md`.
- 2026-12-17: The maintainer's deployment is to be served at `https://hoard.kiff.website`:
  a Cloudflare Custom Domain in `void.config.ts` (`cloudflare.routes`). workers.dev stays
  on, so remotes, stored credentials and MCP configs made on the old host keep working;
  nothing in hoard builds its own address except `hoardRemote`, which follows the request's
  host, so remotes in admin answers match the host the call was made on. The root route
  `/` now serves a static landing page (`routes/index.ts`, `server/services/landing.ts`):
  no script, no cookies, no analytics, a locked-down CSP. It is plain server-rendered HTML
  and not a Svelte page, because SPEC section 4 says no pages, no Svelte and no client
  code, and Svelte would add `svelte` and `@void/svelte` (open question for the maintainer).
  Nothing else changed: hoard has no sign-in, and the admin, GC, MCP and Git routes keep
  their own bearer tokens, none of which `/` touches. Presigned R2 URLs stay on the S3 API
  domain, so LFS transfers do not move. The route makes the file specific to one
  deployment, so the README tells other deployers to change it. Not verified: the request
  body limit on the custom domain follows the `kiff.website` zone's plan (100 MB on Free
  and Pro, above the 64 MiB push limit), and the zone's plan has not been checked.
- 2026-12-17: `/browse` real-account trial (FINDINGS): the diff view asks the SDK for at most
  25 files (`MAX_DIFF_FILES`, default 300) because a 75 file commit cost 156 REST reads; the
  header says "files shown" because the SDK's counts cover shown files only; the API base
  URL is built from `location.origin` so a page address with credentials still works.
