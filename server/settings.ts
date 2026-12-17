// Builds service settings from the Worker's environment (env.ts), so routes stay thin.

import { env } from "void/env";
import type { AdminSettings } from "./services/admin.ts";
import type { BrowseSettings } from "./services/browse.ts";
import { parseAgentNamespaces, type AgentSettings } from "./services/agent-policy.ts";
import type { GcSettings } from "./services/gc.ts";
import type { LfsSettings } from "./services/lfs.ts";
import type { RepoMcpSettings } from "./services/mcp-repo.ts";

export function lfsSettings(): LfsSettings {
  return {
    accountId: env.ACCOUNT_ID,
    r2: {
      accountId: env.ACCOUNT_ID,
      accessKeyId: env.R2_ACCESS_KEY,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      bucket: env.R2_LFS_BUCKET,
    },
  };
}

export function adminSettings(): AdminSettings {
  return {
    adminToken: env.ADMIN_TOKEN,
    api: { accountId: env.ACCOUNT_ID, apiToken: env.ARTIFACTS_API_TOKEN },
    r2: lfsSettings().r2,
  };
}

export function agentSettings(): AgentSettings {
  return {
    agentToken: env.AGENT_ADMIN_TOKEN,
    others: { adminToken: env.ADMIN_TOKEN, gcToken: env.GC_TOKEN },
    namespaces: parseAgentNamespaces(env.AGENT_NAMESPACES),
    api: { accountId: env.ACCOUNT_ID, apiToken: env.ARTIFACTS_API_TOKEN },
    r2: lfsSettings().r2,
  };
}

export function repoMcpSettings(): RepoMcpSettings {
  return {
    accountId: env.ACCOUNT_ID,
    api: { accountId: env.ACCOUNT_ID, apiToken: env.ARTIFACTS_API_TOKEN },
    r2: lfsSettings().r2,
    ownSecrets: [env.ADMIN_TOKEN, env.GC_TOKEN, env.AGENT_ADMIN_TOKEN],
  };
}

export function gcSettings(): GcSettings {
  return {
    gcToken: env.GC_TOKEN,
    api: { accountId: env.ACCOUNT_ID, apiToken: env.ARTIFACTS_API_TOKEN },
    r2: lfsSettings().r2,
  };
}

export function browseSettings(): BrowseSettings {
  return {
    adminToken: env.ADMIN_TOKEN,
    api: { accountId: env.ACCOUNT_ID, apiToken: env.ARTIFACTS_API_TOKEN },
  };
}
