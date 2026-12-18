import { defineMiddleware } from "void";
import { env } from "void/env";
import { browseGate } from "../server/services/browse.ts";

const BROWSE_PAGES = "/browse";

// Pages cannot carry their own rule, so the page paths are gated here. The API under
// /api/artifacts checks the same credential inside its own rules.
export default defineMiddleware(async (c, next) => {
  const path = c.req.path;
  if (path === BROWSE_PAGES || path.startsWith(`${BROWSE_PAGES}/`)) {
    const denied = await browseGate(c.req.raw, env.ADMIN_TOKEN);
    if (denied) return denied;
  }
  await next();
});
