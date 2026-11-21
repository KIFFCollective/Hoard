import { defineHandler } from "void";
import { handleCopyFromParent } from "../../../../../server/services/admin.ts";
import { adminSettings } from "../../../../../server/settings.ts";

// POST /admin/repos/<namespace>/<name>/copy-from-parent { start_after? }: copy the LFS
// objects of the fork's parent into the fork.
export const POST = defineHandler((c) =>
  handleCopyFromParent(
    c.req.raw,
    adminSettings(),
    c.req.param("namespace") ?? "",
    c.req.param("name") ?? "",
  ),
);
