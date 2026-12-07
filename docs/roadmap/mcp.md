# Plan: MCP access for agents

Status (2026-12-06): plan only, revised after two operator decisions. Nothing is built.
The operator reviews this plan and answers section 8 before any step starts.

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
  upgrade-note issue (module 8.2 lists three). VERIFY whether it needs `zod` as a peer
  dependency; hoard has no schema library today.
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
- **New dependencies** (the SDK, perhaps `zod`) need the operator's go (AGENTS.md); see
  question 1.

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
  OAuth, cannot use hoard. CLI agents with header support can. See question 9.
- **Per-agent identity.** One shared token means hoard cannot tell agents apart. The
  route reads an optional `X-Hoard-Agent` header and writes it into the log line of
  every call, as a label only, never as authority. Named tokens per developer are a
  later option (question 5).
- **Repo tokens are not accepted on `/mcp` in this plan.** A developer with only a repo
  token gains little from MCP that `git` does not give, and accepting them would add a
  second auth path. Read-only repo tools are a later option (question 7).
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

| Tool               | Service it calls              | Kind                                    | Annotations | Limits (section 4.1)                  |
| ------------------ | ----------------------------- | --------------------------------------- | ----------- | ------------------------------------- |
| `list_repos`       | new list service (M1)         | read                                    | read-only   | allowed namespaces, page size 100     |
| `list_tokens`      | token list (existing)         | read                                    | read-only   | allowed namespaces                    |
| `gc_status`        | GC repo list (existing)       | read                                    | read-only   | allowed namespaces only in the answer |
| `gc_last_report`   | weekly summary (M6, optional) | read                                    | read-only   | allowed namespaces only in the answer |
| `create_repo`      | create (existing)             | write                                   | none        | namespace, TTL cap, daily create cap  |
| `mint_token`       | mint (existing)               | write                                   | none        | namespace, TTL cap, active token cap  |
| `revoke_token`     | revoke (existing)             | write, recoverable by minting a new one | destructive | namespace                             |
| `fork_repo`        | fork (existing)               | write, costs R2 storage and Class A ops | none        | namespace, TTL cap, daily create cap  |
| `copy_from_parent` | copy (existing)               | write, idempotent                       | idempotent  | namespace                             |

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
  possible but is a persistent resource and needs the operator's go (question 6).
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
- **Integration script** `scripts/mcp-integration.ts`: plain `fetch` JSON-RPC calls (no
  MCP client dependency) against `pnpm run dev` or production, in a `lfsx-test-`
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
| M6   | Optional: the weekly GC run saves a small JSON summary in R2 under `.gc/`, and `gc_last_report` reads it                                                                                    | with go-ahead              |
| M7   | Optional, later: read-only tools for repo-token holders, or named agent tokens, if questions 5 or 7 say so                                                                                  | separate decision          |

M1 and M2 are useful without MCP and can merge first. M3 depends on M1 and M2, M4 on M3,
M5 on M4. Each step runs `pnpm run check` and keeps CI green.

## 8. Open questions (each with the recommended default)

1. **New dependencies:** may hoard add `@modelcontextprotocol/server` (and `zod` if the
   SDK needs it)? Default: yes, latest that pnpm's release age allows, recorded in
   DECISIONS.
2. **Namespaces:** which namespaces go in `AGENT_NAMESPACES`? Default: one team
   namespace to start, plus the `lfsx-test-` namespace for M5.
3. **Token lifetime:** default and maximum for agent-minted repo tokens? Default: 1 day
   and 7 days.
4. **Write tokens:** may agents mint `write` tokens for any repo in their namespaces, or
   only `read`? Default: both, under the TTL cap and the cap of 5 active tokens per repo.
5. **Identity:** one shared `AGENT_ADMIN_TOKEN` with a self-declared `X-Hoard-Agent`
   label, or one named token per developer? Default: one shared token now; named tokens
   (M7) when more than about five developers use it.
6. **Rate limiting:** are the daily create cap (10 per namespace per day) and token caps
   enough until the custom domain allows a WAF rule, or should hoard add a KV counter
   now? Default: the caps only; no new resource.
7. **Repo-token tools:** should developers with only a repo token get read-only tools
   (repo info, token expiry, LFS usage)? Default: not now; revisit after M5.
8. **GC summary:** build M6 so agents can read the last GC report? Default: yes, after
   M5, since `void project logs` is not reachable by agents.
9. **OAuth clients:** do claude.ai or Claude Desktop connectors need to reach hoard?
   Default: no; CLI agents with header auth only. OAuth would need Better Auth or the
   planned Bouncer kit (module 8.7) and is its own plan.
10. **`revoke_token` for agents:** expose it? Default: yes, marked destructive; a
    wrongly revoked token is fixed by minting a new one.

## Sources

- Stack module 8.2 (remote MCP server) and 8.7 (Bouncer) in `docs/TECH_STACK.md`.
- Void docs 1.13.0: `guide/server-routing.md`, `reference/api/handlers.md`,
  `reference/config.md`, `integrations/agents.md` (no MCP or rate-limit feature found).
- Artifacts list repos route: `docs/FINDINGS.md` (Artifacts REST API page).
- MCP specification, streamable HTTP transport (stateless servers, `405` on `GET`,
  `Origin` checks) and tool annotations. VERIFY against the current revision in M3.
- The earlier Executor comparison is in this file's git history (commit on 2026-12-06).
