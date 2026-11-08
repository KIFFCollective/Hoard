import { defineHandler } from "void";
import { handleDeleteRepo } from "../../../../../server/services/admin.ts";
import { adminSettings } from "../../../../../server/settings.ts";

// DELETE /admin/repos/<namespace>/<name>: delete the repo and its LFS objects in R2.
export const DELETE = defineHandler((c) =>
  handleDeleteRepo(
    c.req.raw,
    adminSettings(),
    c.req.param("namespace") ?? "",
    c.req.param("name") ?? "",
  ),
);
