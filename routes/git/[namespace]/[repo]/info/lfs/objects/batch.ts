import { defineHandler } from "void";
import { handleBatch } from "../../../../../../../server/services/lfs.ts";
import { lfsSettings } from "../../../../../../../server/settings.ts";

// POST /git/<namespace>/<repo>.git/info/lfs/objects/batch: the LFS batch API. This route
// is more specific than routes/git/[...path].ts, so Void sends LFS calls here.
export const POST = defineHandler((c) => handleBatch(c.req.raw, lfsSettings()));
