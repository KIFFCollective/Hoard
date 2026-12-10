# FULL_STACK_CLOUDFLARE

A reusable description of KIFF's standard Full Stack Cloudflare setup.

Last checked: 2026-12-02. Versions in section 3 come from Postarella's Void `1.12.2`
upgrade (2026-12-01, single app, npm) and Bouncer (pnpm workspaces, Better Auth
`1.7.29`). The section 5 pnpm settings were proven at those versions on 2026-12-02 in a
sample single app (install, `check`, `test`, `build`, `db generate`, `vp dev`), and
again with caret ranges and no `save-exact`. Versions are the last ones verified
together, not pins (see the version policy under section 3). Items
still marked VERIFY are not yet proven. Release notes of every listed component were
read on 2026-12-02 (Void 1.5 to 1.12, Vite+ 1.5 to 1.8, hono, Better Auth 1.7.19 to
1.7.29, MCP SDK 2.4.0, pnpm 12.17 to 12.26, Svelte 5.58 to 5.60, svelte-check).

## 1. How to use this file

- The **core** (sections 2 to 7) applies to every project on this stack.
- The **modules** (section 8) are opt-in. Delete the ones a project does not use.
- A project is either a single Void app (the default) or a multi-package repo of
  libraries and apps (module 8.5). In a multi-package repo, the Void parts of the core
  apply to each app, and library packages follow module 8.6 instead.
- Section 9 lists traps we already hit. Read it before the first session.
- Project-specific facts (networks, data model, MCP tools) stay in that project's
  `docs/SPEC.md`, not here.
- A project gets this file from the pancakes template and must not edit it. Findings that
  apply to every project go in that project's `docs/STACK_NOTES.md`; the maintainer merges
  them into the master copy (`stacks/fullstack-cloudflare/docs/TECH_STACK.md` in the
  Pancakes repo), and `pancakes update` brings the result to every project.

## 2. Principles

1. Simple and readable beats clever and fast. Pick the version a newcomer understands.
2. Lego blocks: prefer what Void and Cloudflare already provide over custom code.
3. Boring dependencies. Ask before adding any. Aim for dependencies that "think" like this stack does.
4. When simplicity and correctness conflict, flag the tradeoff in a comment and in the
   reply. Never silently pick either side.
5. No lock-free tricks. Concurrency control is plain database status transitions
   (conditional `UPDATE ... WHERE status = ?` and check the changed row count).
6. One service layer. Routes, pages, and any other entry points (MCP tools, crons) are
   thin wrappers over `server/services/*`. Business logic lives nowhere else.
7. Never trust written-down external API facts blindly. Anything marked VERIFY is checked
   against current official docs before it is relied on.
8. Cheap by default: aim for the Cloudflare free tier.

## 3. Core stack

| Concern         | Choice                                                       | Last verified  | Notes                                                                                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------ | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime         | Cloudflare Workers                                           | n/a            | Deployed to the owner's own Cloudflare account                                                                                                                                                                                         |
| Node.js         | Node 26 LTS (or 24 LTS) locally and in CI                    | `26.12.0`      | Void 1.12 needs `^24.22.0 \|\| >=26.12.0`. Node 25 is refused (trap 9.5)                                                                                                                                                               |
| App framework   | Void, native app mode (not framework mode)                   | `1.12.2`       | https://void.cloud/guide/ . Version-matched docs in `node_modules/void/docs/`                                                                                                                                                          |
| Package manager | pnpm, for every project                                      | `12.16.1`      | See section 5                                                                                                                                                                                                                          |
| Toolchain       | Vite+ (`vite-plus`, `vp` CLI): Vite, Vitest, Oxlint, Oxfmt   | `1.8.0`        | `vite` is overridden in `pnpm-workspace.yaml` to `npm:@voidzero-dev/vite-plus-core@^8.4.0`                                                                                                                                          |
| Language        | TypeScript 7, strict                                         | `7.0.2`        | Type-checked by `vp check` (`.ts` files only, see 9.4)                                                                                                                                                                                 |
| UI              | Svelte 5 through Void pages (`@void/svelte`, `voidSvelte()`) | `5.57.2`       | `@void/svelte` matches the Void version. Server-rendered loaders and actions first. No React, no UI kits, no client state libraries                                                                                                    |
| Server routes   | Void `routes/` (Hono underneath)                             | hono `4.13.19` | Do not add hono as a direct dependency (trap 9.33). Void 1.12.2 holds hono at `>=4.13.19 <4.13.20`, and Void 1.13.0 and later accept `^4.13.19` (see 9.33). Handlers may return a raw `Response` |
| Validation      | `zod`                                                        | `4.6.7`        | Env, forms, and tool inputs                                                                                                                                                                                                            |
| Database        | D1 + Drizzle via `void/db`                                   | via Void       | Migrations from `void db generate`, committed                                                                                                                                                                                          |
| IDs             | UUID v7                                                      | n/a            | Workers only has `crypto.randomUUID()` (v4). Ask before adding a package                                                                                                                                                               |
| Dates           | Plain `Date` and numbers                                     | n/a            | Do not use `Temporal`; it is not available in Workers and we dropped it (2026-11-26)                                                                                                                                                   |
| Secrets         | `env.ts` + Infisical + `scripts/secrets.mjs`                 | n/a            | Never committed, never logged. Dev and production: module 8.8                                                                                                                                                                          |
| Deploy          | `void deploy`                                                | n/a            | Commit `void.lock.json`. Debug deploys with `void project logs`                                                                                                                                                                        |
| Versioning      | Semantic Versioning, first release `0.1.0`                   | n/a            | Until `1.0.0`, minor versions may break things                                                                                                                                                                                         |

**Version policy: the latest release that works.** These tools are new and release
often, so every project stays on the newest release of each dependency that works with
it. The versions above are the last ones verified together. Treat them as a floor, not a
target: start a new project on the latest releases, not on these.

- Declare dependencies with caret ranges (`^1.8.0`), which is what `pnpm add` writes.
  Do not use `save-exact` or exact versions. `pnpm-lock.yaml` records what is installed.
- Move forward often with `pnpm update --latest` (section 5), then run the upgrade
  checks in section 7.
- An exact version is only for a hold: a newer release breaks the project. Then pin only
  that package, record why in `docs/DECISIONS.md`, and add an **[Agent]** TODO to lift
  the hold. A pin with no DECISIONS entry is a mistake; turn it back into a caret range.
- Executor apps are the standing hold: pin `apps` to the exact version the Executor host
  runs (`executor apps framework --host <host>`), not the newest on npm, and change it
  only when the host moves. Record it in `docs/DECISIONS.md` like any other hold.
- Do not set `save-exact` in `.npmrc`. `packageManager` is the one field that must be
  exact (section 5).
- When a project verifies newer versions than this file lists, update this file.

All of the above are MIT or Apache-2.0, so they are compatible with AGPL-3.0 projects.
Check each new dependency's license before adding it.

## 4. Repo layout

Void conventions win where they differ. This is the single app layout. A multi-package
repo puts one of these per app under `apps/` (see 8.5).

```
void.config.ts           Worker settings (compatibility date and flags)
vite.config.ts           Vite+ config: plugins, fmt, lint, test
env.ts                   typed env schema
auth.ts                  Better Auth customization (if the auth module is used)
db/schema.ts             Drizzle schema
db/migrations/           generated by `void db generate`, committed
routes/                  API routes (Hono). `.well-known/` is the only dot folder Void reads
pages/                   Svelte pages, `*.svelte` + `*.server.ts`
crons/                   scheduled jobs (if used)
queues/                  queue consumers (if used)
container/               sandbox image: Dockerfile and its own package.json (if used)
server/
  services/              all business logic
  ...                    small single-purpose helpers
client/                  browser-only helpers
scripts/                 manual smoke scripts, never run in CI
test/                    `*.test.ts` unit tests
docs/                    SPEC, DECISIONS, TODO, REFERENCES, ISSUES, TECH_STACK
docs/roadmap/            v1.md, v2.md ...
README.md  AGENTS.md  LICENSE.md
```

`vp build` writes to `.cloudflare/` (Void 1.5.0 and later). It is build output and is
ignored by git.

## 5. Config files

`pancakes new fullstack-cloudflare <folder>` writes all of these (master copies:
`templates/fullstack-cloudflare/files/` in the Pancakes repo, where a leading `_` in a
name stands for a dot). Adjust only the marked parts. Postarella and Hoard still use npm, so do not take
`pnpm-workspace.yaml`, lockfiles or `package.json` overrides from them.

| File                  | What it does                                                                                                                   | Adjust                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| `pnpm-workspace.yaml` | overrides and `allowBuilds` (see below)                                                                                        | `packages` (multi-package repos only)   |
| `.editorconfig`       | UTF-8, LF, two-space indent; Markdown keeps trailing spaces                                                                    | nothing                                 |
| `.gitattributes`      | `* text=auto eol=lf`, binaries marked, lockfile and migration meta generated                                                   | nothing                                 |
| `.gitignore`          | ignores `.void/`, `.wrangler/`, `.void-wrangler.jsonc`, `.env*` (keeps `.env.example`, `.env.schema`), `dist/`, `.cloudflare/` | nothing                                 |
| `tsconfig.json`       | extends `.void/tsconfig.json`, strict, `allowImportingTsExtensions`                                                            | `include` list                          |
| `vite.config.ts`      | Void plugins, type-aware lint, fmt ignores                                                                                     | `fmt.ignorePatterns`                    |
| `void.config.ts`      | compatibility date and flags; `cloudflare` traffic settings (trap 9.22)                                                        | date; flags only if a module needs them |

Every project uses pnpm, single apps and multi-package repos alike. Commit
`pnpm-lock.yaml`; there is no `package-lock.json`. Older projects on npm can stay on what
works until they are upgraded.

- Install pnpm directly, since Node 25 and later have no Corepack:
  `npm install -g pnpm@latest` (this is the only `npm` command a project needs). Keep it
  current with `pnpm self-update`. The root `package.json` records it in
  `"packageManager": "pnpm@<version>"`, which must be exact; update it along with pnpm.
  In CI, `pnpm/action-setup` reads it.
- Install with `pnpm install`, add dependencies with `pnpm add <name>`, see newer
  releases with `pnpm outdated`, move to them with `pnpm update --latest` (`-r` in a
  multi-package repo for both), and run scripts
  with `pnpm run <script>` (trap 9.17). CI installs with
  `pnpm install --frozen-lockfile`.
- `pnpm-workspace.yaml` holds the settings npm would keep in `package.json`. A single
  app needs it too, without a `packages` list:
  ```yaml
  overrides:
    vite: npm:@voidzero-dev/vite-plus-core@^8.4.0
    # drizzle-kit (through Void) pulls an old esbuild via @esbuild-kit (trap 9.28)
    "@esbuild-kit/core-utils>esbuild": ^0.28.2
  allowBuilds: # see trap 9.15
    esbuild: true
    sharp: true
    workerd: true
    better-sqlite3: false
  ```
  Proven on 2026-12-02 in a sample single app with pnpm `12.16.1`, first with the
  section 3 versions and then with caret ranges everywhere (install, `check`, `test`,
  `build`). The overrides take ranges too; raise their floor when Vite+ moves to a new
  core. `pnpm why esbuild` shows no `0.18.20` left, and `pnpm peers check` reports
  no issues. The `peerDependencyRules` block from Void 1.4.0 is no longer needed,
  because Void 1.12.2 accepts `vite: ^8.0.0` and the 8.3.8001 core satisfies it. On
  Windows, keep the project path short (trap 9.32).

`package.json` scripts (single app; in a multi-package repo these go in each app):

```json
{
  "dev": "vp dev",
  "build": "vp build",
  "preview": "vp preview",
  "check": "vp check && vp test run --reporter=dot",
  "fix": "vp check --fix",
  "test": "vp test run",
  "db:generate": "void db generate",
  "deploy": "void deploy",
  "postinstall": "void prepare"
}
```

`vite.config.ts` shape:

```ts
import { defineConfig } from "vite-plus";
import { voidPlugin } from "void";
import { voidSvelte } from "@void/svelte/plugin";

export default defineConfig({
  plugins: [voidPlugin(), voidSvelte()],
  fmt: { ignorePatterns: ["LICENSE.md", "AGENTS.md", "db/migrations/**", "dist/**"] },
  // `vp check` type-checks .ts files only when both options are on.
  lint: { options: { typeAware: true, typeCheck: true } },
  test: { include: ["test/**/*.test.ts"] },
});
```

Before Void 1.8.0 the Void plugins had to be skipped under Vitest
(`process.env.VITEST === "true"`). Void 1.8.0 fixed that (void#762); remove the switch
when upgrading.

## 6. Code style

- TypeScript everywhere. Local imports use explicit `.ts` extensions (see 9.3).
- Small functions, clear names, comments that explain why. No jokes in comments.
- Product theming (names, playful copy) lives in UI copy and docs only. Code uses plain
  names. Keep a vocabulary table in the SPEC mapping theme words to code names.
- Wrap any use of an undocumented framework internal in one file with a loud error and
  a comment linking the upstream issue.
- Tests import from `vite-plus/test`. Unit tests cover plain functions; anything needing
  the running app goes in a smoke script under `scripts/`.
- Tests never call real third-party services by default. Mock `fetch`.

## 7. Working agreement and docs system

Every project carries the same doc set. The agent reads them in this order.

| File                 | Role                                                                                      |
| -------------------- | ----------------------------------------------------------------------------------------- |
| `AGENTS.md`          | Session rules for coding agents (written by pancakes)                                     |
| `docs/SPEC.md`       | Stable contract: goals, non-goals, principles, stack, architecture, open decisions        |
| `docs/roadmap/vN.md` | Milestones with checklists. M0 is a foundation that proves the stack end to end, deployed |
| `docs/DECISIONS.md`  | One dated line per non-obvious choice, newest at the bottom                               |
| `docs/TODO.md`       | Open work flagged **[Agent]** or **[Operator]**                                           |
| `docs/REFERENCES.md` | Docs and upstream issues behind the spec                                                  |
| `docs/ISSUES.md`     | Upstream bugs being tracked                                                               |
| `docs/TECH_STACK.md` | This file                                                                                 |

Upgrade policy: stay on the latest release that works (section 3). Upgrade often, one
at a time where practical when something breaks, with a DECISIONS entry listing what was checked (`vp check`, `vp test`, `vp build`, a fresh
clone install, and the dev requests that matter). Remove workarounds the upgrade makes
unnecessary. When an upgrade skips several Void minors, regenerate the lockfile (trap
9.27). If a new release breaks something, record why the package is held back and add an
**[Agent]** TODO to move forward again.

## 8. Optional modules

### 8.1 Auth (Better Auth, configured by Void)

This module is for an app that owns its own users. If the app should share logins with
other company apps, use module 8.7 instead and do not add this module.

- `auth.ts` with `defineAuth`. Native Void apps only. Spread `defaults` explicitly; Void
  does not deep merge.
- Plugin tables must appear in `void db generate` output. Indexes Void's generated
  schema cannot express need a hand-written migration (trap 9.30).
- Better Auth and its plugins must resolve to the same version as Void's copy, so pnpm
  keeps one (`pnpm why better-auth` shows a single version). Track the latest stable
  release that Void's range accepts (`1.7.29`; Void
  1.12.2 requires `^1.7.27`). A release outside that range needs a Void upgrade first.
  Read the release notes for "action required" items on each raise.
- Closed sign-up (single-owner or invite-only apps): a
  `databaseHooks.user.create.before` hook that throws `APIError` when the new user is
  not allowed (a user already exists, or no invite matches). It covers every sign-up
  path, including OAuth sign-up. Test it.
- Do not rely on Better Auth's session cookie cache when other apps check sessions
  against this server; a logged-out user could still pass until the cache expires.
- VERIFY per project: extra plugins (API key, organization, OAuth provider) and
  `advanced.crossSubDomainCookies` work through `defineAuth`. Cross-subdomain cookies
  need a custom domain, because `workers.dev` is on the Public Suffix List.
- Rate limits: keep the defaults, and set `rateLimit: { storage: "database" }` so all
  Worker instances share one count. Void only rate limits deployed requests.
- Routes and pages that need the auth instance itself call `getAuth(c)` from
  `void/auth` (Void 1.7.0 and later, void#661). Do not read `c.get("__voidAuth")`.
  Since Void 1.10.0, `getAuth(c).api` calls send their cookies to the browser, so
  `getAuth(c).api.signUpEmail()` signs the current browser in. To create an account for
  someone else, use the admin plugin's `createUser`.
- To reject a sign-up, throw from `databaseHooks.user.create.before`. Since Better Auth
  1.7.21, an error thrown from `sendVerificationEmail` is only logged and the sign-up
  still succeeds.

### 8.2 Remote MCP server

- Stateless route with the official SDK v2 (`@modelcontextprotocol/server` `2.3.1`,
  `createMcpHandler`, default `legacy: "stateless"`). No Durable Objects. `2.4.0` is out
  (2026-10-23) but not yet tried here. Its upgrade notes: `x-mcp-header` on a `number`
  parameter is rejected, an `outputSchema` built from `z.object(...).meta({ id })` is no
  longer wrapped in `{ result }`, and the bundled Ajv rejects `$id` or `$ref` values with
  an invalid URI scheme.
- Better Auth 1.7.23 changed `requireMcpAuth` to read signing keys from the auth
  instance instead of over HTTP, and fixed its 500 on Workers that cannot fetch their
  own hostname. VERIFY whether `global_fetch_strictly_public` (9.1) is still needed for
  MCP once a project is on Better Auth 1.7.23 or later. If a project uses DPoP
  (`createMcpProtectedRequestHandler`), set `dpop.replayStore` to a shared store such as
  `createDpopReplayStore(internalAdapter)`; the default is in memory per instance.
- OAuth: Better Auth `mcp()` plugin plus `jwt()`. Do not also add `oauthProvider()`.
  Add `@better-auth/oauth-provider` as a direct dependency only if pages import its
  client plugin.
- Client registration: open DCR for now. CIMD needs an SSRF-safe fetcher that Workers
  cannot provide yet.
- Void only forwards `/api/auth/*`, so add `routes/.well-known/[...path].ts` to pass the
  discovery URLs through. Issuer is `<origin>/api/auth`.
- Derive the resource URL (token audience) from the request origin so every environment
  works without config.
- Needs `global_fetch_strictly_public` (see 9.1).
- Keep a manual end-to-end script (`scripts/smoke-mcp-oauth.ts`) that walks the whole
  OAuth flow against a running server. Node's `fetch` changes some OAuth answers
  (trap 9.26).

### 8.3 Storage, scheduling, queues, rooms

- Files: R2 via `void/storage`. Never pass large files through a Worker request body.
- Scheduling: Void `crons/` (`export const cron = "..."` + `defineScheduled`). Test with
  the local trigger endpoint `/__void/scheduled`.
- Queues: Void `queues/`. Void configures no dead-letter queue (trap 9.9). Test with
  `/__void/queue`.
- D1 read replication: Void 1.11.0 added `database.readReplication`, and new databases
  default to replication off. Databases created before that may already have replicas,
  so set `database.readReplication: false` in `void.config.ts` and redeploy unless the
  app is written for replicas. With replication on, reads that decide what work to do
  must use the primary (`withSession("first-primary")`, or
  `createDb(env.DB, { session: "first-primary" })` since Void 1.8.0).
- WebSocket rooms: reach a room from a route, auth hook, queue consumer or cron with
  `getRoom()` from `void/ws/server` (documented at Void 1.12.2; earlier versions had no
  public way). Per-connection state: trap 9.11.

### 8.4 Sandboxes (containers)

Use when a project must run native binaries or long commands that a Worker cannot.
Source: `node_modules/void/docs/guide/sandboxes.md` and `reference/config.md` (`sandbox`).

- A Void Sandbox is a Cloudflare Container behind a Durable Object. Importing
  `getSandbox` from `void/sandbox` enables it. Do not hand-write the Durable Object or
  the container binding.
- Cost: needs Workers Paid and Containers access. This breaks principle 8, so record it
  in `docs/DECISIONS.md` when a project adopts the module.
- Docker must be running for `vp dev` and for `void deploy` (the deploy builds the
  image). CI that deploys needs Docker too.
- `getSandbox(id, options)` does not start anything; the first command or file operation
  does. IDs are 1 to 63 characters and each ID is its own isolated container. Use one ID
  per unit of work when work must not share state.
- Options: `enableInternet` (default `false`, keep it off unless needed),
  `inactivityTimeoutMs` (default 10 minutes, maximum 6 hours), `labels`. Internet
  access and labels take effect on the next container start.
- Commands are an executable plus an argument array: `sandbox.run(['tool', '--flag', x])`.
  Never wrap user input in `['sh', '-c', ...]`.
- Always await `run()` or `exec()` then `process.output()`. Unattended background
  commands can stop when the sandbox goes idle. Pass `signal: AbortSignal.timeout(ms)`.
- Move files through the Worker: stream R2 objects in with `sandbox.files.writeFile()` and
  stream results out with `(await sandbox.files.readFile(path)).body` into
  `storage.put()`. The sandbox then needs no network and no R2 credentials.
- Container disk, files and processes are lost on idle stop, crash or restart. Save
  anything that matters to D1 or R2 before returning. Call `sandbox.destroy()` in a
  `finally` block when the work is done.
- Limits reject with `SandboxLimitError` (extends `UsageLimit` from `void/limits`).
  Void routes return a structured 429 when it is uncaught. In queue consumers, catch
  it and `msg.retry({ delaySeconds })`.
- Custom image: set `sandbox.image` (a Dockerfile path) and `sandbox.instanceType`
  (`lite`, `basic` with 1 GiB since Void 1.10.0, `standard-1` to `standard-4`;
  `standard-4` is 4 vCPU, 12 GiB) in
  `void.config.ts`. One `sandbox` block per app, so one size for every sandbox.
- Keep the image in a top-level `container/` folder with its own `package.json`,
  outside the Void app build.
- The image's final stage must copy the helper that matches Void's Sandbox SDK and must
  not run a server. At Void 1.12.2:
  ```dockerfile
  FROM node:26.12.1-trixie-slim
  COPY --from=docker.io/cloudflare/sandbox:1.0.3 /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim
  WORKDIR /workspace
  CMD ["sleep", "infinity"]
  ```
  The reference copy is `node_modules/void/sandbox.Dockerfile`. See trap 9.8.
- Commit `void.lock.json`; the sandbox adds a Durable Object migration. Never reorder
  deployed migration steps.
- VERIFY per project: Cloudflare Containers limits on the owner's account (concurrent
  instances, disk per instance type) and cold start time for the project's image.

### 8.5 Multi-package repos (pnpm workspaces)

Use when one repo holds several packages, such as shared libraries plus the apps that
use them. The pnpm setup from section 5 applies; this module adds workspaces.

Proven in the Bouncer repo on 2026-11-07 with pnpm `12.16.1`, Void `1.4.0`, Vite+
`1.4.0`, on Windows. Copy its root files as the starting point, then move every package
to its latest release (section 3 version policy).

- Layout:
  ```
  pnpm-workspace.yaml    packages, overrides, allowBuilds
  package.json           "private": true, "packageManager", root scripts that fan out
  tsconfig.base.json     strict settings every workspace extends
  packages/<name>/       libraries (module 8.6)
  apps/<name>/           Void apps, each with the section 4 layout
  ```
- Every workspace has its own `vite.config.ts` and its own `check`, `fix`, `test` and
  `build` scripts. Each workspace lists `vite-plus` and `typescript` as dev
  dependencies so the `vp` binary is linked there.
- Internal dependencies use `workspace:*`. pnpm replaces it with the real version when
  packing or publishing.
- Root scripts fan out: `pnpm -r run check`, `pnpm -r run test`, `pnpm -r run build`.
  pnpm runs them in dependency order. Run one workspace with
  `pnpm --filter <name> <script>`.
- `pnpm-workspace.yaml` adds the workspace list to the section 5 settings:
  ```yaml
  packages:
    - packages/*
    - apps/*
  ```
- App `tsconfig.json`: `"extends": ["../../tsconfig.base.json", "./.void/tsconfig.json"]`.
  The generated Void tsconfig only adds route types, so the strict settings must come
  from the base.
- Each app keeps its own `void.config.ts`, `vite.config.ts`, `tsconfig.json` and
  `void.lock.json`, and deploys from its own folder with `pnpm run deploy` (trap 9.17).
- Void writes a `.gitignore` into each app on first run. Delete it; the root one covers it.
- Two Void apps running at once need different dev ports and Worker inspector ports
  (trap 9.18).
- Test CI changes from a fresh clone first (trap 9.23).

### 8.6 Library packages

Use for TypeScript packages that are imported by apps rather than deployed.

- No Void, no Svelte. Plain functions over web standard APIs (`Request`, `Response`,
  `fetch`, `crypto`), so a library works in any Worker, page loader or route.
- Same language, lint, format and test rules as the core: TypeScript 7 strict,
  `vp check`, `vp test`, tests in `test/` importing from `vite-plus/test`.
- Runtime dependencies are even more restricted than in apps, because every app bundles
  them. Prefer none. A framework the library integrates with (for example `hono`) is an
  optional `peerDependency`, never a direct one.
- Inside the workspace, `exports` points at the `.ts` source so apps and tests need no
  build step. For publishing, `publishConfig` swaps `exports` to built JavaScript and
  `.d.ts` files in `dist/` (pnpm applies `publishConfig` on pack and publish). Public
  scoped packages also need `access: "public"`. KIFF's npm scope is `@kiffcollective`.
  Publish from CI only.
- Build with `vp pack`, configured in `vite.config.ts` as
  `pack: { entry: ["src/index.ts"], dts: true }`. It bundles to `dist/index.mjs` and
  `dist/index.d.mts`, so explicit `.ts` imports disappear, and workspace dependencies
  stay external. Check what will ship with `pnpm pack` before the first publish. pnpm
  adds the root `LICENSE.md` to the tarball.
- Library `tsconfig.json` extends `../../tsconfig.base.json` and includes `src`, `test`
  and `vite.config.ts`.
- Libraries version in lockstep with each other unless a project decides otherwise.

### 8.7 Shared company auth (Bouncer kit)

Planned, not yet released. Use when the app should share one login, one set of API keys
and one role vocabulary with the company's other apps. Source and contract: the Bouncer
repo's `docs/SPEC.md`.

- The app does not add module 8.1. It has no users table, no Better Auth, and no
  password handling. The shared auth server owns all of that.
- Install `@kiffcollective/bouncer-kit` and `@kiffcollective/bouncer-core` (MIT).
  Create one kit instance in a small `server/` helper with the auth server URL, issuer
  and this app's audience.
- Pages: call `verify(request)` in loaders and actions. Routes: use
  `requirePermission(resource, action)`.
- CSRF for cookie-authenticated writes is handled inside `verify()` by an Origin check.
  Do not add a separate CSRF mechanism; list any extra allowed origins in the kit
  config.
- An MCP server (module 8.2) on such an app is an OAuth resource server only. It accepts
  Bearer tokens issued by the shared auth server through `kit` and does not run its own
  OAuth provider.
- The app must be served on a subdomain of the shared cookie domain to receive the
  session cookie.

### 8.8 Secrets (Varlock for dev, Infisical for production)

The goal: agents make, store and deploy every secret themselves. They ask the operator
only for a value a person has to fetch from another service (OAuth client credentials,
a third-party API key), and once per name when a project with hand-set Worker secrets
moves to this flow. Infisical is the store and the backup for every production value.
Verified on 2026-12-03 with varlock 1.25.0, `@varlock/infisical-plugin` 2.1.3, Void
1.12.2 and the Infisical REST API.

**Where each value lives**

| Value                                                   | Development                                             | Production                                         | Who makes it                         |
| ------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------- | ------------------------------------ |
| Project-made key (session, signing, encryption, tokens) | `env/.env.schema` as `cache(randomHex(32, bytes=true))` | Infisical `prod:/<app>`, made by `secrets gen`     | The agent                            |
| Token shared by two KIFF apps                           | Infisical `dev:/shared`, read with `infisical()`        | Infisical `prod:/shared`, linked by `secrets link` | The agent (`gen` in one app, `link`) |
| Outside credential (OAuth client, provider API key)     | Infisical `dev:/<app>` or `dev:/shared`                 | Infisical `prod:/<app>` or `prod:/shared`          | The operator, once                   |
| Plain setting (email address, feature flag)             | Literal in `env/.env.schema`, `@sensitive=false`        | Infisical `prod:/<app>` or an `env.ts` default     | The agent                            |

`/<app>` is the folder named in `package.json` (below). Dev and production values are
always different. Open source contributors need no Infisical account to develop:
generated dev values come from varlock, and they put their own outside keys in
`env/.env.local` (gitignored).

**Production: `scripts/secrets.mjs`**

The template's script (Node only, owned by the template) talks to Infisical's REST API
with the machine identity and never prints a value:

```sh
pnpm run secrets status            # each name: in Infisical? on the Worker? in env.ts? what push does
pnpm run secrets list              # names stored in Infisical prod:/<app>
pnpm run secrets gen NAME [BYTES]  # random key, 32 bytes by default; keeps an existing one
pnpm run secrets gen-jwk NAME      # ES256 private JWK with a kid; keeps an existing one
pnpm run secrets link NAME         # prod:/<app>/NAME = reference to prod:/shared/NAME
pnpm run secrets adopt NAME...     # allow push to replace a Worker value set by hand
pnpm run secrets push              # Infisical prod:/<app> -> Worker secrets
pnpm run deploy                    # push, then void deploy
```

- Settings sit in `package.json`:
  `"secrets": { "project": "<infisical project id>", "path": "/<app>" }`. `pancakes new`
  writes `path` as `/` + the project name. It must be unique across KIFF, and it does
  not follow later renames of the package. `env` (default `prod`) and `shared` (default
  `/shared`) can be set too. The project id is not a secret.
- `push` sends only names declared in `env.ts`. It skips, with a warning, names that
  are not declared yet, `VITE_` names (public, they belong in the build) and empty
  values, so a credential the operator stores before the code uses it never blocks a
  deploy. Before it sets anything it checks every value against `env.ts` and stops on a
  link to a missing shared secret.
- `push` runs `void secret put` once per value, with the value on stdin. Void writes it
  to a temporary file (mode 0600, deleted at once) to hand it to the Cloudflare CLI.
  Each put creates and deploys a new Worker version, running the code already live, so
  a push of ten values makes ten versions on every deploy. This is slow but harmless;
  it is needed until `void secret sync` works (trap 9.37), and it is why
  `void.config.ts` sets `routes: []` (trap 9.22).
- **Push never replaces a value it did not set.** Infisical holds a record,
  `PANCAKES_WORKER_STATE` in `prod:/<app>`, of the Worker the folder belongs to and the
  names push has set or the operator adopted. A name already on the Worker and not in
  that record stops the push before anything is sent. `gen` and `link` also refuse a
  name the Worker already has, since its value must come from a backup. If a second
  Worker tries to use the folder, `push` and `gen` stop: give that app its own `path`.
- `gen` never replaces an existing value, so an encryption key is made once. Infisical
  keeps old versions of every secret.
- `link` stores an Infisical reference (`${prod.shared.NAME}`), so the shared value
  lives in one place and reaches each app on its next deploy.

Adding a production value is one change: declare it in `env.ts`, run `secrets gen`,
then `pnpm run deploy`. No TODO for the operator.

**Moving an existing project to this flow (onboarding)**

A project that already has secrets set on its Worker by hand (`void secret put`) keeps
them. Nothing is replaced until the operator says the value in Infisical is the right
one. The agent:

1. Brings in the template files. A project that already uses Pancakes runs
   `pancakes update`, which merges the new `package.json` lines; check that `path` is
   right and unique. Otherwise `pancakes adopt fullstack-cloudflare`, which keeps the
   project's own `package.json`, so add by hand: the `"secrets"` block with a unique
   `path`, the `secrets` script, and
   `"deploy": "node scripts/secrets.mjs push && void deploy"`. Declare in `env.ts` every
   secret the code reads.
2. Runs `pnpm run secrets status`. Each name the Worker has but Infisical lacks shows
   as "NOT BACKED UP".
3. Asks the operator, in one message listing those names, to copy each value from their
   backup into Infisical `prod:/<app>/NAME`. Do not run `gen` for them: a new value for
   an encryption key makes stored data unreadable. Back up `BETTER_AUTH_SECRET` the same
   way (see "Better Auth's secret" below). Unless `env.ts` declares it, push skips it
   and Infisical is only its backup, which is enough.
4. When the operator confirms which values are in, runs
   `pnpm run secrets adopt NAME...` for exactly those names, then `pnpm run deploy`.
   Push sets the same values again, so nothing changes on the Worker. Only adopt on the
   operator's word: adopting a wrong value replaces the live one.

Names on the Worker that are never brought into Infisical stay as they are; push leaves
them alone.

**Better Auth's secret.** With auth on (module 8.1), the first `void deploy` makes
`BETTER_AUTH_SECRET` on the Worker if it is missing, and nothing backs it up. Losing or
changing it signs every user out. With Better Auth's `jwt()` plugin (used by the MCP
OAuth provider, module 8.2) it is also the key that encrypts the stored signing keys:
token signing then fails with "Failed to decrypt private key" until the `jwks` table is
cleared, and every connected MCP client has to authorise again (better-auth 1.7.29,
`plugins/jwt/sign.mjs`). For a new project with auth, make it before the first deploy so
Infisical holds it: `secrets gen BETTER_AUTH_SECRET`, declare it in `env.ts`, and give
it a dev value in `env/.env.schema`; push then sets it and Void keeps it. (VERIFY: not
yet tried on a new project.) For a project whose Void-made value has no backup, the
choice is to live with that, or replace it once with a backed-up value at the cost
above.

**Deploying without Infisical.** Someone deploying their own copy of an open source
project has no access to the maintainer's Infisical. Without `INFISICAL_CLIENT_ID` and
`INFISICAL_CLIENT_SECRET`, `push` prints a warning and does nothing, so
`pnpm run deploy` goes straight to `void deploy`. They set each value once with
`void secret put NAME` (it reads the value from a prompt or stdin; generate keys with
`openssl rand -hex 32`). `void deploy` still refuses while a required `env.ts` value is
missing on the Worker. If only one of the two variables is set, push stops instead,
because that is a broken setup rather than a choice.

**Rotation (future work).** Not built yet. Keys stay as made. The script has no
`rotate` or `delete` command, and `gen` refuses to replace a value, so rotating means
editing Infisical by hand and then `pnpm run deploy`. A shared token reaches each linked
app only when that app deploys, and nothing yet lists which apps link it. An encryption
key cannot simply be replaced: data encrypted with the old key becomes unreadable, so it
needs a re-encryption step first.

**Development: varlock**

- `pnpm add -D varlock`.
- The schema lives at `env/.env.schema`, not the repo root. Void 1.12.2 refuses to start
  with a root `.env.schema` ("void/env supports one local file: .env").
- `package.json`:
  ```json
  "scripts": {
    "dev": "varlock run -- vp dev",
    "env": "varlock load --format env > .env"
  },
  "varlock": { "loadPath": "./env/" }
  ```
- No `.env` file: `varlock run` hands the values to `vp dev` as environment variables,
  which reach the dev Worker (trap 9.21). When the output is piped or redirected, as in
  an agent's tool call, it masks any secret the dev server prints; in an interactive
  terminal output is shown as is. Restart `pnpm run dev` after changing the schema.
  Checked 2026-12-03 at Void 1.12.2: dev, `void prepare`, test and build work with no
  `.env`. Wrap other commands that need the values the same way:
  `varlock run -- void env check`, `varlock run -- node scripts/x.ts`. `pnpm run env`
  still writes a `.env` for a tool that only reads the file; it is untracked and
  regenerated, never hand-edited.
- `.gitignore` needs `!.env.schema` after `.env.*`, or the schema is silently ignored
  (section 5 template has it).
- **Optional leak guard (not installed by the template).** `pnpm exec varlock scan
  --install-hook` adds a git pre-commit hook running `varlock scan`, which refuses a
  commit that contains any resolved `@sensitive` value and names the file and key,
  showing two characters. It knows only the values in the schema; production values
  never reach the project folder. It writes to the hooks of the repo at the git root
  and appends to an existing pre-commit hook. Worth adding when the schema reads real
  outside keys from Infisical.

Minimal schema:

```env
# @defaultSensitive=true @defaultRequired=true
# ---

# Signs session cookies in dev. Stable per machine, encrypted in ~/.config/varlock/cache.
COOL_APP_SECRET_KEY=cache(randomHex(32, bytes=true))

# @sensitive=false
APP_OWNER_EMAIL=owner@example.test
```

`cache(...)` keys the stored value by the schema's absolute path and the expression, so
the value survives reruns but differs per machine and per checkout. Changing the
expression makes a new value. It is a dev convenience, not a backup.

**Reading Infisical values in development**

Add this block only when the project reads a dev value from Infisical. Contributors
without Infisical credentials put their own values for those items in
`env/.env.local`; without them, varlock stops with "Infisical authentication is
required". Checked 2026-12-03 with both kinds of user.

```env
# @plugin(@varlock/infisical-plugin)
# @initInfisical(projectId="<infisical project id>", environment=dev, secretPath="/<app>", clientId=$INFISICAL_CLIENT_ID, clientSecret=$INFISICAL_CLIENT_SECRET)
# @initInfisical(id=shared, projectId="<infisical project id>", environment=dev, secretPath="/shared", clientId=$INFISICAL_CLIENT_ID, clientSecret=$INFISICAL_CLIENT_SECRET)
# ---
# @type=infisicalClientId @internal @required=false
INFISICAL_CLIENT_ID=
# @type=infisicalClientSecret @sensitive @internal @required=false
INFISICAL_CLIENT_SECRET=

STRIPE_TEST_KEY=infisical()
PARTNER_APP_TOKEN=infisical(shared, PARTNER_APP_TOKEN)
```

- `pnpm add -D @varlock/infisical-plugin`.
- `projectId` must be quoted. Unquoted, the plugin fails with "Project ID and environment
  must be configured".
- `@required=false` on both credential items is what lets contributors in. Without it,
  `@defaultRequired=true` makes the empty credentials an error, even when every
  Infisical item has a value in `env/.env.local`.
- `infisical()` reads the key with the item's own name from the instance without an id.
  With one argument, `infisical(X)` reads the key named X; it is not an instance id, so
  `infisical(shared)` looks for a key called "shared". With two, a static first argument
  is the instance id: `infisical(shared, NAME)`. `infisical("NAME", "/path")` therefore
  fails in 2.1.3; use a named instance per folder, as above.
- `@setValuesBulk(infisicalBulk())` fills only keys already declared in the schema. It
  does not add new ones.
- `@internal` keeps the Infisical credentials out of `.env` and out of `varlock run`.

**Per machine, once (operator)**

1. In Infisical (project KIFF, environments dev and prod), create a machine identity with
   Universal Auth and a custom role that can read, create and edit secrets and folders
   in dev and prod, but **not delete** them. Infisical is the only copy of each key the
   agents make (Worker secrets cannot be read back), and one folder delete removes
   every secret in it.
2. Set user environment variables `INFISICAL_CLIENT_ID`, `INFISICAL_CLIENT_SECRET` and
   `VARLOCK_TELEMETRY_DISABLED=1`. `scripts/secrets.mjs` also reads them from the
   Windows registry, so an already running terminal works; varlock needs a restart.
   Any program run as this user can read them, so they reach every KIFF secret.
3. Sign in to Cloudflare for the project: `npx void connect --platform cloudflare`.
4. Optional: the Infisical CLI (`winget install infisical.infisical`) for looking around.
   The script does not need it.

**Gotchas**

- `randomHex(n)` counts **characters**, not bytes: `randomHex(32)` is 16 bytes (128 bits).
  Use `randomHex(32, bytes=true)` (32 bytes, 64 hex characters) for keys, and always for
  an AES-256 key. (varlock 1.25.0, source read 2026-12-03.)
- `varlock load --agent` hides values but shows the first two characters of each secret
  (`2t▒▒▒▒▒`), and that output lands in tool results. Harmless for long random keys;
  avoid it for short passwords.
- A shell environment variable fills an empty schema item. A required item with no value
  fails with "Invalid env vars"; `varlock load --agent` shows which, redacted.
- `void secret sync` is broken on Cloudflare at Void 1.12.2 and 1.13.0 (trap 9.37);
  the script uses `void secret put`.
- The script runs Void's CLI with Node directly, not through `pnpm exec`: pnpm can start
  an install before running a command, and on Windows `pnpm exec` needs a shell.
- Do not use `varlock-wrangler`: Void owns deploys. Cloudflare Secrets Store is not
  adopted (account-wide, beta, values cannot be read back, no Void support).
- Telemetry: `VARLOCK_TELEMETRY_DISABLED=1` or `varlock telemetry disable`.

## 9. Known traps

1. **Worker fetching its own URL returns 404.** Cloudflare routes a Worker's fetch to its
   own workers.dev hostname to a non-existent origin. Add
   `compatibility_flags: ["global_fetch_strictly_public"]` in `void.config.ts`.
2. **CRLF on Windows breaks `vp check`.** Git for Windows defaults to
   `core.autocrlf=true`. The `.gitattributes` and `.editorconfig` in section 5 fix it.
3. **`void db generate` loads `auth.ts` with Node**, so local imports need explicit `.ts`
   extensions and `allowImportingTsExtensions`.
4. **`vp check` does not type-check `.svelte` files.** Keep logic in `.ts` files so it is
   checked. `svelte-check` 4.7.9 can now check them with TypeScript 7 through `--tsgo`,
   but it needs TypeScript 6 installed as `typescript` and TypeScript 7 under an alias:
   `pnpm add -D svelte-check typescript@~6 "@typescript/native@npm:typescript@^7"`,
   then `svelte-check --tsgo`. Tried on 2026-12-02: it found a planted type error in a
   `.svelte` file, and `vp check`, `vp test` and `vp build` still passed (Vite+ checks with
   its own bundled tsrs). Not adopted yet: it adds two dev dependencies and puts
   TypeScript 6 under the `typescript` name. Without `typescript@6` it crashes with
   "Cannot read properties of undefined (reading 'newLine')".
5. **Node version.** Void 1.12 needs Node `^24.22.0 || >=26.12.0`; `void prepare` exits on
   Node 25. Use Node 26 LTS (or 24 LTS) locally and in CI. On Windows, an old system
   Node can still win on `PATH` in shells that do not load nvm; check `node -v`.
6. **Undocumented internals can change on any Void upgrade.** Recheck every one on each
   upgrade (for example `VOID_INSPECTOR_PORT`, trap 9.18, still present at 1.12.2). The
   old `__voidAuth` read is replaced by the public `getAuth(c)` (8.1).
7. **Deploy problems:** read `void project logs` before guessing. It is a live tail
   only, so store anything needed later (job errors, command stderr) in D1 or R2.
8. **Sandbox shim version drift.** A custom sandbox image must copy the `sandbox-shim`
   that matches Void's Sandbox SDK. A Void upgrade can bump that version (1.0.2 at Void
   1.4.0, 1.0.3 at 1.12.2). Compare the project Dockerfile with
   `node_modules/void/sandbox.Dockerfile` on every upgrade.
9. **Void queues have no dead-letter queue.** Cloudflare deletes messages that run out
   of retries. Keep job state in D1 and sweep stuck jobs with a cron, or add a
   dead-letter queue under `cloudflare` in `void.config.ts`.
10. **D1 free tier limits are hard limits** (since 2026-09-01). Over 100,000 row writes
    or 5 million row reads in a day, queries fail until midnight UTC instead of being
    billed. Budget writes on Free, or use Workers Paid.
11. **Void room per-connection state is `serializeAttachment()`.** `ctx.connection.setState()`
    survives hibernation, is lost when the socket closes, and is limited to 16 KB.
    Source: `node_modules/void/dist/runtime/ws-server.mjs` (Void 1.4.0).
12. **Interactive `void` prompts.** `void deploy` and `void secret` ask yes/no questions
    in a terminal, which an agent tool call cannot answer. Without a terminal (stdin not a
    TTY) they read stdin or fail instead of hanging: `void secret put NAME` reads the
    value from stdin, `void secret sync <file>` needs `--yes`, and `void deploy` of a
    project already set up with `void connect --platform cloudflare` asks nothing. On
    2026-12-03 an agent ran `scripts/secrets.mjs push` before a Worker existed, then the
    first `void deploy`, and both worked (Void 1.12.2). `push` now lists the Worker's
    secrets first and reads Cloudflare error 10007 as "no Worker yet"; VERIFY that on
    the next first deploy (the message format was not seen). Older Void versions could leave an
    empty placeholder Worker after an interrupted sync, so the first deploy failed with
    "Could not verify existing Cloudflare Worker"; fix that by deleting the Worker
    (`wrangler delete --name <worker>`) and running `pnpm run deploy` again.
13. **Void infers bindings only from scanned folders.** Native apps scan `routes/`,
    `middleware/`, `queues/`, `pages/`, `crons/`, `email/` and `src/`, not `server/`
    (still true at 1.12.2). A `void/ai` import that only lives in `server/` gives "ai:
    Not available" at runtime. Fix: name the binding in `void.config.ts` with
    `inference: { bindings: { ai: true } }`. `.svelte` files are not scanned either.
    Related: a second `pnpm run dev` moves to port 5174 when an old dev server still
    holds 5173, so check the port before sending test requests (see 9.18).
14. **`void project logs` and `wrangler tail` need the account when the login sees more
    than one.** `void project logs` is a live tail only (`--range` is ignored for direct
    Cloudflare deploys), and with two accounts it can stream nothing without an error.
    `wrangler tail` fails with "More than one account available". Fix:
    `CLOUDFLARE_ACCOUNT_ID=<id> npx wrangler tail <worker> --format pretty`, which shows
    cron runs with their `console.log` lines.
15. **pnpm blocks dependency build scripts.** Install scripts of dependencies do not run
    unless listed under `allowBuilds` in `pnpm-workspace.yaml` (pnpm 12). Void needs
    `esbuild`, `sharp` and `workerd` allowed and `better-sqlite3` set to `false`. The
    workspaces' own `postinstall` (`void prepare`) always runs. pnpm 12 also reports
    "Agent skills awaiting approval: void"; that is optional and unrelated to builds.
16. **pnpm's strict `node_modules`.** A package can only import what it declares. A tool
    that relies on undeclared (hoisted) packages fails under pnpm and works under npm.
    Fix it by declaring the dependency, not by turning on hoisting. Void 1.4.0 and
    Vite+ 1.4.0 had no such problems.
17. **`pnpm deploy` is a pnpm command, not your script.** It copies a workspace package
    somewhere else. Run the app's script with `pnpm run deploy` (or `void deploy` inside
    the app folder).
18. **Two Void dev servers fight over ports.** Both default to dev port 5173 and Worker
    inspector port 9229, then race for 9230, and one crashes with `EADDRINUSE`. Give
    each app a fixed `server.port` with `strictPort: true`, and set
    `process.env.VOID_INSPECTOR_PORT ??= "<port>"` at the top of its `vite.config.ts`.
    That variable is undocumented but still works at Void 1.12.2 (checked 2026-12-02),
    so recheck on upgrades. Port
    5173 is also a common default for other tools (for example a WSL relay), so pick
    other ports.
19. **A failed Void page action answers 200, not 4xx.** A `ValidationError` re-renders the
    page with status 200 and puts the field errors in the `__VOID_PAGE_DATA__` JSON
    (`errors`), even for a JSON request. Smoke scripts must read the errors, not the
    status (Void 1.4.0). Void 1.10.0 stopped Pages from replacing statuses set by loaders
    and middleware with 200; VERIFY whether a failed action still answers 200.
20. **Better Auth invitations need a verified email.** `listUserInvitations` refuses any
    session whose `emailVerified` is false (`EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION`),
    with no option to turn it off (Better Auth 1.7.18). Without email sending, nothing
    marks users verified unless the server does it (Bouncer DECISIONS, 2026-11-08).
21. **Void dev reads one root `.env`, and shell variables override it.** Other dotenv
    files (`.env.local`, `.env.example`, `.dev.vars*`) are not supported. At Void 1.4.0,
    shell variables never reached the dev Worker. At Void 1.12.2 they do and win over
    `.env` (checked 2026-12-02 with `PROBE_VALUE=x vp dev`). A stale variable exported in
    your shell can therefore hide the value in `.env`. The template's `pnpm run dev`
    relies on this: `varlock run` sets every schema value as a variable, so a leftover
    `.env` cannot hide a schema change (module 8.8).
22. **State the Worker traffic settings in `void.config.ts`.** Set `workers_dev`,
    `preview_urls` and `routes` under `cloudflare:`. Without them:
    - a first deploy can leave the workers.dev URL off, so every request gets Cloudflare
      error 1042 while the deploy still reports success (Void 1.6.2, Hoard);
    - each `void secret put` creates a live Worker version without Void's metadata, and
      the next deploy stops with "dashboard-managed routes or visibility" before
      uploading (Void 1.4.0, Bouncer). Still true at Void 1.12.2 with `workers_dev` and
      `preview_urls` set but `routes` left out: write `routes: []` even when empty
      (checked 2026-12-03; the template does).
23. **Check CI changes from a fresh clone.** Ignored folders such as `.void/` hide
    problems that only show up on a clean checkout (Bouncer `docs/ISSUES.md`). Before
    pushing a change to install or build, clone the repo to a temporary folder and run
    `pnpm install --frozen-lockfile`, `pnpm check` and `pnpm build`. Void
    1.6.1 fixed `void prepare` on fresh clones, so CI no longer needs a placeholder
    `.void/tsconfig.json`.
24. **Do not `source` a `.env` file in bash.** Void's dotenv reader takes values
    literally, but bash expands `$` in them (`$$` becomes the shell's process id), so a
    script given those values sends a different password or token than the server reads.
    In Node, use `process.loadEnvFile(".env")`.
25. **Void `withValidator` reads JSON only.** A native HTML form post
    (`application/x-www-form-urlencoded`) gets `400 Invalid JSON body`. Read such forms
    with `c.req.parseBody()` and validate them with zod yourself. Native forms are needed
    when the last redirect goes to another origin, because Void's client uses `fetch`,
    which cannot follow it (Void 1.4.0). Void 1.7.0 "fixed body validation for multipart
    and URL-encoded forms", so this may be gone; VERIFY before relying on either way.
26. **Node's `fetch` always sends `Sec-Fetch-Mode: cors`**, and overrides a value set by
    the script. Better Auth's OAuth provider then answers redirects with
    `{ redirect, url }` JSON instead of a 302. Smoke scripts must accept both; browsers
    navigating get the 302.
27. **Upgrading Void across several minors leaves stale transitive pins.** The old
    lockfile can pin versions (better-call, vitest) that conflict with the new peers.
    Regenerate the lockfile from scratch and record it in `docs/DECISIONS.md`
    (Postarella, 1.4.0 to 1.12.2).
28. **drizzle-kit brings an old esbuild.** Through `@esbuild-kit/esm-loader` it still
    installs esbuild `0.18.20` at Void 1.12.2, which `audit` flags. Override it (section 5)
    and drop the override once drizzle-kit stops depending on `@esbuild-kit`. Check at
    each Void upgrade.
29. **`getOAuthState()` can return null inside Better Auth database hooks** under Void's
    dev server, even on the OAuth callback (Better Auth 1.7.29, Bouncer 2026-12-01). The
    likely cause is a second copy of Better Auth's request-state module. Do not depend on
    `additionalData` reaching `databaseHooks`; carry the value in a short-lived HttpOnly
    cookie instead. Bouncer saw this on Void 1.4.0; Void 1.6.2 "fixed Better Auth OAuth
    state not being shared correctly in local development", so VERIFY on 1.12.2.
30. **Void's generated schema cannot state every index on a Better Auth table** (for
    example a two-column unique index on `account (providerId, accountId)`). Write that
    migration by hand. `void db generate` afterwards reports no changes, so it neither
    repeats nor drops the index (Bouncer 2026-12-01). Void 1.11.0 fixed generated schemas
    dropping indexes that Better Auth plugins declare; an index you add yourself still
    needs the hand-written migration. A project that upgrades past 1.11 may never have
    generated a plugin's index: the first deploy then stops with "Schema drift
    detected" (Postarella, the OAuth provider's unique index on `oauthClientResource
    (clientId, resourceId)`). Run `void db generate` after the upgrade and commit the
    migration before deploying.
31. **Void cannot deploy an Artifacts binding to a Worker with secrets.** `vp dev` works,
    but deploy stops with "Cloudflare binding ARTIFACTS cannot be uploaded with pinned
    secrets" (Void 1.6.2, Hoard). Use the Artifacts REST API instead. Still true at Void
    1.12.2: its pinned-secrets uploader (`bindingsFromOutput` in `dist/deploy-*.mjs`) has
    no `artifacts` case (code read 2026-12-02, not a live deploy). Recheck on upgrades.
32. **Long project paths on Windows break `vp check` under pnpm.** Vite+ 1.8.0 runs
    type-aware lint through a `tsrs-lint.cmd` shim deep inside `node_modules/.pnpm`.
    When the full path passes Windows' 260-character limit, lint stops with "The system
    cannot find the path specified" and "Linting failed before analysis started". pnpm's
    store adds about 150 characters, so keep the project folder path under about 100
    characters (`X:\X\KIFF\<project>` is fine). npm installs have shorter paths and did
    not fail in the same folder. Found 2026-12-02.
33. **Void pins hono exactly, so hono security fixes lag.** Void 1.12.2 requires
    `>=4.13.19 <4.13.20`. hono 4.13.21 to 4.13.23 (2026-11-23 to 11-26) carry JWT, client
    and router hardening plus three security fixes. The three fixes affect TrieRouter
    with arbitrary method names (HTTP/2 on Node or `hono/method-override`), `except()`
    in `hono/combine` with constrained parameters, and Bun behind a proxy; none matches
    this stack's defaults. Take the new hono when Void releases it, and do not override
    Void's range. Recheck it on every Void upgrade. Do not list hono in `package.json`
    unless code imports it: a caret range then installs a second, newer copy beside
    Void's (seen on 2026-12-02: 4.13.23 next to 4.13.19). If code must import it, use
    the same range as Void and record it as a hold.
    Void 1.13.0 widened its range to `^4.13.19`, so from 1.13 a fresh lockfile gets the
    current 4.13 hono and the hold above is lifted (Hoard, 2026-12-03).
34. **Vite+ 1.7.0 and later can report new errors.** Type checks moved from
    `oxlint-tsgolint` to tsrs (TypeScript `7.1.0-beta`), and 1.8.0 reports global and
    declaration diagnostics. After a Vite+ upgrade run
    `vp check --fix --continue-on-error`. With pnpm `trustPolicy: no-downgrade`, add the
    bundled `tsrs` version to `trustPolicyExclude` (`vp migrate` does this). Without a
    global `vp`, Vite+ 1.8.0 uses the pnpm on `PATH` instead of downloading one.
35. **A compatibility date newer than workerd knows stops `vp dev`.** workerd releases
    trail the calendar: on 2026-12-02 the installed workerd supported dates up to
    2026-11-30, and a Worker dated 2026-12-02 failed with "This Worker requires
    compatibility date ..., but the newest date supported by this server binary is ...".
    Set `compatibility_date` a week or two in the past; `pancakes new` uses two weeks.
36. **`pnpm add` does not run the project's own `postinstall`.** A folder set up only with
    `pnpm add` has no `.void/` yet, and `vp check` fails with "Invalid tsconfig ...
    `.void/routes.d.ts` not found". Run `pnpm run postinstall` (`void prepare`) or
    `pnpm install` once. `pancakes new` does this in its setup steps. pnpm 12 also reports
    "Agent skills awaiting approval: varlock, void": both packages ship their own agent
    skills, which `pnpm approve` installs.
37. **`void secret sync` fails on Cloudflare.** Void 1.12.2 and 1.13.0 run
    `cf workers secrets bulk`, but the `cf` CLI they bundle (1.0.0-rc.5 and rc.7) names
    that command `bulk-edit`, so sync stops with "Unknown command: bulk". Use
    `void secret put NAME` with the value on stdin, one per secret, as
    `scripts/secrets.mjs push` does. Recheck on each Void upgrade (found 2026-12-03).
38. **`void deploy` applies pending D1 migrations without asking.** Without a terminal,
    as in an agent's `pnpm run deploy`, it saves a D1 restore point, applies every
    pending migration to production ("Using fallback value in non-interactive context:
    yes") and prints the undo command, `void db restore --bookmark=<id>`, which
    discards every write made after the restore point. A Worker rollback does not undo a migration.
    Review and commit each migration before deploying, and keep the printed command
    with the deploy notes (Void 1.12.2, Postarella 2026-12-03).
39. **Void 1.13.1 stops `vp dev` when a required `env.ts` value comes from `.env` or the
    shell** ("Worker var NAME conflicts with a Cloudflare binding of the same name").
    `check`, tests and `build` still pass (Hoard, 2026-12-05). The Void 1.14.0 release
    notes list the fix, so use 1.14.0 or later, and start `vp dev` once after a Void
    upgrade.
40. **pnpm holds back very new releases, and `pnpm add pkg@<range>` skips that
    silently.** On the day of a release, `pnpm update --latest` can offer only the
    previous version (pnpm 12.26.0's default minimum release age). `pnpm add` with a
    version installs it anyway and writes `minimumReleaseAgeExclude` entries into
    `pnpm-workspace.yaml` without a message. Check that file after such an add (Hoard,
    2026-12-03).
