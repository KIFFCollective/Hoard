import { defineHandler } from "void";
import { handleListRepos } from "../../../server/services/gc.ts";
import { gcSettings } from "../../../server/settings.ts";

// GET /gc/repos: every repo with LFS objects in R2, and whether Artifacts still has it.
export const GET = defineHandler((c) => handleListRepos(c.req.raw, gcSettings()));
