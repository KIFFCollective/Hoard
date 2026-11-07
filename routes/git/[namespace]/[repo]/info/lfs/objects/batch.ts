import { defineHandler } from "void";
import { handleBatch } from "../../../../../../../server/services/lfs-stub.ts";

// POST /git/<namespace>/<repo>.git/info/lfs/objects/batch: the R3 stub. This route is
// more specific than routes/git/[...path].ts, so Void sends LFS calls here.
export const POST = defineHandler((c) => handleBatch(c.req.raw));
