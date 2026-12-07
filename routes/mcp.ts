import { defineHandler } from "void";
import { handleMcp } from "../server/services/mcp.ts";
import { agentSettings } from "../server/settings.ts";

// POST /mcp: the MCP route for agents, with AGENT_ADMIN_TOKEN (README, "Agents (MCP)").
export const POST = defineHandler((c) => handleMcp(c.req.raw, agentSettings()));

// GET and DELETE answer 405 with `Allow: POST`: the route is stateless, so it offers no
// server-to-client stream and has no session to end (server/services/mcp.ts).
export const GET = defineHandler((c) => handleMcp(c.req.raw, agentSettings()));
export const DELETE = defineHandler((c) => handleMcp(c.req.raw, agentSettings()));
