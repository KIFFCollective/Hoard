import { defineHandler } from "void";
import { handleForkRepo } from "../../../../../server/services/admin.ts";
import { adminSettings } from "../../../../../server/settings.ts";

// POST /admin/repos/<namespace>/<name>/fork { name, ttl? }: fork the repo, copy its LFS
// objects to the fork, and mint a write token for the fork.
export const POST = defineHandler((c) =>
  handleForkRepo(
    c.req.raw,
    adminSettings(),
    c.req.param("namespace") ?? "",
    c.req.param("name") ?? "",
  ),
);
