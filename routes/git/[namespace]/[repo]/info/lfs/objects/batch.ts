import { defineHandler } from "void";
import { db } from "void/db";
import { uploadDueWriter } from "../../../../../../../server/services/gc-state-d1.ts";
import { markUpload } from "../../../../../../../server/services/gc-state.ts";
import { handleBatch } from "../../../../../../../server/services/lfs.ts";
import { lfsSettings } from "../../../../../../../server/settings.ts";

// POST /git/<namespace>/<repo>.git/info/lfs/objects/batch: the LFS batch API. This route
// is more specific than routes/git/[...path].ts, so Void sends LFS calls here.
// An upload also marks the repo for garbage collection (gc-scale.md, step 4). The write runs
// in waitUntil, so it adds no time to the batch.
export const POST = defineHandler((c) =>
  handleBatch(c.req.raw, lfsSettings(), ({ namespace, repo }) =>
    c.executionCtx.waitUntil(markUpload(uploadDueWriter(db), namespace, repo, new Date())),
  ),
);
