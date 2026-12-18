# Plan: MCP access for agents

Status (2026-12-06): approved by the operator, with section 8 answered. M1 to M5 are done
and deployed (2026-12-06); the M5 run passed 64 of 64 against production. M6 is
deployed (2026-12-06). M7 is built (not deployed), on its own route
`/mcp/<namespace>/<repo>` (DECISIONS M7).

Goal: let coding agents manage hoard repos (list, create, tokens, forks) through MCP,
without ever seeing `ADMIN_TOKEN` or `GC_TOKEN`, and without being able to lose data.

## 1. Decisions so far

- **2026-12-06: hoard gets its own MCP route on the Worker (option a).** Developers using
  hoard may not have Executor, so the Executor app (option b) is dropped. Executor
  approvals, encrypted connection links and scoped connections are therefore not
  available; sections 3 and 4 say what replaces them.
- **2026-12-06: keep a separate `AGENT_ADMIN_TOKEN`.** Agents never hold `ADMIN_TOKEN`
  or `GC_TOKEN`.

Both go into `docs/DECISIONS.md` when step M2 starts.

## 2. Transport and SDK

- **Streamable HTTP, stateless,** at `POST /mcp` (a Void route file, `routes/mcp.ts`,
  `guide/server-routing.md`). JSON responses only, no server-sent events, no session
  ids. `GET` and `DELETE` on `/mcp` answer `405`, which the MCP spec allows for a server
  that offers no stream.
- **SDK: the official `@modelcontextprotocol/server` with `createMcpHandler`** (default
  `legacy: "stateless"`), as in stack module 8.2. The stack tried 2.3.1; 2.4.0 is out
  but untried. Take the latest version `pnpm update --latest` allows and record any
  upgrade-note issue (module 8.2 lists three). The SDK already depends on `zod` 4
  (postarella's lockfile: server 2.3.1 brings zod 4.6.7), and tool input schemas are
  written with it, so hoard lists `zod` directly as postarella does.
- **Not the Cloudflare Agents SDK** (`McpAgent`): it keeps a session in a Durable
  Object per client. hoard's tools hold no state between calls, and module 8.2 says no
  Durable Objects for MCP.
- **Not a hand-written JSON-RPC handler.** It would avoid two dependencies, but
  `initialize`, protocol version negotiation, `tools/list`, error codes and schema
  output are spec work that the SDK already does. Flagged as a tradeoff: simpler
  dependencies against simpler code. The plan picks the SDK.
- **Tools call `server/services/` directly,** like the admin routes do (TECH_STACK
  principle 6). The MCP route is one more entry point, not a client of hoard's own HTTP
  API.
- **New dependencies** (the SDK and `zod`): approved by the operator (question 1).

### 2.1 What postarella already learned, and what hoard reuses

Postarella (KIFFCollective/Postarella) runs a remote MCP server on Void and Cloudflare
today and has been connected from Claude Code. Read 2026-12-06 at commit `1ff5102`:
`routes/mcp.ts`, `server/mcp-server.ts`, `docs/DECISIONS.md`, `docs/STACK_NOTES.md`,
`docs/TODO.md`, `scripts/smoke-mcp-oauth.ts`.

Reused as is:

- **Stateless `createMcpHandler` with `legacy: "stateless"`** (postarella DECISIONS
  2026-10-23), not the docs' `"reject"`, so clients still on the 2025 protocol connect.
  One fresh `McpServer` per request, built by a factory function.
- **`POST` handled, `GET` answers `405` with `Allow: POST`,** both as Void
  `defineHandler` exports in `routes/mcp.ts`.
- **Thin tools:** check the input with a zod schema, call a service, return
  `JSON.stringify` of the result as text. A readable error class becomes a tool error
  (`isError: true`) the agent can explain; anything else is a server error. Results never
  hold credentials or other services' raw answers (postarella `server/mcp-server.ts`).
- **Unit tests without the Void plugins** (postarella DECISIONS 2026-10-23: loading
  `voidPlugin()` under Vitest starts a second dev server). hoard's tests already work
  this way.
- **A manual end-to-end script that is never in CI,** speaking plain JSON-RPC over
  `fetch` with `accept: application/json, text/event-stream` and an
  `mcp-protocol-version` header, printing pass or fail per step and never a token
  (postarella `scripts/smoke-mcp-oauth.ts`). hoard's M5 script copies the shape without
  the OAuth steps.

Where hoard differs, and why:

- **No OAuth, no Better Auth, no `@better-auth/mcp`.** Postarella's OAuth path needed
  D1 tables, the `jwt()` plugin, open client registration, a
  `routes/.well-known/[...path].ts` pass-through, an undocumented Void internal
  (`__voidAuth`) to reach the auth instance, and the `global_fetch_strictly_public`
  flag because `requireMcpAuth` fetched the Worker's own JWKS over HTTP and got `404`
  on workers.dev (DECISIONS 2026-11-01). It also ties every client's login to the auth
  secret: rotating it makes all clients authorise again. hoard has no users and no
  database, so a Bearer secret is far smaller. None of those Void traps apply.
- **No protected resource metadata or `WWW-Authenticate` resource pointer.** That is
  how OAuth clients discover a login; with a static header there is nothing to
  discover. The resource URL derived from the request origin and the "https
  placeholder for in-process `fetch`" fix (postarella STACK_NOTES 2026-12-03:
  `http://worker.local`) are therefore not needed. hoard's cron never calls `/mcp`.
- **Rate limiting:** postarella relies on Better Auth's limiter with counts in D1. hoard
  has neither, so it uses the caps in section 4.1 (question 6, settled: caps only).
- **Tool annotations and an `Origin` check:** postarella sets neither. hoard adds both
  because agents get write tools that cost money and there is no consent screen.
- **Unit tests of the route itself:** postarella tests its services but has no test that
  calls `/mcp`. hoard adds them (section 6), because the tool list and the auth
  refusals are the security boundary.

Open points postarella leaves: only the 2025 protocol (`2025-11-25`) was tested locally,
and the 2026-07-28 revision was first exercised by real Claude (postarella TODO). hoard's
M5 run tests both against its own route.

## 3. Authentication

- **`/mcp` accepts only `AGENT_ADMIN_TOKEN`,** sent as `Authorization: Bearer <token>`,
  compared in constant time with the existing `constantTimeEqual`, and refused when
  shorter than 32 characters. `/mcp` does not accept `ADMIN_TOKEN`, `GC_TOKEN` or repo
  tokens, and `AGENT_ADMIN_TOKEN` opens no `/admin/` or `/gc/` route. Each credential
  keeps exactly one door, as today.
- **The token lives in the client's config, read from an environment variable,** never
  in a chat. For example, Claude Code:
  `claude mcp add --transport http hoard https://<host>/mcp --header "Authorization: Bearer ${HOARD_AGENT_TOKEN}"`
  with the value in the developer's shell or secret manager. VERIFY the exact syntax and
  environment expansion for each client the team uses (Claude Code, Cursor, VS Code,
  Codex) and document them in the README.
- **The operator hands the token out** the same way as `ADMIN_TOKEN` today: generated
  with `pnpm run secrets gen AGENT_ADMIN_TOKEN`, stored in Infisical `prod:/hoard`,
  reaching the Worker through `pnpm run deploy`. Rotation is `secrets gen` again plus a
  deploy, and cuts off every agent at once.
- **No OAuth.** Module 8.2's OAuth path needs Better Auth and a database, which hoard
  does not have. The cost: claude.ai and Claude Desktop custom connectors, which expect
  OAuth, cannot use hoard. CLI agents with header support can. OAuth waits for the
  Bouncer kit (question 9, settled).
- **Per-agent identity.** One shared token means hoard cannot tell agents apart. The
  route reads an optional `X-Hoard-Agent` header and writes it into the log line of
  every call, as a label only, never as authority. Per-developer identity may come later
  from the shared auth kit, not from named hoard tokens (question 5).
- **Repo tokens are not accepted on `/mcp` until M7.** Accepting them adds a second auth
  path, so it waits until the agent-token route is proven in M5. M7 then adds read-only
  metadata tools for repo-token holders (question 7, settled: yes).
- **Browser requests are refused.** A request with an `Origin` header gets `403`, as the
  MCP spec asks servers to check `Origin`. CLI clients send none; this stops a web page
  from using a token stored in a browser.

## 4. Tools and gates

Without Executor there is no human approval step on the server. MCP form elicitation
needs a stateful session, which this design does not have. So the gates are, in order of
strength:

1. **Not exposed, and not reachable with the agent token at all:** `delete_repo`,
   `gc_sweep` and `gc_restore`. They stay `curl` with `ADMIN_TOKEN` or `GC_TOKEN`.
2. **Hard limits enforced in a service,** `server/services/agent-policy.ts`, which every
   MCP tool calls before acting. A test checks that each write tool goes through it.
3. **Tool annotations** (`readOnlyHint`, `destructiveHint`, `idempotentHint`). Clients
   such as Claude Code use them to decide when to ask the developer before a call. This
   is a convenience, not a security boundary.
4. **An audit line per call** with the tool, namespace, repo, agent label, token fingerprint and
   result, read with `void project logs`. Never the token.

| Tool               | Service it calls        | Kind                                    | Annotations | Limits (section 4.1)                  |
| ------------------ | ----------------------- | --------------------------------------- | ----------- | ------------------------------------- |
| `list_repos`       | new list service (M1)   | read                                    | read-only   | allowed namespaces, page size 100     |
| `list_tokens`      | token list (existing)   | read                                    | read-only   | allowed namespaces                    |
| `gc_status`        | GC repo list (existing) | read                                    | read-only   | allowed namespaces only in the answer |
| `gc_last_report`   | weekly summary (M6)     | read                                    | read-only   | allowed namespaces only in the answer |
| `create_repo`      | create (existing)       | write                                   | none        | namespace, TTL cap, daily create cap  |
| `mint_token`       | mint (existing)         | write                                   | none        | namespace, TTL cap, active token cap  |
| `revoke_token`     | revoke (existing)       | write, recoverable by minting a new one | destructive | namespace                             |
| `fork_repo`        | fork (existing)         | write, costs R2 storage and Class A ops | none        | namespace, TTL cap, daily create cap  |
| `copy_from_parent` | copy (existing)         | write, idempotent                       | idempotent  | namespace                             |

### 4.1 Limits

- **Namespaces:** a plain Worker variable `AGENT_NAMESPACES` (comma separated). A
  namespace not listed is refused before any Artifacts call. Empty means none, so a
  missing setting fails closed.
- **Token lifetime:** tokens returned by `create_repo`, `fork_repo` and `mint_token`
  default to 1 day and are capped at 7 days (hoard allows a year).
- **Daily create cap:** before `create_repo` or `fork_repo`, the policy lists the
  namespace's repos (Artifacts returns a creation time) and refuses if 10 or more were
  created in the last 24 hours. This uses Artifacts as the counter, so it needs no new
  storage. Tradeoff: it counts repos made by anyone, and two calls racing can both pass,
  so it is a brake, not an exact quota.
- **Active token cap:** `mint_token` refuses if the repo already has 5 or more active
  tokens (one token list call).
- **Repo tokens in answers:** `create_repo`, `fork_repo` and `mint_token` return a repo
  token. That is the point of the call (the agent needs it to push), it opens one repo
  and it expires. It is never logged. The tool description tells the agent to store it
  in git's credential helper, not to repeat it.

## 5. Rate limits and cost

- **Unauthenticated requests** are refused after the header check, before the body is
  parsed and before any Artifacts call. They cost one Worker request ($0.30 per million
  on Workers Paid). Bodies over 64 KB are refused.
- **Per-client rate limiting:** Void's config docs show no rate-limit binding (searched
  `reference/config.md`, 2026-12-06; VERIFY in step M3). A WAF rate-limiting rule needs
  a zone, which arrives with the custom domain (P1). Until then the daily create cap,
  the token caps and token rotation are the brakes. A KV or Durable Object counter is
  possible but is a persistent resource; the operator chose not to add one now
  (question 6).
- **Artifacts:** `list_repos`, create, fork and mint each cost operations ($0.15 per
  1,000 beyond the free 10,000). The create cap adds one list call per create or fork.
- **R2:** a fork copies up to 1,000 LFS objects per call (Class A operations) and stores
  shared files twice. The daily create cap bounds it.
- **Workers CPU:** each call is one stateless request with a few subrequests; well inside
  the limits.

## 6. Testing

- **Unit tests** (in `pnpm run check`, so in CI; no secrets): build `Request` objects
  and call the handler in Node with `fetch` mocked, as the admin tests do. Cases: no or
  wrong token gives `401`; `ADMIN_TOKEN`, `GC_TOKEN` and a repo token give `401` on
  `/mcp`; `AGENT_ADMIN_TOKEN` gives `401` on `/admin/` and `/gc/`; an `Origin` header
  gives `403`; `tools/list` is exactly the table above (no delete, sweep or restore);
  each limit in 4.1 refuses at its boundary; a namespace not listed makes no Artifacts
  call; no answer or log line contains a configured secret value.
- **Integration script** `scripts/mcp-integration.ts`, shaped like postarella's smoke
  script (section 2.1): plain `fetch` JSON-RPC calls (no MCP client dependency), once
  with protocol `2025-11-25` and once with `2026-07-28`, against `pnpm run dev` or production, in a `lfsx-test-`
  namespace: list, create, push one LFS file with the returned token, mint and revoke a
  read token, fork, copy-from-parent, check the caps, then delete the test repos with
  `ADMIN_TOKEN`.
- **By hand, once per client type:** connect Claude Code (and any other client the team
  uses) with the header config and run each tool. The MCP Inspector is an option; read
  its code first (AGENTS.md, third-party code).

## 7. Work, in PR-sized steps

| Step | What                                                                                                                                                                                        | Deploy                     |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| M1   | List repos service in `server/services/admin.ts` (Artifacts `GET /namespaces/:ns/repos`, paged) and `GET /admin/repos?namespace=` for operators. Unit tests, README                         | with go-ahead              |
| M2   | `AGENT_ADMIN_TOKEN` (`secrets gen`, `env.ts`, auth helper) and `server/services/agent-policy.ts` with the limits in 4.1 and `AGENT_NAMESPACES`. Unit tests, DECISIONS entries for section 1 | none (nothing uses it yet) |
| M3   | `routes/mcp.ts`: SDK dependency, stateless handler, auth, `Origin` and body checks, audit line, read-only tools. Unit tests. README section "Agents (MCP)" with client setup                | with go-ahead              |
| M4   | Write tools with annotations, through the policy. Unit tests for every limit                                                                                                                | with go-ahead              |
| M5   | `scripts/mcp-integration.ts`, live run in a `lfsx-test-` namespace, evidence in FINDINGS, client setup checked for each client type                                                         | operator present           |
| M6   | The weekly GC run saves a small JSON summary in R2 under `.gc/`, and `gc_last_report` reads it (question 8)                                                                                 | with go-ahead              |
| M7   | Read-only metadata tools (repo info, token expiry, LFS usage) on `/mcp` for repo-token holders, scoped to their one repo (question 7)                                                       | with go-ahead              |

M1 and M2 are useful without MCP and can merge first. M3 depends on M1 and M2, M4 on M3,
M5 on M4, M6 and M7 on M5. Each step runs `pnpm run check` and keeps CI green.

## 8. Questions, settled by the operator

The operator approved the plan and answered each question as a review comment on PR #10
(2026-12-06). Each answer is quoted, then what it means for the build.

1. **New dependencies:** may hoard add exactly `@modelcontextprotocol/server` and `zod`?
   **Settled: "Yes".** Latest that pnpm's release age allows, recorded in DECISIONS in M3.
2. **Namespaces:** which namespaces go in `AGENT_NAMESPACES`? **Settled: "Yes just some
   sane defaults are fine".** One team namespace to start, plus a `lfsx-test-` namespace
   for M5. The exact names are set with the deploy go-ahead.
3. **Token lifetime:** default and maximum for agent-minted repo tokens? **Settled:
   "Yup!".** 1 day default, 7 days maximum.
4. **Write tokens:** may agents mint `write` tokens, or only `read`? **Settled: "They may
   mint both yes".** Both, under the TTL cap and the cap of 5 active tokens per repo.
5. **Identity:** one shared token or one per developer? **Settled: "For now one token.
   Later we may integrate the Auth Kit."** One shared `AGENT_ADMIN_TOKEN` with the
   `X-Hoard-Agent` label. Named tokens are dropped from M7; per-developer identity, if it
   comes, comes from the shared auth kit (Bouncer, module 8.7) as its own plan.
6. **Rate limiting:** caps only, or a KV counter now? **Settled: "No new rate limiting
   handling for now correct".** The caps in 4.1 only; no new resource.
7. **Repo-token tools:** read-only tools for developers with only a repo token? **Settled:
   "Yes meta-data is fine".** Yes, read-only metadata tools (repo info, token expiry, LFS
   usage) for repo-token holders. They stay in M7, after M5, so the agent-token route is
   proven first and the second auth path is added on its own.
8. **GC summary:** build M6? **Settled: "After M5".** Yes, M6 after M5.
9. **OAuth clients:** do claude.ai or Claude Desktop connectors need hoard? **Settled:
   "Wait for bouncer yes".** No OAuth now; CLI agents with header auth only. OAuth comes
   later through the Bouncer kit, as its own plan.
10. **`revoke_token` for agents:** expose it? **Settled: "Yes".** Exposed, marked
    destructive.

## Sources

- Postarella at commit `1ff5102` (section 2.1 lists the files read).
- Stack module 8.2 (remote MCP server) and 8.7 (Bouncer) in `docs/TECH_STACK.md`.
- Void docs 1.13.0: `guide/server-routing.md`, `reference/api/handlers.md`,
  `reference/config.md`, `integrations/agents.md` (no MCP or rate-limit feature found).
- Artifacts list repos route: `docs/archive/FINDINGS.md` (Artifacts REST API page).
- MCP specification, streamable HTTP transport (stateless servers, `405` on `GET`,
  `Origin` checks) and tool annotations. VERIFY against the current revision in M3.
- The earlier Executor comparison is in this file's git history (commit on 2026-12-06).
