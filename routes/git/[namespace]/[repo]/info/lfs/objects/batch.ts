import { defineHandler } from "void";
import { env } from "void/env";
import { handleBatch } from "../../../../../../../server/services/lfs-stub.ts";

// POST /git/<namespace>/<repo>.git/info/lfs/objects/batch: the R3 and R4 stub. This route
// is more specific than routes/git/[...path].ts, so Void sends LFS calls here.
export const POST = defineHandler((c) =>
  handleBatch(c.req.raw, {
    accountId: env.ACCOUNT_ID,
    accessKeyId: env.R2_ACCESS_KEY,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    bucket: env.R2_LFS_BUCKET,
  }),
);
