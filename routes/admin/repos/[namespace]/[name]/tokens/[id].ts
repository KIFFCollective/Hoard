import { defineHandler } from "void";
import { handleRevokeToken } from "../../../../../../server/services/admin.ts";
import { adminSettings } from "../../../../../../server/settings.ts";

// DELETE /admin/repos/<namespace>/<name>/tokens/<id>: revoke one of the repo's tokens.
export const DELETE = defineHandler((c) =>
  handleRevokeToken(
    c.req.raw,
    adminSettings(),
    c.req.param("namespace") ?? "",
    c.req.param("name") ?? "",
    c.req.param("id") ?? "",
  ),
);
