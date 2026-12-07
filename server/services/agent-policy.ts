// Hard limits for agents on the MCP route (docs/roadmap/mcp.md, section 4.1). Every agent
// tool calls these checks before it acts, so the limits hold whatever the agent or its
// client does. Tool annotations and client prompts are conveniences on top; these are the
// boundary.
//
// The operator settled the numbers on 2026-12-06 (plan section 8): tokens default to one
// day and last at most seven, at most 10 repos created per namespace per day, at most 5
// active tokens per repo, and no other rate limiting for now.

import type { OtherSecrets } from "./admin-auth.ts";
import {
  listRepos,
  listTokens,
  MIN_TOKEN_TTL,
  type ArtifactsApiSettings,
} from "./artifacts-api.ts";
import type { R2Settings } from "./presign.ts";
import { isValidNamespace } from "../names.ts";

export interface AgentSettings {
  // AGENT_ADMIN_TOKEN. Empty or short keeps the agent route closed (admin-auth.ts).
  agentToken: string;
  // ADMIN_TOKEN and GC_TOKEN, only to check that the agent token differs from both.
  others: OtherSecrets;
  // AGENT_NAMESPACES, parsed.
  namespaces: ReadonlySet<string>;
  api: ArtifactsApiSettings;
  r2: R2Settings;
}

// Lifetime of a repo token an agent gets, when it does not ask for one: one day.
export const AGENT_DEFAULT_TOKEN_TTL = 24 * 60 * 60;
// The longest an agent may ask for: seven days (hoard's admin routes allow a year).
export const AGENT_MAX_TOKEN_TTL = 7 * 24 * 60 * 60;
// Repos created (or forked) in one namespace in the last 24 hours, by anyone, at which
// agents may create no more.
export const AGENT_DAILY_CREATE_CAP = 10;
// Active tokens on one repo at which an agent may mint no more.
export const AGENT_ACTIVE_TOKEN_CAP = 5;

const DAY_MS = 24 * 60 * 60 * 1000;

// A request the policy refuses. The message is written for the agent: it says which limit
// was hit and what to do instead. It never contains a secret, so the MCP route can pass
// it on as a tool error.
export class PolicyRefusal extends Error {}

// Reads AGENT_NAMESPACES: comma separated, spaces around names ignored. A name hoard
// would not accept as a namespace is dropped rather than trusted, and an empty setting
// gives an empty set, which allows nothing.
export function parseAgentNamespaces(value: string): ReadonlySet<string> {
  const names = value
    .split(",")
    .map((name) => name.trim())
    .filter((name) => isValidNamespace(name));
  return new Set(names);
}

// Refuses a namespace that is not in AGENT_NAMESPACES. Callers run this before any
// Artifacts call, so a refused namespace costs nothing.
export function checkAgentNamespace(settings: AgentSettings, namespace: string): void {
  if (!settings.namespaces.has(namespace)) {
    throw new PolicyRefusal(
      `namespace ${namespace} is not open to agents; ask an operator to add it to ` +
        `AGENT_NAMESPACES or to do this with the admin routes`,
    );
  }
}

// The lifetime, in seconds, of a token an agent asked for: the default when it did not
// say, otherwise a whole number from Artifacts' minimum to AGENT_MAX_TOKEN_TTL.
export function agentTokenTtl(requested: number | undefined): number {
  if (requested === undefined) return AGENT_DEFAULT_TOKEN_TTL;
  if (
    !Number.isSafeInteger(requested) ||
    requested < MIN_TOKEN_TTL ||
    requested > AGENT_MAX_TOKEN_TTL
  ) {
    throw new PolicyRefusal(
      `ttl must be a whole number of seconds from ${MIN_TOKEN_TTL} to ${AGENT_MAX_TOKEN_TTL} ` +
        `(7 days); leave it out for 1 day`,
    );
  }
  return requested;
}

// Refuses a create or fork when the namespace already has AGENT_DAILY_CREATE_CAP repos
// made in the last 24 hours. Artifacts lists repos newest first, so one page of that many
// repos is enough: the cap is reached exactly when the last of them is younger than a day.
// Cost: one list call per create or fork.
//
// Flagged tradeoff (plan section 4.1): Artifacts is the counter, so this needs no new
// storage, but it counts repos made by anyone (operators too), and two calls at the same
// moment can both pass. It is a brake, not an exact quota. Deleted repos no longer count.
export async function checkDailyCreateCap(
  settings: AgentSettings,
  namespace: string,
  now: Date = new Date(),
): Promise<void> {
  const page = await listRepos(settings.api, namespace, AGENT_DAILY_CREATE_CAP, null);
  const since = now.getTime() - DAY_MS;
  const recent = page.repos.filter((repo) => Date.parse(repo.created_at) > since);
  if (recent.length >= AGENT_DAILY_CREATE_CAP) {
    throw new PolicyRefusal(
      `namespace ${namespace} already has ${AGENT_DAILY_CREATE_CAP} repos created in the ` +
        `last 24 hours, the most agents may add; try again later or ask an operator`,
    );
  }
}

// Refuses a mint when the repo already has AGENT_ACTIVE_TOKEN_CAP active tokens. Expired
// and revoked tokens do not count. Cost: one token list call.
export async function checkActiveTokenCap(
  settings: AgentSettings,
  namespace: string,
  repo: string,
): Promise<void> {
  const tokens = await listTokens(settings.api, namespace, repo);
  const active = tokens.filter((token) => token.state === "active").length;
  if (active >= AGENT_ACTIVE_TOKEN_CAP) {
    throw new PolicyRefusal(
      `${namespace}/${repo} already has ${active} active tokens, the most agents may hold; ` +
        `revoke one you no longer need, or wait for one to expire`,
    );
  }
}
