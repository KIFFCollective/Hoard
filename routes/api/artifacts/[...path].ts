import { defineHandler } from "void";
import { serveBrowseApi } from "../../../server/services/browse.ts";
import { browseSettings } from "../../../server/settings.ts";

// GET /api/artifacts/...: the Artifacts SDK's read-only proxy for the repository browser.
// Each rule inside refuses callers without the admin token and every write.
export const GET = defineHandler((c) => serveBrowseApi(c.req.raw, browseSettings()));
