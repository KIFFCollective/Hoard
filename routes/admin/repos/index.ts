import { defineHandler } from "void";
import { handleCreateRepo, handleListRepos } from "../../../server/services/admin.ts";
import { adminSettings } from "../../../server/settings.ts";

// POST /admin/repos { namespace, name, ttl? }: create a repo from the namespace's
// template and return its hoard remote and a write token (README, "Admin routes").
export const POST = defineHandler((c) => handleCreateRepo(c.req.raw, adminSettings()));

// GET /admin/repos?namespace=<ns>&limit=<n>&cursor=<c>: one page of the namespace's repos
// (README, "Admin routes").
export const GET = defineHandler((c) => handleListRepos(c.req.raw, adminSettings()));
