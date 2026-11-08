import { defineHandler } from "void";
import { handleListTokens, handleMintToken } from "../../../../../../server/services/admin.ts";
import { adminSettings } from "../../../../../../server/settings.ts";

// GET /admin/repos/<namespace>/<name>/tokens: list the repo's tokens (no values).
export const GET = defineHandler((c) =>
  handleListTokens(
    c.req.raw,
    adminSettings(),
    c.req.param("namespace") ?? "",
    c.req.param("name") ?? "",
  ),
);

// POST /admin/repos/<namespace>/<name>/tokens { scope, ttl? }: mint a token.
export const POST = defineHandler((c) =>
  handleMintToken(
    c.req.raw,
    adminSettings(),
    c.req.param("namespace") ?? "",
    c.req.param("name") ?? "",
  ),
);
