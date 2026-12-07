# Plan: MCP access for agents

Status (2026-12-06): plan only. Nothing is built. The operator answers the questions at
the end before any milestone starts.

Goal: let coding agents manage hoard repos (create, list, tokens, forks) through MCP,
without ever seeing `ADMIN_TOKEN` or `GC_TOKEN`, and without being able to lose data by
default.

## 1. Options compared

|                              | (a) `/mcp` on the hoard Worker                                                                                                                                                        | (b) app on our Executor                                                                                                                                                                  | (c) both             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| New code in the Worker       | MCP SDK (`@modelcontextprotocol/server`, stack module 8.2), a new public route, an auth layer                                                                                         | one small read route (section 4, step M1), optionally a scoped agent credential (M2)                                                                                                     | sum of both          |
| How the agent authenticates  | Module 8.2 assumes Better Auth OAuth, which hoard does not have. The alternative is a static Bearer secret in each client config: one more shared secret, held by every agent machine | Executor OAuth per client, with a scoped connection per agent (allowed tools, read-only or specific tools), revocable under "Connected agents"                                           | both                 |
| Where hoard's secrets live   | in hoard (fine), but the client secret spreads to agent configs                                                                                                                       | in Executor, encrypted at rest (AES-256-GCM), entered through a browser connection link, never through chat. App code attaches it as `bearer(...)`, limited to the hoard host by `hosts` | both places          |
| Approvals for risky calls    | must be built in hoard                                                                                                                                                                | built in: `withApprovals(...)` per tool, plus the connection's approval mode (`browser` shows a prompt in the signed-in Executor UI)                                                     | both                 |
| Per-agent identity and audit | must be built                                                                                                                                                                         | Executor knows which connection made each call                                                                                                                                           | both                 |
| Attack surface on hoard      | a new internet-facing endpoint with its own auth and parser                                                                                                                           | unchanged: Executor calls the existing admin routes like `curl` does                                                                                                                     | largest              |
| Cost                         | Worker requests only, but OAuth adds D1 or KV state                                                                                                                                   | nothing new on Cloudflare; Executor already runs                                                                                                                                         | both                 |
| Fits AGENTS.md               | needs a new dependency and a design change (stop and ask)                                                                                                                             | hoard stays as it is; the app is a separate package                                                                                                                                      | needs both approvals |

### Recommendation: (b), an Executor app

It keeps the hoard Worker unchanged in shape (SPEC: simple, small trusted team), puts the
two shared secrets behind Executor's encrypted store and connection links, and gives
per-agent scoping and approvals that hoard would otherwise have to build. Option (a) only
becomes worth it if an agent client must reach hoard without Executor; record that as a
later decision, not part of this plan. Option (c) doubles the surface for no current
need.

One caveat to state plainly: whoever holds `ADMIN_TOKEN` can manage every repo. Putting
it in Executor makes Executor (and the app code) part of hoard's trust boundary, and the
Executor docs say app tools can return anything their code can read. Approval rules in
Executor are a second line, not the only one. Step M2 below moves the hard limits into
hoard itself so that a compromised or misconfigured Executor still cannot delete repos.

## 2. Tools

Names are plain (SPEC 1.1). "Default" means enabled in the scoped connection an agent
gets unless the operator widens it.

| Tool               | Route                                                                               | Kind                    | Default for agents                                      | Gate                             |
| ------------------ | ----------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------- | -------------------------------- |
| `list_repos`       | new `GET /admin/repos?namespace=` (M1), wraps Artifacts `GET /namespaces/:ns/repos` | read                    | on                                                      | none                             |
| `list_tokens`      | `GET /admin/repos/<ns>/<name>/tokens`                                               | read                    | on                                                      | none                             |
| `gc_status`        | `GET /gc/repos` (repos with R2 objects, orphan prefixes)                            | read                    | on                                                      | none                             |
| `gc_last_report`   | new read route for the last weekly report (M3)                                      | read                    | on                                                      | none                             |
| `create_repo`      | `POST /admin/repos`                                                                 | write                   | on                                                      | approval; TTL capped (see below) |
| `mint_token`       | `POST /admin/repos/<ns>/<name>/tokens`                                              | write                   | on                                                      | approval; TTL capped             |
| `revoke_token`     | `DELETE /admin/repos/<ns>/<name>/tokens/<id>`                                       | write                   | on                                                      | approval                         |
| `fork_repo`        | `POST /admin/repos/<ns>/<name>/fork`                                                | write, costs R2 storage | on                                                      | approval                         |
| `copy_from_parent` | `POST /admin/repos/<ns>/<name>/copy-from-parent`                                    | write, idempotent       | on                                                      | approval                         |
| `gc_restore`       | `POST /gc/repos/<ns>/<name>/restore`                                                | write, undoes a sweep   | off                                                     | approval in `browser` mode       |
| `delete_repo`      | `DELETE /admin/repos/<ns>/<name>`                                                   | destroys Git history    | off, and refused by hoard for the agent credential (M2) | operator only                    |
| `gc_sweep`         | `POST /gc/repos/<ns>/<name>/sweep`                                                  | moves files to trash    | not exposed                                             | operator only                    |

Notes:

- **GC report.** The existing `report` route needs the list of referenced oids from the
  mark step (a mirror clone plus `git lfs ls-files --all`). An agent cannot produce that
  over HTTP, and an empty list would report every old file as garbage. So the app does
  not wrap `report`; it reads the cron's last result instead (M3).
- **Repo tokens in chat.** `create_repo`, `fork_repo` and `mint_token` return a repo
  token (`art_v2_...`). That is not an admin secret: it opens one repo, expires, and can
  be revoked. An agent that creates a repo to push to it needs it. The app caps the TTL
  for agent calls (proposed default 1 day, maximum 7 days, against hoard's one year) and
  never logs it. Whether agents may mint `write` tokens for repos they did not create is
  a question below.
- **Namespaces.** `ADMIN_TOKEN` covers every namespace. The app's account can carry a
  plain field `namespaces` (set by the operator in the connection link) and refuse any
  other namespace before calling hoard. Different agents get different accounts. VERIFY
  that Executor lets a scoped connection pin one linked account, so an agent cannot pick
  another.
- **Approvals.** Every write tool gets `always()` approval in app code, as the
  executor-apps authoring guide does for mutations. Approval is only a real human step
  when the agent's connection uses `browser` (or a client that shows `native`
  elicitation). The default OAuth `/mcp` URL is `automatic`, which accepts approvals
  without a prompt. The operator's setup step must pick `browser` for agent connections.

## 3. Auth

- `ADMIN_TOKEN` and `GC_TOKEN` (or the scoped credential from M2) are entered once by
  the operator through an Executor connection link in a browser, never pasted into a
  chat or an agent config. They stay in Infisical `prod:/hoard` as the source of truth.
- Agents authenticate to Executor with OAuth through a scoped connection (one per agent
  or per team of agents), limited to this app and to the default tools above. Personal
  access tokens act as the operator with full rights and are refused on scoped URLs, so
  agents must not use them.
- Revoking an agent is done in Executor ("Connected agents") and needs no hoard secret
  rotation.
- Defence in depth (M2): a separate hoard secret, `AGENT_ADMIN_TOKEN`, accepted only by
  a fixed list of admin routes (no repo delete, no GC sweep), with TTL caps enforced by
  hoard. Executor then never holds `ADMIN_TOKEN` at all. This is a small, readable
  change to `server/services/admin-auth.ts`: one more constant-time comparison and a
  route allowlist. Its tradeoff: one more secret to rotate, and two names for "admin" in
  logs. Generated with `pnpm run secrets gen AGENT_ADMIN_TOKEN` (newsecret skill).
- Audit: hoard logs only a fingerprint of the credential, so it cannot tell agents
  apart. Executor's call history is the per-agent record. If hoard needs the name too,
  the app can send an `X-Hoard-Agent` header that hoard logs as a label only, never as
  authority.

## 4. Work, in PR-sized steps

| Step  | Repo                     | What                                                                                                                                                                                                                                                   | Deploy                             |
| ----- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| M1    | hoard                    | `GET /admin/repos?namespace=<ns>` lists repos (name, created, whether LFS has objects), paged with Artifacts' `cursor`. Service in `server/services/admin.ts`, unit tests with mocked `fetch`, README section                                          | yes, with go-ahead                 |
| M2    | hoard                    | `AGENT_ADMIN_TOKEN` with a route allowlist and TTL caps; `DECISIONS.md` entry; README security notes                                                                                                                                                   | yes, with go-ahead                 |
| M3    | hoard                    | the weekly cron writes a small JSON summary (per repo: candidates, bytes, errors, time) to R2 at a fixed key outside repo prefixes, and a read route returns it to the agent credential. Unit tests                                                    | yes, with go-ahead                 |
| M4    | app repo (see questions) | Executor app package: provider with `hosts: [hoard host]`, `bearer` credential, `namespaces` field, `health` check calling `list_repos`; read tools only. `scripts/check.sh` (typecheck and local Executor deploy) plus unit tests with mocked `fetch` | to a throwaway local Executor only |
| M5    | app repo                 | write tools with `always()` approvals and TTL caps; tests for the namespace filter, TTL cap and that no tool returns `ADMIN_TOKEN`                                                                                                                     | local Executor                     |
| M6    | ops                      | deploy the app to executor.troupe.nexus, operator fills the connection link, create one scoped `browser`-mode connection for a test agent, live run against `lfsx-test-` namespace and repos, record in `FINDINGS.md`, clean up                        | operator present                   |
| later | either                   | `gc_restore` and, if ever wanted, `delete_repo` behind `ADMIN_TOKEN` only; option (a) if a non-Executor client appears                                                                                                                                 | separate decision                  |

M1 to M3 are independent of Executor and useful on their own (the README's operators
gain a list route). M4 depends on M1, M5 on M2, M6 on all.

## 5. Testing

- Hoard routes (M1 to M3): unit tests in `pnpm run check` with mocked `fetch`, like the
  existing admin tests; one live check each against `lfsx-test-` repos after deploy.
- App (M4, M5): `scripts/check.sh <id>` from executor-apps (typecheck, tool count, deploy
  to a throwaway local Executor) and unit tests with mocked `fetch` for argument checks,
  the namespace filter and TTL caps. The executor-apps guide says not to call real APIs
  with credentials there, so tests point at `pnpm run dev` or mocks.
- End to end (M6): from an agent client on a scoped connection, create a `lfsx-test-`
  repo, push one LFS file with the returned token, mint and revoke a read token, fork,
  and check that `delete_repo` and `gc_sweep` are absent and that a direct call with the
  agent credential to `DELETE /admin/...` gets `401`. Confirm a write call waits for a
  browser approval.

## 6. Cost and attack surface

- Cloudflare cost: none new beyond Artifacts operations the agents cause (repo create,
  token mint, list: $0.15 per 1,000 after the free 10,000). Forks double R2 storage for
  shared LFS files, which is why `fork_repo` needs approval.
- Hoard attack surface: unchanged by (b) except the new routes in M1 and M3, both
  behind existing auth. M2 shrinks the blast radius of the credential Executor holds.
- New trust: Executor (self-hosted at executor.troupe.nexus) and the app code. A
  compromise there yields whatever credential it holds, which after M2 cannot delete
  repos or sweep.

## 7. Questions for the operator

1. Option (b) as recommended, or do you also want (a) for clients outside Executor?
2. Where should the app live: a package in this repo (adds the Executor `apps` SDK as a
   dev dependency here), our fork of executor-apps, or a new repo? Should it be listed
   in the public catalog (it should not, since hoard is private)?
3. M2: add `AGENT_ADMIN_TOKEN` so Executor never holds `ADMIN_TOKEN`, or accept
   `ADMIN_TOKEN` in Executor with app-side gates only?
4. Agent token limits: default and maximum TTL (proposed 1 day and 7 days), and may
   agents mint `write` tokens for any repo in their namespaces, or only `read`?
5. Which namespaces may agents touch, and one connection per agent or one shared?
6. Should agents ever get `gc_restore`? (`delete_repo` and `gc_sweep` stay operator only
   in this plan.)
7. Is the weekly GC summary in R2 (M3) wanted, or is `void project logs` enough?
8. Who approves writes in `browser` mode, and is a 15-minute approval window acceptable?

## Sources

- Executor app authoring: github.com/UsefulSoftwareCo/executor-apps (`AUTHORING.md`,
  `packages/resend/index.ts`), read 2026-12-06.
- Executor docs: executor.sh/docs (`/mcp`, `/mcp/scoped-connections`,
  `/mcp/approval-modes`, `/security/credentials`, `/api-keys`), read 2026-12-06. Pages on
  approvals in general and code mode were not read; VERIFY before M5.
- Stack module 8.2 (remote MCP) and 8.7 (Bouncer) in `docs/TECH_STACK.md`.
- Artifacts list repos route: `docs/FINDINGS.md` (Artifacts REST API page).
