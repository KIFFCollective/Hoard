import { defineHandler } from "void";
import { handleRepoMcp } from "../../../server/services/mcp-repo.ts";
import { repoMcpSettings } from "../../../server/settings.ts";

// POST /mcp/<namespace>/<repo>: read-only MCP tools for a developer who holds a repo token
// for that repo (README, "Repo tools (MCP)"). GET and DELETE answer 405, as on /mcp.
const handle = defineHandler((c) =>
  handleRepoMcp(
    c.req.raw,
    repoMcpSettings(),
    c.req.param("namespace") ?? "",
    c.req.param("repo") ?? "",
  ),
);

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
